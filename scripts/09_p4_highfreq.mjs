// P4 高频采样：连续 5 轮 × 16 次混合调度请求，观察 p95/p99、出口分布与故障波动。
import { writeFileSync } from 'node:fs';

const BASE = process.env.BASE ?? 'http://127.0.0.1:8787';
const ROUNDS = Number(process.env.ROUNDS ?? 5);
const PER_ROUND = Number(process.env.PER_ROUND ?? 16);
const WBNB = '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c';
const WORKLOAD = [
  ['eth_blockNumber', []],
  ['eth_getBalance', [WBNB, 'latest']],
  ['eth_getCode', [WBNB, 'latest']],
  ['eth_chainId', []],
];
const pct = (a, p) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.min(s.length - 1, Math.floor(s.length * p))] : 0; };
const j = async (path) => (await fetch(BASE + path)).json();

const call = async (method, params) => {
  const t = performance.now();
  const r = await fetch(`${BASE}/rpc`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    signal: AbortSignal.timeout(40_000),
  });
  const json = await r.json().catch(() => ({}));
  return {
    method, status: r.status, error: json.error?.message ?? null,
    route: r.headers.get('x-route'), exitIp: r.headers.get('x-exit-ip'),
    workerId: r.headers.get('x-worker-id'),
    latencyMs: Math.round(performance.now() - t),
  };
};

const all = [];
const rounds = [];
const tStart = Date.now();
for (let k = 0; k < ROUNDS; k++) {
  const rows = [];
  for (let i = 0; i < PER_ROUND; i++) {
    const [method, params] = WORKLOAD[(k * PER_ROUND + i) % WORKLOAD.length];
    rows.push(await call(method, params));
  }
  all.push(...rows);
  const dist = rows.reduce((a, r) => (a[r.exitIp ?? 'none'] = (a[r.exitIp ?? 'none'] ?? 0) + 1, a), {});
  const p = await j('/api/pool');
  const m = await j('/api/metrics');
  const summary = {
    round: k + 1, at: new Date().toISOString(),
    ok: rows.filter(r => r.status === 200 && !r.error).length, n: rows.length,
    p50: pct(rows.map(r => r.latencyMs), .5), p95: pct(rows.map(r => r.latencyMs), .95),
    p99: pct(rows.map(r => r.latencyMs), .99), max: Math.max(...rows.map(r => r.latencyMs)),
    distinctExits: new Set(rows.map(r => r.exitIp).filter(Boolean)).size,
    distribution: dist, share30: p.workers.map(w => w.share30),
    poolReady: p.ready, rssMb: m.rssMb,
    errors: rows.filter(r => r.status !== 200 || r.error).map(r => `${r.method}:${r.error ?? r.status}`),
  };
  rounds.push(summary);
  console.log(`round ${k + 1}: ok=${summary.ok}/${summary.n} p50=${summary.p50} p95=${summary.p95} p99=${summary.p99} max=${summary.max} exits=${summary.distinctExits} share30=${summary.share30.join('/')} ready=${summary.poolReady} rss=${summary.rssMb}`);
}

const lats = all.map(r => r.latencyMs);
const out = {
  at: new Date().toISOString(), rounds: ROUNDS, perRound: PER_ROUND,
  totalCalls: all.length, wallMs: Date.now() - tStart,
  overall: {
    ok: all.filter(r => r.status === 200 && !r.error).length,
    p50: pct(lats, .5), p95: pct(lats, .95), p99: pct(lats, .99), max: Math.max(...lats),
    distinctExits: new Set(all.map(r => r.exitIp).filter(Boolean)).size,
    errors: all.filter(r => r.status !== 200 || r.error).map(r => `${r.method}:${r.error ?? r.status}`),
  },
  rounds,
};
writeFileSync(`evidence/p4_highfreq_${out.at.replace(/[:.]/g, '-')}.json`, JSON.stringify(out, null, 2));
console.log(JSON.stringify(out.overall, null, 2));
