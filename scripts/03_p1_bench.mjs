// P1 压测：8/32/64 并发下的吞吐、p99、队列、RSS、降级率与高敏流泄漏率。
import { writeFileSync } from 'node:fs';

const BASE = process.env.BASE ?? 'http://127.0.0.1:8787';
const WBNB = '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c';
const LEVELS = [8, 32, 64];
const HIGH = [
  ['eth_getBalance', [WBNB, 'latest']],
  ['eth_getCode', [WBNB, 'latest']],
  ['eth_call', [{ to: WBNB, data: '0x18160ddd' }, 'latest']],
  ['eth_getStorageAt', [WBNB, '0x0', 'latest']],
  ['eth_blockNumber', []],
  ['eth_getBlockByNumber', ['latest', false]],
];
const PUBLIC = ['eth_chainId', []];
const pct = (a, p) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.min(s.length - 1, Math.floor(s.length * p))] : 0; };

const metrics = async () => (await (await fetch(`${BASE}/api/metrics`)).json());
const call = async (i) => {
  const [method, params] = i % 7 === 6 ? PUBLIC : HIGH[i % HIGH.length];
  const t = performance.now();
  const r = await fetch(`${BASE}/rpc`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Agent-Id': `bench-agent-${i % 4}` },
    body: JSON.stringify({ jsonrpc: '2.0', id: i, method, params }),
  });
  const body = await r.json().catch(() => ({}));
  return {
    method, status: r.status, route: r.headers.get('x-route'),
    queueWaitMs: Number(r.headers.get('x-queue-wait-ms') ?? 0),
    latencyMs: Math.round(performance.now() - t),
    error: body.error ?? null,
  };
};

const results = [];
for (const n of LEVELS) {
  const before = await metrics();
  const t0 = performance.now();
  const rows = await Promise.all(Array.from({ length: n }, (_, i) => call(i)));
  const wallMs = Math.round(performance.now() - t0);
  const after = await metrics();
  const ok = rows.filter(r => r.status === 200 && !r.error);
  const highRows = rows.filter(r => HIGH.some(([m]) => m === r.method) && r.status === 200);
  const leaks = highRows.filter(r => r.route !== 'mixnet').length;
  const lats = rows.map(r => r.latencyMs);
  results.push({
    concurrency: n, wallMs, throughputRps: +(rows.length / (wallMs / 1000)).toFixed(2),
    ok: ok.length, failed: rows.length - ok.length,
    statusCounts: rows.reduce((a, r) => (a[r.status] = (a[r.status] ?? 0) + 1, a), {}),
    latencyMs: { p50: pct(lats, .5), p95: pct(lats, .95), p99: pct(lats, .99), max: Math.max(...lats) },
    queueWaitMs: { p50: pct(rows.map(r => r.queueWaitMs), .5), p95: pct(rows.map(r => r.queueWaitMs), .95) },
    highSensitivityCount: highRows.length, highSensitivityLeaks: leaks,
    rssMb: after.rssMb, rssDeltaMb: +(after.rssMb - before.rssMb).toFixed(1),
    serverQueueDepth: after.queueDepth, serverInFlight: after.inFlight,
    serverMaxQueueDepth: after.maxQueueDepth,
  });
  console.log(`N=${n}: ok=${ok.length}/${n} wall=${wallMs}ms p99=${results.at(-1).latencyMs.p99}ms leaks=${leaks} rss=${after.rssMb}MB`);
}

const out = { at: new Date().toISOString(), base: BASE, config: (await metrics()).config, results };
writeFileSync(`evidence/p1_bench_${out.at.replace(/[:.]/g, '-')}.json`, JSON.stringify(out, null, 2));
console.log(JSON.stringify(out.results, null, 2));
