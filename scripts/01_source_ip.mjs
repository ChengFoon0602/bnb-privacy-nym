// 初步连通性测试：Nym mix-fetch 隧道建立、echo 源 IP 对比、bypass 检测。
// 依据：https://nym.com/docs/developers/routing-report.md
import dc from 'node:diagnostics_channel';
import { writeFileSync, mkdirSync } from 'node:fs';
import { setupMixTunnel, mixFetch } from '@nymproject/mix-fetch';

const [major, minor] = process.versions.node.split('.').map(Number);
const supported = major === 22 ? minor >= 17 : major === 24 ? minor >= 2 : major >= 25;
if (!supported) throw new Error(`Node ${process.versions.node} 不支持完整 net.client.socket，需 22.17+ 或 24.2+`);

const ECHO_URLS = ['https://api.ipify.org', 'https://icanhazip.com', 'https://checkip.amazonaws.com'];
const connections = [];
let phase = 'setup';

const onSocket = ({ socket }) => {
  const openedIn = phase;
  let host;
  let recorded = false;
  socket.once('lookup', (_e, _addr, _family, name) => { host = name; });
  socket.on('connectionAttempt', (ip, port) => {
    if (recorded) return;
    recorded = true;
    connections.push({ phase: openedIn, host: host ?? ip, port });
  });
};
dc.subscribe('net.client.socket', onSocket);

const t0 = performance.now();
await setupMixTunnel();
const setupMs = Math.round(performance.now() - t0);
phase = 'app';
console.log(`Tunnel ready after ${setupMs} ms`);

const sourceIp = async (fetchFn, url) => {
  const r = await fetchFn(url, { signal: AbortSignal.timeout(30_000) });
  if (!r.ok) throw new Error(`${url} HTTP ${r.status}`);
  const ip = (await r.text()).trim();
  if (!/^(\d{1,3}\.){3}\d{1,3}$|^[0-9a-f]*:[0-9a-f:.]+$/i.test(ip)) throw new Error(`非 IP 响应: ${ip.slice(0, 80)}`);
  return ip;
};

let viaMixnet, direct, echoUsed;
for (const url of ECHO_URLS) {
  try {
    viaMixnet = await sourceIp(mixFetch, url);
    phase = 'baseline';
    direct = await sourceIp(fetch, url);
    phase = 'app';
    echoUsed = url;
    break;
  } catch (e) {
    phase = 'app';
    console.warn(`echo ${url} 失败: ${e.message}`);
  }
}
if (!viaMixnet) throw new Error('所有 echo 服务均不可用');

phase = 'baseline'; // 基线请求不计入 bypass
dc.unsubscribe('net.client.socket', onSocket);
const tunnelHosts = [...new Set(connections.filter(c => c.phase === 'setup').map(c => c.host))];
const bypassHosts = [...new Set(connections.filter(c => c.phase === 'app' && !tunnelHosts.includes(c.host)).map(c => c.host))];

const result = {
  node: process.version,
  setupMs,
  echoUsed,
  viaMixnet,
  direct,
  differ: viaMixnet !== direct,
  tunnelHosts,
  bypassHosts,
  bypassPass: bypassHosts.length === 0,
  connections,
  note: '本地证据文件含真实 IP，公开报告前需替换为文档地址',
};
mkdirSync('evidence', { recursive: true });
writeFileSync('evidence/01_source_ip.json', JSON.stringify(result, null, 2));
console.log(JSON.stringify({ setupMs, echoUsed, viaMixnet, direct, differ: result.differ, tunnelHosts, bypassPass: result.bypassPass, bypassHosts }, null, 2));
process.exit(result.differ && result.bypassPass ? 0 : 1);
