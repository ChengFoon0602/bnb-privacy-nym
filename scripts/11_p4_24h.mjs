// P4 24h 跨时段稳定性采样：可续跑累计，每次启动自动接上最新 JSONL，直到累计 24h 观测覆盖。
import { appendFileSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';

const BASE = process.env.BASE ?? 'http://127.0.0.1:8787';
const TARGET_MS = Number(process.env.TARGET_H ?? 24) * 3600_000;
const SESSION_MS = Number(process.env.SESSION_H ?? 0) * 3600_000;
const INTERVAL_MS = Number(process.env.INTERVAL_MIN ?? 15) * 60_000;
const PER_ROUND = Number(process.env.PER_ROUND ?? 16);
const WBNB = '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c';
const WORKLOAD = [
  ['eth_blockNumber', []],
  ['eth_getBalance', [WBNB, 'latest']],
  ['eth_getCode', [WBNB, 'latest']],
  ['eth_chainId', []],
];
const pct = (a, p) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.min(s.length - 1, Math.floor(s.length * p))] : 0; };
const j = async (path) => (await fetch(BASE + path, { signal: AbortSignal.timeout(10_000) })).json();

const call = async (method, params) => {
  const t = performance.now();
  try {
    const r = await fetch(`${BASE}/rpc`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      signal: AbortSignal.timeout(45_000),
    });
    const json = await r.json().catch(() => ({}));
    return {
      method, status: r.status, error: json.error?.message ?? null,
      route: r.headers.get('x-route'), exitIp: r.headers.get('x-exit-ip'),
      workerId: r.headers.get('x-worker-id'),
      latencyMs: Math.round(performance.now() - t),
    };
  } catch (e) {
    return { method, status: 0, error: e.message, route: null, exitIp: null, workerId: null, latencyMs: Math.round(performance.now() - t) };
  }
};

const prev = process.env.RESUME_FROM ?? readdirSync('evidence')
  .filter(f => /^p4_24h_.*\.jsonl$/.test(f))
  .sort((a, b) => statSync('evidence/' + b).mtimeMs - statSync('evidence/' + a).mtimeMs)[0];
const JSONL = prev ? (prev.startsWith('evidence/') ? prev : 'evidence/' + prev) : `evidence/p4_24h_${new Date().toISOString().replace(/[:.]/g, '-')}.jsonl`;
const SUMMARY = JSONL.replace(/\.jsonl$/, '.json');
const sessionId = new Date().toISOString();
const sessionStartedAt = Date.now();
const rounds = prev ? readFileSync(JSONL, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l)) : [];
let coverageMs = rounds.length ? rounds[rounds.length - 1].coverageMs ?? 0 : 0;
let stopping = false;
process.on('SIGINT', () => { stopping = true; });
process.on('SIGTERM', () => { stopping = true; });

const writeSummary = (reason) => {
  const all = rounds.flatMap(r => r.rows);
  const lats = all.map(r => r.latencyMs);
  const byHour = {};
  for (const r of rounds) {
    const h = r.at.slice(0, 13);
    (byHour[h] ??= []).push(r);
  }
  const hourly = Object.entries(byHour).map(([hour, rs]) => {
    const rows = rs.flatMap(r => r.rows);
    const l = rows.map(r => r.latencyMs);
    return {
      hourUtc: hour, rounds: rs.length, n: rows.length,
      ok: rows.filter(r => r.status === 200 && !r.error).length,
      p50: pct(l, .5), p95: pct(l, .95), p99: pct(l, .99), max: Math.max(...l),
      distinctExits: new Set(rows.map(r => r.exitIp).filter(Boolean)).size,
      minReady: Math.min(...rs.map(r => r.poolReady)),
      maxRssMb: Math.max(...rs.map(r => r.rssMb)),
    };
  });
  const out = {
    at: new Date().toISOString(), reason, completed: coverageMs >= TARGET_MS,
    coverageMs, coverageHours: +(coverageMs / 3600_000).toFixed(2), targetHours: TARGET_MS / 3600_000,
    sessions: new Set(rounds.map(r => r.sessionId).filter(Boolean)).size,
    intervalMin: INTERVAL_MS / 60_000, perRound: PER_ROUND,
    totalRounds: rounds.length, totalCalls: all.length,
    overall: {
      ok: all.filter(r => r.status === 200 && !r.error).length,
      p50: pct(lats, .5), p95: pct(lats, .95), p99: pct(lats, .99), max: Math.max(...lats),
      distinctExits: new Set(all.map(r => r.exitIp).filter(Boolean)).size,
      errors: all.filter(r => r.status !== 200 || r.error).map(r => `${r.method}:${r.error ?? r.status}`),
    },
    hourly, rounds,
  };
  writeFileSync(SUMMARY, JSON.stringify(out, null, 2));
  console.log(`[24h] ${reason} rounds=${rounds.length} calls=${all.length} coverage=${out.coverageHours}h/${out.targetHours}h sessions=${out.sessions} ok=${out.overall.ok} p50=${out.overall.p50} p95=${out.overall.p95} p99=${out.overall.p99} -> ${SUMMARY}`);
};

console.log(`[24h] start target=${TARGET_MS / 3600_000}h covered=${(coverageMs / 3600_000).toFixed(2)}h interval=${INTERVAL_MS / 60_000}m perRound=${PER_ROUND} -> ${JSONL}`);
let k = 0;
while (!stopping && coverageMs < TARGET_MS && (!SESSION_MS || Date.now() - sessionStartedAt < SESSION_MS)) {
  const roundStart = Date.now();
  k++;
  const rows = [];
  for (let i = 0; i < PER_ROUND; i++) {
    const [method, params] = WORKLOAD[(k * PER_ROUND + i) % WORKLOAD.length];
    rows.push(await call(method, params));
  }
  let pool = {}, metrics = {};
  try { pool = await j('/api/pool'); metrics = await j('/api/metrics'); } catch (e) { pool = { ready: 0, workers: [] }; metrics = { rssMb: 0 }; }
  const summary = {
    round: rounds.length + 1, sessionId, at: new Date(roundStart).toISOString(),
    ok: rows.filter(r => r.status === 200 && !r.error).length, n: rows.length,
    p50: pct(rows.map(r => r.latencyMs), .5), p95: pct(rows.map(r => r.latencyMs), .95),
    p99: pct(rows.map(r => r.latencyMs), .99), max: Math.max(...rows.map(r => r.latencyMs)),
    mixnet: rows.filter(r => r.route === 'mixnet').length,
    direct: rows.filter(r => r.route === 'clearnet' || r.route === 'direct').length,
    distinctExits: new Set(rows.map(r => r.exitIp).filter(Boolean)).size,
    distribution: rows.reduce((a, r) => (a[r.exitIp ?? 'none'] = (a[r.exitIp ?? 'none'] ?? 0) + 1, a), {}),
    share30: (pool.workers ?? []).map(w => w.share30),
    poolReady: pool.ready ?? 0, rssMb: metrics.rssMb ?? 0,
    errors: rows.filter(r => r.status !== 200 || r.error).map(r => `${r.method}:${r.error ?? r.status}`),
  };
  const roundElapsed = Date.now() - roundStart;
  const wait = Math.min(Math.max(0, INTERVAL_MS - roundElapsed), Math.max(0, TARGET_MS - coverageMs - roundElapsed));
  coverageMs += roundElapsed + wait;
  const checkpoint = { ...summary, coverageMs, rows };
  appendFileSync(JSONL, JSON.stringify(checkpoint) + '\n');
  rounds.push(checkpoint);
  if (wait > 0) {
    // 分段等待，使 SIGINT/SIGTERM 能及时落盘汇总
    const until = Date.now() + wait;
    while (!stopping && Date.now() < until) await new Promise(r => setTimeout(r, Math.min(1000, until - Date.now())));
  }
}
writeSummary(stopping ? 'signal' : coverageMs >= TARGET_MS ? 'completed' : 'session_limit');
