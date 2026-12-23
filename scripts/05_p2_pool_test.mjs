// P2 验证：出口 IP 多样性、故障切换、自动重启与恢复时间。
import { writeFileSync } from 'node:fs';

const BASE = process.env.BASE ?? 'http://127.0.0.1:8787';
const j = async (path, opts) => (await fetch(BASE + path, opts)).json();
const call = async () => {
  const t = performance.now();
  const r = await fetch(`${BASE}/rpc`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_blockNumber', params: [] }),
  });
  return {
    status: r.status, latencyMs: Math.round(performance.now() - t),
    workerId: r.headers.get('x-worker-id'), exitIp: r.headers.get('x-exit-ip'),
    attempt: Number(r.headers.get('x-pool-attempt') ?? 0),
  };
};

const before = await j('/api/pool');
const sequential = [];
for (let i = 0; i < 6; i++) sequential.push(await call());
const diversity = new Set(sequential.map(x => x.exitIp).filter(Boolean)).size;

// 故障注入 1：kill 一个 worker，观察切换与自愈
const victim = before.workers.find(w => w.status === 'ready');
const killAt = Date.now();
await j('/api/fault', {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ action: 'kill', workerId: victim.id }),
});
const afterKill = [];
for (let i = 0; i < 6; i++) afterKill.push(await call());
const switched = afterKill.filter(x => x.status === 200 && x.workerId !== victim.id).length;

let recoveredAt = null;
const deadline = Date.now() + 180_000;
while (Date.now() < deadline) {
  const p = await j('/api/pool');
  if (p.ready >= 2) { recoveredAt = Date.now(); break; }
  await new Promise(r => setTimeout(r, 1000));
}
const afterRecovery = await j('/api/pool');

// 故障注入 2：hang 一个 worker，观察健康度降权与路由绕开
const target = afterRecovery.workers.find(w => w.status === 'ready').id;
await j('/api/fault', {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ action: 'hang', workerId: target }),
});
const afterHang = [];
for (let i = 0; i < 4; i++) afterHang.push(await call());
const avoided = afterHang.filter(x => x.workerId !== target).length;

const out = {
  at: new Date().toISOString(),
  initialWorkers: before.workers.map(w => ({ id: w.id, exitIp: w.exitIp, setupMs: w.setupMs })),
  sequential6: sequential,
  distinctExitIps: diversity,
  faultKill: { victim: victim.id, switchedOk: switched, of: afterKill.length, afterKill, recoveredMs: recoveredAt ? recoveredAt - killAt : null },
  faultHang: { target, avoided, of: afterHang.length },
  finalPool: afterRecovery,
};
writeFileSync(`evidence/p2_pool_test_${out.at.replace(/[:.]/g, '-')}.json`, JSON.stringify(out, null, 2));
console.log(JSON.stringify({
  distinctExitIps: diversity,
  sequentialWorkers: sequential.map(x => x.workerId),
  sequentialExitIps: sequential.map(x => x.exitIp),
  faultKill: { victim: victim.id, switchedOk: switched, recoveredMs: out.faultKill.recoveredMs },
  faultHang: { target, avoided },
  finalExitIps: afterRecovery.distinctExitIps,
}, null, 2));
