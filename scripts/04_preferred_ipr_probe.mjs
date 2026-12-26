// P2 go/no-go 门槛：从实时拓扑取两个在线 IPR，各固定一个独立进程，验证出口 IP 是否可区分。
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';

const topo = await (await fetch('https://cdn1.media-platform.net/api/v1/nym-nodes/described')).json();
const iprs = topo.data
  .filter(n => n.description?.declared_role?.exit_ipr && n.description?.ip_packet_router?.address)
  .map(n => n.description.ip_packet_router.address);
console.log(`Live exit IPRs: ${iprs.length}`);

const probe = (ipr) => new Promise((resolve) => {
  const child = spawn(process.execPath, ['scripts/_ipr_worker.mjs'], {
    env: { ...process.env, PREFERRED_IPR: ipr },
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  let out = '';
  child.stdout.on('data', d => { out += d; });
  const timer = setTimeout(() => { child.kill(); resolve({ preferredIpr: ipr, ip: null, error: 'timeout 180s' }); }, 180_000);
  child.on('exit', () => {
    clearTimeout(timer);
    try { resolve(JSON.parse(out.trim().split('\n').at(-1))); }
    catch { resolve({ preferredIpr: ipr, ip: null, error: out.slice(0, 200) || 'no output' }); }
  });
});

const results = await Promise.all(iprs.slice(0, 2).map(probe));
const pass = results.every(r => r.ip) && results[0].ip !== results[1].ip;
const out = { at: new Date().toISOString(), liveIprCount: iprs.length, results, pass };
writeFileSync(`evidence/p2_ipr_probe_${out.at.replace(/[:.]/g, '-')}.json`, JSON.stringify(out, null, 2));
console.log(JSON.stringify(out, null, 2));
process.exit(pass ? 0 : 1);
