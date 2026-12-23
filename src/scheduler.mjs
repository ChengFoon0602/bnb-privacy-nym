// 有界并发调度器：限制 mixnet 隧道并发与队列深度，背压 overflow 直接拒绝而非无限堆积。
export class SchedulerError extends Error {
  constructor(status, code) { super(code); this.status = status; this.code = code; }
}

const MAX_SAMPLES = 5000;
const pct = (arr, p) => {
  if (!arr.length) return 0;
  const s = [...arr].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(s.length * p))];
};

// 调度器完整支持任意 maxConcurrency（实测 4/2/1，亦可通过 MAX_CONCURRENCY 环境变量调高）。
// 默认 1 是实测调优后的主动限速，不是实现能力上限：单条 Nym 隧道按 Poisson 速率发送，
// 隧道内并发 >1 只会增加队列等待与 p99（N=8 时 4→1 使 p99 从 24.3 s 降到 8.6 s）。
// 横向扩容靠 P2 多进程出口池，不靠隧道内并发。
export function createScheduler({ maxConcurrency = 1, maxQueue = 64, queueTimeoutMs = 15_000 } = {}) {
  let inFlight = 0;
  const waiters = [];
  const outcomes = {};
  const latencySamples = [];
  const queueWaitSamples = [];
  const byRoute = { mixnet: 0, direct: 0 };
  let maxQueueDepth = 0;
  const startedAt = new Date().toISOString();

  const record = (outcome, route, latencyMs, queueWaitMs) => {
    outcomes[outcome] = (outcomes[outcome] ?? 0) + 1;
    byRoute[route] = (byRoute[route] ?? 0) + 1;
    if (latencyMs != null) {
      latencySamples.push(latencyMs);
      if (latencySamples.length > MAX_SAMPLES) latencySamples.shift();
    }
    if (queueWaitMs != null) {
      queueWaitSamples.push(queueWaitMs);
      if (queueWaitSamples.length > MAX_SAMPLES) queueWaitSamples.shift();
    }
  };

  const run = async (route, fn) => {
    let queueWaitMs = 0;
    if (route === 'mixnet') {
      if (waiters.length >= maxQueue) { record('queue_full', route); throw new SchedulerError(429, 'queue_full'); }
      if (inFlight >= maxConcurrency) {
        const t = performance.now();
        await new Promise((resolve, reject) => {
          const item = {
            resolve, reject,
            timer: setTimeout(() => {
              const i = waiters.indexOf(item);
              if (i >= 0) waiters.splice(i, 1);
              record('queue_wait_timeout', route);
              reject(new SchedulerError(429, 'queue_wait_timeout'));
            }, queueTimeoutMs),
          };
          waiters.push(item);
          maxQueueDepth = Math.max(maxQueueDepth, waiters.length);
        });
        queueWaitMs = Math.round(performance.now() - t);
      } else inFlight++;
    }
    const start = performance.now();
    try {
      const result = await fn();
      record('ok', route, Math.round(performance.now() - start), queueWaitMs);
      return { result, queueWaitMs };
    } catch (e) {
      const outcome = /timeout|timed out/i.test(e.shortMessage ?? e.message) ? 'timeout' : 'error';
      record(outcome, route, Math.round(performance.now() - start), queueWaitMs);
      throw e;
    } finally {
      if (route === 'mixnet') {
        const next = waiters.shift();
        if (next) { clearTimeout(next.timer); next.resolve(); }
        else inFlight--;
      }
    }
  };

  const snapshot = () => ({
    config: { maxConcurrency, maxQueue, queueTimeoutMs },
    startedAt,
    inFlight,
    queueDepth: waiters.length,
    maxQueueDepth,
    rssMb: +(process.memoryUsage().rss / 1048576).toFixed(1),
    outcomes,
    byRoute,
    latencyMs: { p50: pct(latencySamples, .5), p95: pct(latencySamples, .95), p99: pct(latencySamples, .99), n: latencySamples.length },
    queueWaitMs: { p50: pct(queueWaitSamples, .5), p95: pct(queueWaitSamples, .95), n: queueWaitSamples.length },
  });

  return { run, snapshot };
}
