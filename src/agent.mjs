// P3 多 Agent 运营闭环：watchdog → risk → reporter(审批门禁) → feedback。
// 所有链上查询经 callRpc 走 mixnet 出口池，不直接访问 clearnet。
const WBNB = '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c';
const MAX_RUNS = 20;

export function createAgent({ callRpc, getPool }) {
  const runs = [];
  const snapshots = new Map();
  const config = { targets: [WBNB], minReadyWorkers: 2, maxExitShare: 0.4 };

  const run = async () => {
    const started = performance.now();
    const poolBefore = getPool();
    const flags = [];
    const steps = [];

    // 1. watchdog：经隐私出口池采集 BSC 状态
    let watchdog = {};
    try {
      const [block, balance] = await Promise.all([
        callRpc('eth_blockNumber', []),
        callRpc('eth_getBalance', [WBNB, 'latest']),
      ]);
      watchdog = {
        block: BigInt(block.result).toString(),
        balance: BigInt(balance.result).toString(),
        exits: [block.exitIp, balance.exitIp].filter(Boolean),
        workers: [block.workerId, balance.workerId].filter(Boolean),
        latencyMs: [block.latencyMs, balance.latencyMs],
      };
      steps.push({ name: 'watchdog', status: 'ok', at: new Date().toISOString() });
    } catch (e) {
      steps.push({ name: 'watchdog', status: 'error', error: e.message });
      flags.push({ level: 'high', code: 'rpc_failed', detail: e.message });
    }

    // 2. risk：与上次快照比对 + 池健康度 + 出口集中度
    const prev = snapshots.get(WBNB);
    if (prev && watchdog.block && BigInt(watchdog.block) <= BigInt(prev.block))
      flags.push({ level: 'high', code: 'chain_stalled', detail: `block ${watchdog.block} <= prev ${prev.block}` });
    if (prev && watchdog.balance && watchdog.balance !== prev.balance)
      flags.push({ level: 'info', code: 'balance_changed', detail: `${prev.balance} -> ${watchdog.balance}` });
    if (poolBefore.ready < config.minReadyWorkers)
      flags.push({ level: 'high', code: 'pool_degraded', detail: `ready=${poolBefore.ready} < ${config.minReadyWorkers}` });
    const maxShare = Math.max(0, ...poolBefore.workers.map(w => w.share30 ?? 0));
    if (maxShare > config.maxExitShare)
      flags.push({ level: 'medium', code: 'exit_concentration', detail: `max share30=${maxShare}` });
    if (watchdog.block && watchdog.balance) snapshots.set(WBNB, { block: watchdog.block, balance: watchdog.balance });
    steps.push({ name: 'risk', status: 'ok', flags: flags.length });

    // 3. reporter：审批门禁 + 可供 AI 运营助手消费的诊断上下文
    const approvalRequired = flags.some(f => f.level === 'high');
    const triage = flags.length
      ? flags.map(f => `[${f.level}] ${f.code}: ${f.detail}`).join('; ')
      : 'no anomaly; all monitored flows stayed inside mixnet exit pool';
    steps.push({ name: 'reporter', status: 'ok', approvalRequired });
    const report = {
      at: new Date().toISOString(),
      durationMs: Math.round(performance.now() - started),
      watchdog, flags, approvalRequired, triage,
      aiOpsPrompt: `Analyze this BNB Chain privacy gateway ops event: ${triage}. Pool ready=${poolBefore.ready}, exit IPs=${poolBefore.distinctExitIps.join(',')}, max exit share=${maxShare}. Suggest next operational action.`,
    };

    // 4. feedback：出口配额已对集中度生效；健康度 EWMA 已在 pool 内更新
    const feedback = {
      exitQuotaActive: true, maxExitShare: config.maxExitShare, observedMaxShare: maxShare,
      healthEwmaActive: true, autoRecovered: poolBefore.ready >= config.minReadyWorkers,
    };
    const record = { ...report, steps, feedback };
    runs.unshift(record);
    if (runs.length > MAX_RUNS) runs.pop();
    return record;
  };

  return { run, status: () => ({ config, runs }) };
}
