// P3 验证：出口配额分布、Agent 闭环、故障期间审批门禁与恢复后自愈。
import { writeFileSync } from 'node:fs';

const BASE = process.env.BASE ?? 'http://127.0.0.1:8787';
const j = async (path, opts) => (await fetch(BASE + path, opts)).json();
const call = async () => {
  const r = await fetch(`${BASE}/rpc`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_blockNumber', params: [] }),
  });
  return { status: r.status, workerId: r.headers.get('x-worker-id'), exitIp: r.headers.get('x-exit-ip') };
};
const runAgent = () => j('/api/agent/run', { method: 'POST' });

const before = await j('/api/pool');
const calls = [];
for (let i = 0; i < 24; i++) calls.push(await call());
const dist = calls.reduce((a, c) => (a[c.exitIp ?? 'none'] = (a[c.exitIp ?? 'none'] ?? 0) + 1, a), {});
const maxShare = Math.max(...Object.values(dist)) / calls.length;
const afterQuota = await j('/api/pool');

const agentRuns = [];
for (let i = 0; i < 3; i++) agentRuns.push(await runAgent());

// 故障期间运行 Agent：应标记 pool_degraded 并触发审批门禁
const victim = afterQuota.workers.find(w => w.status === 'ready').id;
const faultAt = Date.now();
await j('/api/fault', {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ action: 'kill', workerId: victim }),
});
const duringFault = await runAgent();

let recoveredAt = null;
const deadline = Date.now() + 240_000;
while (Date.now() < deadline) {
  const p = await j('/api/pool');
  if (p.ready >= 3) { recoveredAt = Date.now(); break; }
  await new Promise(r => setTimeout(r, 2000));
}
const afterRecovery = await runAgent();
const finalPool = await j('/api/pool');
const report = await (await fetch(`${BASE}/api/report.md`)).text();

const out = {
  at: new Date().toISOString(),
  quota: { limit: before.maxExitShare, calls: calls.length, distinctExits: new Set(calls.map(c => c.exitIp).filter(Boolean)).size, distribution: dist, observedMaxShare: +maxShare.toFixed(3), pass: maxShare <= before.maxExitShare },
  share30: afterQuota.workers.map(w => ({ id: w.id, share30: w.share30, exitIp: w.exitIp })),
  agentRuns: agentRuns.map(r => ({ at: r.at, durationMs: r.durationMs, exits: r.watchdog.exits, flags: r.flags.map(f => f.code), approvalRequired: r.approvalRequired, feedback: r.feedback })),
  duringFault: { victim, flags: duringFault.flags.map(f => f.code), approvalRequired: duringFault.approvalRequired, ready: duringFault.feedback.autoRecovered },
  afterRecovery: { flags: afterRecovery.flags.map(f => f.code), approvalRequired: afterRecovery.approvalRequired, autoRecovered: afterRecovery.feedback.autoRecovered },
  recoveredMs: recoveredAt ? recoveredAt - faultAt : null,
  finalReady: finalPool.ready,
  reportHasSection7: report.includes('## 7. Agent ops loop'),
};
writeFileSync(`evidence/p3_agent_quota_${out.at.replace(/[:.]/g, '-')}.json`, JSON.stringify(out, null, 2));
console.log(JSON.stringify(out, null, 2));
