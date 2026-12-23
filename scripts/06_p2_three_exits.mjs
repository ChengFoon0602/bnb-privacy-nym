// P2 三出口基准：出口分布、并发吞吐、1/3 故障切换与恢复时间。
import { writeFileSync } from 'node:fs';

const BASE = process.env.BASE ?? 'http://127.0.0.1:8787';
const WBNB = '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c';
const HIGH = [
  ['eth_getBalance', [WBNB, 'latest']],
  ['eth_getCode', [WBNB, 'latest']],
  ['eth_call', [{ to: WBNB, data: '0x18160ddd' }, 'latest']],
  ['eth_blockNumber', []],
];
const pct = (a, p) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.min(s.length - 1, Math.floor(s.length * p))] : 0; };
const j = async (path, opts) => (await fetch(BASE + path, opts)).json();
const call = async (method = 'eth_blockNumber', params = []) => {
  const t = performance.now();
  const r = await fetch(`${BASE}/rpc`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  return {
    status: r.status, latencyMs: Math.round(performance.now() - t),
    route: r.headers.get('x-route'), workerId: r.headers.get('x-worker-id'),
    exitIp: r.headers.get('x-exit-ip'), attempt: Number(r.headers.get('x-pool-attempt') ?? 0),
  };
};
const dist = rows => rows.reduce((a, r) => (a[r.exitIp ?? 'none'] = (a[r.exitIp ?? 'none'] ?? 0) + 1, a), {});
const summary = rows => ({
  n: rows.length, ok: rows.filter(r => r.status === 200).length,
  p50: pct(rows.map(r => r.latencyMs), .5), p95: pct(rows.map(r => r.latencyMs), .95),
  p99: pct(rows.map(r => r.latencyMs), .99),
  distinctExits: new Set(rows.map(r => r.exitIp).filter(Boolean)).size,
  distribution: dist(rows),
});

const initial = await j('/api/pool');
const sequential = [];
for (let i = 0; i < 12; i++) sequential.push(await call());
const waves = await Promise.all(Array.from({ length: 24 }, (_, i) => {
  const [m, p] = HIGH[i % HIGH.length];
  return call(m, p);
}));

// 1/3 故障注入
const victim = initial.workers.find(w => w.status === 'ready').id;
const killAt = Date.now();
await j('/api/fault', {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ action: 'kill', workerId: victim }),
});
const underFault = await Promise.all(Array.from({ length: 12 }, (_, i) => {
  const [m, p] = HIGH[i % HIGH.length];
  return call(m, p);
}));
let recoveredAt = null;
const deadline = Date.now() + 240_000;
while (Date.now() < deadline) {
  const p = await j('/api/pool');
  if (p.ready >= 3) { recoveredAt = Date.now(); break; }
  await new Promise(r => setTimeout(r, 2000));
}
const final = await j('/api/pool');

const out = {
  at: new Date().toISOString(),
  initialWorkers: initial.workers.map(w => ({ id: w.id, exitIp: w.exitIp, setupMs: w.setupMs })),
  rssMb: (await j('/api/metrics')).rssMb,
  sequential12: summary(sequential),
  concurrent24: summary(waves),
  faultKill: { victim, switchedOk: underFault.filter(r => r.status === 200 && r.workerId !== victim).length, summary: summary(underFault), recoveredMs: recoveredAt ? recoveredAt - killAt : null },
  finalPool: final,
};
writeFileSync(`evidence/p2_three_exits_${out.at.replace(/[:.]/g, '-')}.json`, JSON.stringify(out, null, 2));
console.log(JSON.stringify({
  initialWorkers: out.initialWorkers, rssMb: out.rssMb,
  sequential12: out.sequential12, concurrent24: out.concurrent24,
  faultKill: out.faultKill, finalReady: final.ready,
}, null, 2));
