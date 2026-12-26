// 一键复验：对运行中的网关做端到端检查，输出逐项 PASS/FAIL。
import { writeFileSync } from 'node:fs';

const BASE = process.env.BASE ?? 'http://127.0.0.1:8787';
const checks = [];
const check = (name, ok, detail = '') => { checks.push({ name, ok: Boolean(ok), detail }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' · ' + detail : ''}`); };
const j = async (path, opts) => (await fetch(BASE + path, opts)).json();
const rpc = async (method, params = [], headers = {}) => {
  try {
    const r = await fetch(`${BASE}/rpc`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      signal: AbortSignal.timeout(40_000),
    });
    return { status: r.status, body: await r.json(), route: r.headers.get('x-route'), exitIp: r.headers.get('x-exit-ip') };
  } catch (e) {
    return { status: 0, body: { error: { message: e.message } }, route: null, exitIp: null };
  }
};

const pool = await j('/api/pool');
check('3 出口就绪', pool.ready >= 3, `ready=${pool.ready} distinct=${pool.exitDiversity}`);
check('出口配额启用', pool.maxExitShare > 0, `maxExitShare=${pool.maxExitShare}`);

const high = await rpc('eth_blockNumber');
check('高敏流强制 mixnet', high.status === 200 && high.route === 'mixnet' && !!high.exitIp, `route=${high.route} exit=${high.exitIp}`);
const pub = await rpc('eth_chainId');
check('公开方法走直连池', pub.status === 200 && pub.route === 'direct' && pub.body.result === '0x38', `route=${pub.route}`);

const v = await j('/api/verify', { method: 'POST' });
check('源 IP 对比', v.sourceIp.differ, `${v.sourceIp.echoUsed}`);
check('Bypass 检测', v.bypass.pass, `bypassHosts=${v.bypass.bypassHosts.length}`);
check('4 条 BSC 流延迟', Object.keys(v.latency).length === 4, Object.entries(v.latency).map(([k, x]) => `${x.mixnetMs}/${x.directMs}`).join(' '));

const exits = [];
for (let i = 0; i < 12; i++) exits.push((await rpc('eth_blockNumber')).exitIp);
const dist = exits.reduce((a, ip) => (a[ip] = (a[ip] ?? 0) + 1, a), {});
const maxShare = Math.max(...Object.values(dist)) / exits.length;
check('出口分布受配额约束', maxShare <= 0.55, `maxShare=${maxShare.toFixed(3)} distinct=${Object.keys(dist).length}`);

const agent = await j('/api/agent/run', { method: 'POST' });
check('Agent 闭环运行', agent.watchdog.block && agent.steps.length === 3 && typeof agent.approvalRequired === 'boolean', `duration=${agent.durationMs}ms approval=${agent.approvalRequired}`);

const report = await (await fetch(`${BASE}/api/report.md`)).text();
const sections = [1, 2, 3, 4, 5, 6, 7].every(n => report.includes(`## ${n}.`));
check('Routing Report 七节齐全且脱敏', sections && report.includes('198.51.100.24') && report.includes('203.0.113.7'), `${report.length}B`);

const pass = checks.every(c => c.ok);
writeFileSync(`evidence/one_click_verify_${new Date().toISOString().replace(/[:.]/g, '-')}.json`, JSON.stringify({ at: new Date().toISOString(), pass, checks }, null, 2));
console.log(`\n${checks.filter(c => c.ok).length}/${checks.length} passed`);
process.exit(pass ? 0 : 1);
