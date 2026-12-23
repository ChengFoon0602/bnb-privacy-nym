// 企业级多 Agent 隐私路由网关（P1）：策略分流 + 有界并发队列 + Routing Report 证据服务。
// 高敏流强制走 mixFetch；bypass 检出即 fail-closed，绝不回落 clearnet。
import dc from 'node:diagnostics_channel';
import http from 'node:http';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createPublicClient, http as viemHttp } from 'viem';
import { bsc } from 'viem/chains';
import { setupMixTunnel, mixFetch, getTunnelState } from '@nymproject/mix-fetch';
import { classify, describePolicy } from './policy.mjs';
import { createScheduler, SchedulerError } from './scheduler.mjs';

const PORT = Number(process.env.PORT ?? 8787);
const RPC = 'https://bsc-dataseed.bnbchain.org';
const WBNB = '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c';
const ECHO_URLS = ['https://api.ipify.org', 'https://icanhazip.com', 'https://checkip.amazonaws.com'];
const REPEATS = 3;
const scheduler = createScheduler({
  // 默认 1 是实测调优后的主动限速（4/2/1 均跑通，见 plan.md），非实现限制
  maxConcurrency: Number(process.env.MAX_CONCURRENCY ?? 1),
  maxQueue: Number(process.env.MAX_QUEUE ?? 64),
  queueTimeoutMs: Number(process.env.QUEUE_TIMEOUT_MS ?? 15_000),
});
const [major, minor] = process.versions.node.split('.').map(Number);
if (!(major === 22 ? minor >= 17 : major === 24 ? minor >= 2 : major >= 25))
  throw new Error(`Node ${process.versions.node} 需 22.17+ 或 24.2+ 才能完整检测 bypass`);

// ── Bypass 监控（必须在 setupMixTunnel 之前订阅）──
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
phase = 'app';

const bypassStatus = () => {
  const tunnelHosts = [...new Set(connections.filter(c => c.phase === 'setup').map(c => c.host))];
  const bypassHosts = [...new Set(connections.filter(c => c.phase === 'app' && !tunnelHosts.includes(c.host)).map(c => c.host))];
  return { pass: bypassHosts.length === 0, tunnelHosts, bypassHosts };
};

// 隧道是一次性的：出口静默等失败无法在进程内恢复，退出让 supervisor 用新出口重启
const ensureTunnelHealthy = () => {
  const t = getTunnelState();
  if (t.state === 'failed') {
    console.error(`[tunnel failed] ${t.reason?.kind ?? 'unknown'}; exiting for supervisor restart`);
    process.exit(1);
  }
};

const makeClient = (fetchFn) => createPublicClient({
  cacheTime: 0,
  chain: bsc,
  transport: viemHttp(RPC, { fetchFn, timeout: 90_000, retryCount: 0 }),
});

const FLOWS = [
  ['viem eth_blockNumber', c => c.getBlockNumber()],
  ['viem eth_getBalance (WBNB)', c => c.getBalance({ address: WBNB })],
  ['viem eth_getCode (WBNB)', c => c.getCode({ address: WBNB })],
  ['viem eth_call WBNB.totalSupply()', c => c.call({ to: WBNB, data: '0x18160ddd' })],
];
const median = a => { const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };

// 预热：DNS/TCP/TLS 建连不计入延迟样本
try { await makeClient(mixFetch).getBlockNumber(); console.log('Warm-up OK'); }
catch (e) { console.warn(`Warm-up failed: ${e.shortMessage ?? e.message}`); }

const state = { node: process.version, setupMs, rpc: RPC, sourceIp: null, latency: null, verifiedAt: null };
const sanitizeIp = ip => /^(\d{1,3}\.){3}\d{1,3}$/.test(ip) ? '198.51.100.24' : '203.0.113.7';

const sourceIp = async (fetchFn, url) => {
  const r = await fetchFn(url, { signal: AbortSignal.timeout(30_000) });
  if (!r.ok) throw new Error(`${url} HTTP ${r.status}`);
  const ip = (await r.text()).trim();
  if (!/^(\d{1,3}\.){3}\d{1,3}$|^[0-9a-f]*:[0-9a-f:.]+$/i.test(ip)) throw new Error(`非 IP 响应: ${ip.slice(0, 80)}`);
  return ip;
};

const runSuite = async (fetchFn, label) => {
  const client = makeClient(fetchFn);
  const out = {};
  for (const [name, fn] of FLOWS) {
    const samples = [];
    for (let i = 0; i < REPEATS; i++) {
      let lastErr;
      for (let attempt = 0; attempt < 3; attempt++) {
        const s = performance.now();
        try { await fn(client); samples.push(Math.round(performance.now() - s)); lastErr = null; break; }
        catch (e) { lastErr = e; console.warn(`  ${label} ${name} retry ${attempt + 1}: ${e.shortMessage ?? e.message}`); }
      }
      if (lastErr) throw lastErr;
    }
    out[name] = { samples, medianMs: median(samples) };
  }
  return out;
};

let verifying = false;
const verify = async () => {
  if (verifying) throw new Error('verification already running');
  verifying = true;
  try {
    let viaMixnet, direct, echoUsed;
    phase = 'app';
    for (const url of ECHO_URLS) {
      try {
        viaMixnet = await sourceIp(mixFetch, url);
        phase = 'baseline';
        direct = await sourceIp(fetch, url);
        phase = 'app';
        echoUsed = url;
        break;
      } catch (e) { phase = 'app'; console.warn(`echo ${url} 失败: ${e.message}`); }
    }
    if (!viaMixnet) throw new Error('所有 echo 服务均不可用');
    phase = 'app';
    const mix = await runSuite(mixFetch, 'mixnet');
    phase = 'baseline'; // 直连基线放在 app 流之后，避免复用 socket 掩盖 bypass
    const dir = await runSuite(fetch, 'direct');
    phase = 'app';
    state.sourceIp = { echoUsed, viaMixnet, direct, differ: viaMixnet !== direct };
    state.latency = Object.fromEntries(FLOWS.map(([name]) => [name, {
      mixnetMs: mix[name].medianMs, mixnetSamples: mix[name].samples,
      directMs: dir[name].medianMs, directSamples: dir[name].samples,
    }]));
    state.verifiedAt = new Date().toISOString();
    const bypass = bypassStatus();
    mkdirSync('evidence', { recursive: true });
    writeFileSync(`evidence/verify_${state.verifiedAt.replace(/[:.]/g, '-')}.json`,
      JSON.stringify({ ...state, bypass, connections }, null, 2));
    writeFileSync('docs/routing_report.md', buildReport(bypass));
    console.log(`Verify done: sourceIp=${state.sourceIp.differ ? 'PASS' : 'FAIL'} bypass=${bypass.pass ? 'PASS' : 'FAIL'}`);
    return { ...state, bypass };
  } finally { verifying = false; }
};

const buildReport = (bypass) => {
  const s = state.sourceIp, l = state.latency;
  const latRows = l ? FLOWS.map(([name]) => `| ${name} | ${l[name].mixnetMs} | ${l[name].directMs} |`).join('\n') : '| (未运行) | | |';
  return `# Routing Report: Nym-shielded BSC RPC

Node ${state.node}. Tunnel ready after ${setupMs} ms. RPC: ${state.rpc}. Verified: ${state.verifiedAt ?? 'n/a'}

## 1. Outbound flows

| Flow | Route | Reason for clearnet |
|---|---|---|
${FLOWS.map(([name]) => `| ${name} | mixnet | |`).join('\n')}
| nym-api topology and entry gateway | clearnet | The tunnel itself: the client must reach the mixnet. |
| ${new URL(RPC).host} (policy-authorized direct pool) | clearnet | Low-sensitivity public methods (${describePolicy().publicMethods.join(', ')}) classified by policy ${describePolicy().version}. |
| ${new URL(RPC).host} and ${s ? new URL(s.echoUsed).host : 'echo service'} (direct baseline) | clearnet | Direct baseline for source-IP and latency comparison only; app flows never use it. |

## 2. Source IP seen by echo service (${s?.echoUsed ?? 'n/a'})

| Path | IP |
|---|---|
| Mixnet | ${s ? sanitizeIp(s.viaMixnet) : 'n/a'} |
| Direct | ${s ? sanitizeIp(s.direct) : 'n/a'} |

Result: ${s?.differ ? 'PASS, the IPs differ' : 'FAIL / not run'}

## 3. Bypass check

| Host | Phase |
|---|---|
${bypass.tunnelHosts.map(h => `| ${h} | setup |`).join('\n')}

Result: ${bypass.pass ? 'PASS, no new TCP connection to a host other than the tunnel hosts' : `FAIL, direct connections to ${bypass.bypassHosts.join(', ')}`}
Limits: the tunnel hosts are allowed after setup; reused sockets, UDP and other threads do not show.

## 4. Latency (median of ${REPEATS} runs, ms)

| Flow | Mixnet ms | Direct ms |
|---|---|---|
${latRows}

## 5. Scheduling & resource metrics (P1)

| Item | Value |
|---|---|
| Policy | ${describePolicy().version}; public methods: ${describePolicy().publicMethods.join(', ')} |
| Concurrency limit / max queue | ${scheduler.snapshot().config.maxConcurrency} / ${scheduler.snapshot().config.maxQueue} |
| Outcomes | ${JSON.stringify(scheduler.snapshot().outcomes)} |
| Latency p50 / p95 / p99 ms | ${scheduler.snapshot().latencyMs.p50} / ${scheduler.snapshot().latencyMs.p95} / ${scheduler.snapshot().latencyMs.p99} (n=${scheduler.snapshot().latencyMs.n}) |
| Peak queue depth | ${scheduler.snapshot().maxQueueDepth} |
| Process RSS | ${scheduler.snapshot().rssMb} MB |
`;
};

const send = (res, status, body, type = 'application/json; charset=utf-8', headers = {}) => {
  res.writeHead(status, { 'Content-Type': type, ...headers });
  res.end(body);
};
const readBody = (req) => new Promise((resolve, reject) => {
  let data = '';
  req.on('data', c => { data += c; if (data.length > 1e6) reject(new Error('body too large')); });
  req.on('end', () => resolve(data));
  req.on('error', reject);
});

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  try {
    if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
      return send(res, 200, readFileSync('public/index.html'), 'text/html; charset=utf-8');
    }
    if (req.method === 'GET' && url.pathname === '/api/evidence') {
      return send(res, 200, JSON.stringify({ ...state, bypass: bypassStatus(), traffic: connections }));
    }
    if (req.method === 'GET' && url.pathname === '/api/metrics') {
      return send(res, 200, JSON.stringify({ ...scheduler.snapshot(), policy: describePolicy(), bypass: bypassStatus() }));
    }
    if (req.method === 'GET' && url.pathname === '/api/policy') {
      return send(res, 200, JSON.stringify(describePolicy()));
    }
    if (req.method === 'GET' && url.pathname === '/api/report.md') {
      return send(res, 200, buildReport(bypassStatus()), 'text/markdown; charset=utf-8');
    }
    if (req.method === 'POST' && url.pathname === '/api/verify') {
      return send(res, 200, JSON.stringify(await verify()));
    }
    if (req.method === 'POST' && url.pathname === '/rpc') {
      const body = await readBody(req);
      let json;
      try { json = JSON.parse(body); } catch { return send(res, 400, JSON.stringify({ error: 'invalid JSON' })); }
      const decision = classify(json, String(req.headers['x-agent-id'] ?? ''));
      // 高敏流 fail-closed：检测到任何绕过即拒绝，绝不回落 clearnet
      if (decision.route === 'mixnet') {
        const bypass = bypassStatus();
        if (!bypass.pass) return send(res, 503, JSON.stringify({ error: 'fail-closed: bypass detected', hosts: bypass.bypassHosts }));
        ensureTunnelHealthy();
      }
      const fetchFn = decision.route === 'mixnet' ? mixFetch : fetch;
      // 策略授权的直连池属于显式 clearnet 流，单独标记 phase，不计为绕过
      const prevPhase = phase;
      if (decision.route === 'direct') phase = 'direct';
      let scheduled;
      try {
        scheduled = await scheduler.run(decision.route, () =>
          fetchFn(RPC, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body,
            signal: AbortSignal.timeout(decision.budgetMs),
          }));
      } finally { phase = prevPhase; }
      const { result: r, queueWaitMs } = scheduled;
      return send(res, r.status, await r.text(), 'application/json; charset=utf-8', {
        'X-Route': decision.route,
        'X-Sensitivity': decision.sensitivity,
        'X-Policy-Reason': decision.reason,
        'X-Queue-Wait-Ms': String(queueWaitMs),
      });
    }
    send(res, 404, JSON.stringify({ error: 'not found' }));
  } catch (e) {
    console.error(`[${req.method} ${url.pathname}] ${e.message}`);
    const status = e instanceof SchedulerError ? e.status : 500;
    send(res, status, JSON.stringify({ error: e.code ?? e.shortMessage ?? e.message }));
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`Tunnel ready after ${setupMs} ms; gateway=${bypassStatus().tunnelHosts.join(', ')}`);
  console.log(`Nym-shielded BSC RPC gateway: http://127.0.0.1:${PORT}`);
});
