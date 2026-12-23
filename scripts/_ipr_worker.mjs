// 单出口子进程：固定 preferredIpr 后做一次 echo 探测，输出单行 JSON。
import { setupMixTunnel, mixFetch } from '@nymproject/mix-fetch';

const preferredIpr = process.env.PREFERRED_IPR;
const t0 = performance.now();
await setupMixTunnel(preferredIpr ? { preferredIpr } : {});
const setupMs = Math.round(performance.now() - t0);
let ip = null, error = null;
for (const url of ['https://icanhazip.com', 'https://api.ipify.org', 'https://checkip.amazonaws.com']) {
  try {
    const r = await mixFetch(url, { signal: AbortSignal.timeout(30_000) });
    if (r.ok) { const t = (await r.text()).trim(); if (/^(\d{1,3}\.){3}\d{1,3}$/.test(t)) { ip = t; break; } }
  } catch (e) { error = e.message; }
}
console.log(JSON.stringify({ preferredIpr, setupMs, ip, error }));
process.exit(0);
