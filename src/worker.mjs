// P2 出口池工作进程：固定一个在线 IPR，独立隧道 + bypass 监控 + mixnet-only RPC。
import './nym_api_shim.mjs';
import dc from 'node:diagnostics_channel';
import http from 'node:http';
import { setupMixTunnel, mixFetch, getTunnelState } from '@nymproject/mix-fetch';

const WORKER_ID = process.env.WORKER_ID ?? 'w0';
const PORT = Number(process.env.WORKER_PORT ?? 8788);
const PREFERRED_IPR = process.env.PREFERRED_IPR || undefined;
const RPC = 'https://bsc-dataseed.bnbchain.org';
const BUDGET_MS = Number(process.env.REQUEST_TIMEOUT_MS ?? 30_000);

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
await setupMixTunnel(PREFERRED_IPR ? { preferredIpr: PREFERRED_IPR } : {});
const setupMs = Math.round(performance.now() - t0);
const bypassStatus = () => {
  const tunnelHosts = [...new Set(connections.filter(c => c.phase === 'setup').map(c => c.host))];
  const bypassHosts = [...new Set(connections.filter(c => c.phase === 'app' && !tunnelHosts.includes(c.host)).map(c => c.host))];
  return { pass: bypassHosts.length === 0, tunnelHosts, bypassHosts };
};

// 探出口 IP，随 /health 上报，供池侧统计出口多样性；失败时可由 /health 重试
let exitIp = null, verifyState = null, lastProbeAt = 0;
const probeExitIp = async () => {
  lastProbeAt = Date.now();
  phase = 'baseline';
  for (const url of ['https://icanhazip.com', 'https://api.ipify.org', 'https://checkip.amazonaws.com']) {
    try {
      const r = await mixFetch(url, { signal: AbortSignal.timeout(20_000) });
      if (r.ok) { const t = (await r.text()).trim(); if (/^(\d{1,3}\.){3}\d{1,3}$/.test(t)) { exitIp = t; break; } }
    } catch { /* 下一个 echo 服务 */ }
  }
  phase = 'app';
  return exitIp;
};
if (!(await probeExitIp())) {
  console.error(`[${WORKER_ID}] pinned IPR unhealthy (echo probe failed); exiting for respawn`);
  process.exit(1);
}

// 周期性 echo 心跳：IPR 到公网的出口失效时主动退出，让池换 IPR 重建
let echoFails = 0;
setInterval(async () => {
  try {
    phase = 'baseline';
    const r = await mixFetch('https://icanhazip.com', { signal: AbortSignal.timeout(20_000) });
    if (r.ok && /^(\d{1,3}\.){3}\d{1,3}$/.test((await r.text()).trim())) echoFails = 0;
    else echoFails++;
  } catch { echoFails++; }
  phase = 'app';
  if (echoFails >= 3) {
    console.error(`[${WORKER_ID}] echo heartbeat failed ${echoFails}x; exiting for respawn`);
    process.exit(1);
  }
}, 60_000).unref();

const send = (res, status, body, headers = {}) => {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', ...headers });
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
    if (req.method === 'GET' && url.pathname === '/api/report.md') {
      const s = verifyState;
      const report = `# Routing Report: ${WORKER_ID} (exit pool member)

Worker ${WORKER_ID}, Node ${process.version}, tunnel setup ${setupMs} ms, preferredIpr=${PREFERRED_IPR ?? 'auto'}, exitIp=${exitIp ?? 'n/a'}

## 1. Outbound flows

| Flow | Route | Reason for clearnet |
|---|---|---|
| BSC JSON-RPC (high sensitivity) | mixnet | |
| nym-api topology and entry gateway | clearnet | The tunnel itself. |
| echo service / BSC RPC (direct baseline) | clearnet | Direct baseline for source-IP and latency comparison only. |

## 2. Source IP seen by echo service (${s?.echoUsed ?? 'n/a'})

| Path | IP |
|---|---|
| Mixnet | ${s ? s.viaMixnet.replace(/^(\d{1,3}\.){3}\d{1,3}$/, '198.51.100.24') : 'n/a'} |
| Direct | ${s ? s.direct.replace(/^(\d{1,3}\.){3}\d{1,3}$/, '203.0.113.7').replace(/[0-9a-f]{4}:/gi, 'xxxx:') : 'n/a'} |

Result: ${s?.differ ? 'PASS, the IPs differ' : 'FAIL / not run'}

## 3. Bypass check

| Host | Phase |
|---|---|
${bypassStatus().tunnelHosts.map(h => `| ${h} | setup |`).join('\n')}

Result: ${bypassStatus().pass ? 'PASS, no new TCP connection to a host other than the tunnel hosts' : 'FAIL'}
`;
      return send(res, 200, report, { 'Content-Type': 'text/markdown; charset=utf-8' });
    }
    if (req.method === 'POST' && url.pathname === '/api/verify') {
      let viaMixnet, direct, echoUsed;
      for (const u of ['https://icanhazip.com', 'https://api.ipify.org', 'https://checkip.amazonaws.com']) {
        try {
          phase = 'app';
          const r = await mixFetch(u, { signal: AbortSignal.timeout(30_000) });
          if (!r.ok) continue;
          viaMixnet = (await r.text()).trim();
          phase = 'baseline';
          direct = (await (await fetch(u, { signal: AbortSignal.timeout(15_000) })).text()).trim();
          echoUsed = u;
          break;
        } catch { /* 下一个 echo */ }
      }
      phase = 'app';
      verifyState = { echoUsed, viaMixnet, direct, differ: Boolean(viaMixnet && direct && viaMixnet !== direct), at: new Date().toISOString() };
      return send(res, 200, JSON.stringify({ workerId: WORKER_ID, exitIp, ...verifyState, bypass: bypassStatus() }));
    }
    if (req.method === 'GET' && url.pathname === '/health') {
      const t = getTunnelState();
      if (!exitIp && Date.now() - lastProbeAt > 5000) await probeExitIp();
      return send(res, t.state === 'failed' ? 503 : 200, JSON.stringify({
        workerId: WORKER_ID, port: PORT, preferredIpr: PREFERRED_IPR,
        setupMs, exitIp, tunnelState: t.state, bypass: bypassStatus(),
      }));
    }
    if (req.method === 'GET' && url.pathname === '/shutdown') {
      send(res, 200, JSON.stringify({ shutdown: WORKER_ID }));
      setTimeout(() => process.exit(0), 50);
      return;
    }
    if (req.method === 'POST' && url.pathname === '/rpc') {
      const bypass = bypassStatus();
      if (!bypass.pass) return send(res, 503, JSON.stringify({ error: 'fail-closed: bypass detected', hosts: bypass.bypassHosts }));
      const t = getTunnelState();
      if (t.state === 'failed') { console.error(`[${WORKER_ID}] tunnel failed: ${t.reason?.kind}`); process.exit(1); }
      const body = await readBody(req);
      const r = await mixFetch(RPC, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body,
        signal: AbortSignal.timeout(BUDGET_MS),
      });
      return send(res, r.status, await r.text(), {
        'X-Worker-Id': WORKER_ID, 'X-Exit-Ip': exitIp ?? '', 'X-Bypass-Pass': String(bypass.pass),
      });
    }
    send(res, 404, JSON.stringify({ error: 'not found' }));
  } catch (e) {
    console.error(`[${WORKER_ID}] ${e.shortMessage ?? e.message}`);
    send(res, 500, JSON.stringify({ error: e.shortMessage ?? e.message, workerId: WORKER_ID }));
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`[${WORKER_ID}] ready after ${setupMs} ms, exitIp=${exitIp}, ipr=${PREFERRED_IPR?.slice(0, 24) ?? 'auto'}`);
});
