// 出站流敏感度策略：默认高敏走 mixnet 且 fail-closed，仅公开无身份方法可直连。
// 安全不变量：Agent 覆盖只能提升隐私等级，不能把高敏流降级为 clearnet。
const PUBLIC_METHODS = new Set(['eth_chainId', 'net_version', 'web3_clientVersion']);
const AGENT_ELEVATE = new Set(); // 需要强制走 mixnet 的 agentId 集合，如 'public-indexer'

export const POLICY_VERSION = 'p1.0';

export function classify(body, agentId = '') {
  const method = body?.method ?? '';
  const isPublic = PUBLIC_METHODS.has(method);
  const elevated = AGENT_ELEVATE.has(agentId);
  const route = (isPublic && !elevated) ? 'direct' : 'mixnet';
  return {
    route,
    sensitivity: route === 'mixnet' ? 'high' : 'low',
    reason: elevated ? `agent ${agentId} elevated` : isPublic ? 'public method, no identity' : 'identity/intent-bearing RPC',
    budgetMs: route === 'mixnet' ? 30_000 : 10_000,
  };
}

export const describePolicy = () => ({
  version: POLICY_VERSION,
  publicMethods: [...PUBLIC_METHODS],
  elevatedAgents: [...AGENT_ELEVATE],
  invariant: '高敏流永不回落 clearnet；覆盖规则只能提升隐私等级',
});
