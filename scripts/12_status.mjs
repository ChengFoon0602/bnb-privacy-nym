// 采样巡检：读取最新 p4_24h JSONL，输出累计覆盖、延迟、错误与是否停滞。
import { readdirSync, readFileSync } from 'node:fs';

const file = readdirSync('evidence')
  .filter(f => /^p4_24h_.*\.jsonl$/.test(f))
  .sort()[0];
if (!file) { console.log('NO LOG'); process.exit(0); }
const lines = readFileSync('evidence/' + file, 'utf8').trim().split('\n').filter(Boolean);
const rounds = lines.map(l => JSON.parse(l));
const last = rounds[rounds.length - 1];
const all = rounds.flatMap(r => r.rows);
const pct = (a, p) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.min(s.length - 1, Math.floor(s.length * p))] : 0; };
const lats = all.map(r => r.latencyMs);
const l = await fetch('http://127.0.0.1:8787/api/pool', { signal: AbortSignal.timeout(4000) }).then(r => r.json()).catch(() => null);
const staleMin = Math.round((Date.now() - Date.parse(last.at)) / 60_000);
const out = {
  file, rounds: rounds.length, calls: all.length,
  coverageHours: +((last.coverageMs ?? 0) / 3600_000).toFixed(2),
  ok: all.filter(r => r.status === 200 && !r.error).length,
  errorCount: all.filter(r => r.status !== 200 || r.error).length,
  p50: pct(lats, .5), p95: pct(lats, .95), p99: pct(lats, .99),
  lastRoundAt: last.at, staleMin,
  poolReady: l?.ready ?? 'DOWN',
  recentErrors: rounds.slice(-3).flatMap(r => r.errors ?? []),
};
console.log(JSON.stringify(out, null, 2));
