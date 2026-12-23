// P4 小样本验证：全直连 / 全 mixnet / 混合调度三基线对比（同负载 16 次顺序调用）。
import { writeFileSync } from 'node:fs';

const BASE = process.env.BASE ?? 'http://127.0.0.1:8787';
const RPC = 'https://bsc-dataseed.bnbchain.org';
const WBNB = '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c';
const N = 16;
const WORKLOAD = [
  ['eth_blockNumber', []],
  ['eth_getBalance', [WBNB, 'latest']],
  ['eth_getCode', [WBNB, 'latest']],
  ['eth_chainId', []],
];
const HIGH = new Set(['eth_blockNumber', 'eth_getBalance', 'eth_getCode']);
const pct = (a, p) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.min(s.length - 1, Math.floor(s.length * p))] : 0; };

const runOne = async (method, params, mode) => {
  const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method, params });
  const t = performance.now();
  const url = mode === 'direct' ? RPC : `${BASE}/rpc`;
  const headers = { 'Content-Type': 'application/json', ...(mode === 'mixnet' ? { 'X-Force-Route': 'mixnet' } : {}) };
  const r = await fetch(url, { method: 'POST', headers, body, signal: AbortSignal.timeout(35_000) });
  const json = await r.json();
  return {
    method, status: r.status, error: json.error?.message ?? null,
    route: mode === 'direct' ? 'direct' : (r.headers.get('x-route') ?? 'unknown'),
    exitIp: r.headers.get('x-exit-ip') ?? null,
    latencyMs: Math.round(performance.now() - t),
  };
};

const summarize = (rows, mode) => {
  const high = rows.filter(r => HIGH.has(r.method));
  const highMixnet = high.filter(r => r.route === 'mixnet').length;
  return {
    mode, n: rows.length, ok: rows.filter(r => r.status === 200 && !r.error).length,
    p50: pct(rows.map(r => r.latencyMs), .5),
    p95: pct(rows.map(r => r.latencyMs), .95),
    p99: pct(rows.map(r => r.latencyMs), .99),
    highCount: high.length, highMixnet,
    highPrivacyCoverage: high.length ? +(highMixnet / high.length).toFixed(2) : 0,
    allPrivacyCoverage: +(rows.filter(r => r.route === 'mixnet').length / rows.length).toFixed(2),
    distinctExitIps: new Set(rows.map(r => r.exitIp).filter(Boolean)).size,
    errors: rows.filter(r => r.status !== 200 || r.error).map(r => `${r.method}:${r.error ?? r.status}`),
  };
};

const out = { at: new Date().toISOString(), sampleN: N, baselines: [] };
for (const mode of ['direct', 'mixnet', 'hybrid']) {
  const rows = [];
  for (let i = 0; i < N; i++) {
    const [method, params] = WORKLOAD[i % WORKLOAD.length];
    rows.push(await runOne(method, params, mode));
  }
  const s = summarize(rows, mode);
  s.rssMb = (await (await fetch(`${BASE}/api/metrics`)).json()).rssMb;
  s.pool = (await (await fetch(`${BASE}/api/pool`)).json()).ready;
  out.baselines.push(s);
  console.log(`${mode}: ok=${s.ok}/${N} p50=${s.p50} p95=${s.p95} p99=${s.p99} highPrivacy=${s.highPrivacyCoverage} exits=${s.distinctExitIps}`);
}

writeFileSync(`evidence/p4_small_sample_${out.at.replace(/[:.]/g, '-')}.json`, JSON.stringify(out, null, 2));
console.log(JSON.stringify(out, null, 2));
