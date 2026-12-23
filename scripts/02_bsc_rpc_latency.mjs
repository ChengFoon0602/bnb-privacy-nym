// BSC 主网 RPC 延迟基线 + bypass check + Routing Report 草稿生成。
// 依据：https://nym.com/docs/developers/routing-report.md
import dc from 'node:diagnostics_channel';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createPublicClient, http } from 'viem';
import { bsc } from 'viem/chains';
import { setupMixTunnel, mixFetch } from '@nymproject/mix-fetch';

const RPC = 'https://bsc-dataseed.bnbchain.org';
const WBNB = '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c';
const REPEATS = 3;
const [major, minor] = process.versions.node.split('.').map(Number);
if (!(major === 22 ? minor >= 17 : major === 24 ? minor >= 2 : major >= 25))
  throw new Error(`Node ${process.versions.node} 不支持完整 net.client.socket，需 22.17+ 或 24.2+`);

const connections = [];
let phase = 'setup';
const onSocket = ({ socket }) => {
  const openedIn = phase;
  let host, recorded = false;
  socket.once('lookup', (_e, _a, _f, name) => { host = name; });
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
console.log(`Tunnel ready after ${setupMs} ms`);

const makeClient = (fetchFn) => createPublicClient({
  cacheTime: 0, // 禁用 viem 客户端缓存，确保每次都发真实 RPC 请求
  chain: bsc,
  transport: http(RPC, { fetchFn, timeout: 90_000, retryCount: 0 }),
});

const FLOWS = [
  ['viem eth_blockNumber', c => c.getBlockNumber()],
  ['viem eth_getBalance (WBNB)', c => c.getBalance({ address: WBNB })],
  ['viem eth_getCode (WBNB)', c => c.getCode({ address: WBNB })],
  ['viem eth_call WBNB.totalSupply()', c => c.call({ to: WBNB, data: '0x18160ddd' })],
];

const median = a => { const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };
const runSuite = async (client, label) => {
  const out = {};
  for (const [name, fn] of FLOWS) {
    const samples = [];
    for (let i = 0; i < REPEATS; i++) {
      let res, lastErr;
      for (let attempt = 0; attempt < 3; attempt++) {
        const s = performance.now();
        try { res = await fn(client); samples.push(Math.round(performance.now() - s)); break; }
        catch (e) { lastErr = e; console.warn(`  ${name} retry ${attempt + 1}: ${e.shortMessage ?? e.message}`); }
      }
      if (res === undefined) throw lastErr;
      if (label === 'mixnet' && i === 0) console.log(`  ${name}: OK (${typeof res === 'bigint' ? res.toString().slice(0, 24) : String(res).slice(0, 24)})`);
    }
    out[name] = { samples, medianMs: median(samples) };
  }
  return out;
};

phase = 'app';
// 预热：把 DNS/TCP/TLS 建连成本移出计时样本（官方 integrating 指南）
const warmClient = makeClient(mixFetch);
try { await warmClient.getBlockNumber(); console.log('Warm-up OK'); }
catch (e) { console.warn(`Warm-up failed: ${e.shortMessage ?? e.message}`); }
const mixnet = await runSuite(makeClient(mixFetch), 'mixnet');
phase = 'baseline'; // 直连基线放在 app 流之后，避免复用 socket 掩盖 bypass
const direct = await runSuite(makeClient(fetch), 'direct');
dc.unsubscribe('net.client.socket', onSocket);

const tunnelHosts = [...new Set(connections.filter(c => c.phase === 'setup').map(c => c.host))];
const bypassHosts = [...new Set(connections.filter(c => c.phase === 'app' && !tunnelHosts.includes(c.host)).map(c => c.host))];
const bypassPass = bypassHosts.length === 0;

const result = {
  node: process.version, rpc: RPC, repeats: REPEATS, setupMs,
  tunnelHosts, bypassHosts, bypassPass, connections,
  flows: Object.fromEntries(FLOWS.map(([name]) => [name, {
    mixnetMs: mixnet[name].medianMs, mixnetSamples: mixnet[name].samples,
    directMs: direct[name].medianMs, directSamples: direct[name].samples,
  }])),
};
writeFileSync('evidence/02_bsc_rpc_latency.json', JSON.stringify(result, null, 2));

// 脱敏 Routing Report 草稿（合并 01 的源 IP 证据）
const ipEv = JSON.parse(readFileSync('evidence/01_source_ip.json', 'utf8'));
const sanitize = ip => /^(\d{1,3}\.){3}\d{1,3}$/.test(ip) ? '198.51.100.24' : '203.0.113.7';
const rows = FLOWS.map(([name]) => `| ${name} | ${result.flows[name].mixnetMs} | ${result.flows[name].directMs} |`).join('\n');
const report = `# Routing Report: bsc-rpc (draft)

Node ${process.version}. Tunnel ready after ${setupMs} ms. RPC: ${RPC}

## 1. Outbound flows

| Flow | Route | Reason for clearnet |
|---|---|---|
${FLOWS.map(([name]) => `| ${name} | mixnet | |`).join('\n')}
| nym-api topology and entry gateway | clearnet | The tunnel itself: the client must reach the mixnet. |
| ${new URL(RPC).host} and ${new URL(ipEv.echoUsed).host} (direct baseline) | clearnet | Direct baseline for source-IP and latency comparison only; app flows never use it. |

## 2. Source IP seen by echo service (${ipEv.echoUsed})

| Path | IP |
|---|---|
| Mixnet | ${sanitize(ipEv.viaMixnet)} |
| Direct | ${sanitize(ipEv.direct)} |

Result: ${ipEv.differ ? 'PASS, the IPs differ' : 'FAIL'}

## 3. Bypass check

| Host | Phase |
|---|---|
${tunnelHosts.map(h => `| ${h} | setup |`).join('\n')}

Result: ${bypassPass ? 'PASS, no new TCP connection to a host other than the tunnel hosts' : `FAIL, direct connections to ${bypassHosts.join(', ')}`}
Limits: the tunnel hosts are allowed after setup; reused sockets, UDP and other threads do not show.

## 4. Latency (median of ${REPEATS} runs, ms)

| Flow | Mixnet ms | Direct ms |
|---|---|---|
${rows}
`;
mkdirSync('docs', { recursive: true });
writeFileSync('docs/routing_report_draft.md', report);
console.log(`\nBypass: ${bypassPass ? 'PASS' : 'FAIL ' + bypassHosts.join(', ')}`);
console.log(JSON.stringify(result.flows, null, 2));
process.exit(bypassPass ? 0 : 1);
