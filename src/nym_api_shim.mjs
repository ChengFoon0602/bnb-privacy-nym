// Nym WASM 客户端内置 API 域名在部分网络下 DNS 被污染；改写为官方 CDN fronting 端点。
const origFetch = globalThis.fetch;
globalThis.fetch = async function (input, init) {
  const url = typeof input === 'string' ? input : input?.url ?? String(input);
  const rewritten = url.includes('validator.nymtech.net')
    ? url.replace('validator.nymtech.net', 'cdn1.media-platform.net')
    : url;
  if (process.env.NYM_SHIM_LOG && rewritten !== url) console.log('[nym-shim]', url, '->', rewritten);
  const target = rewritten === url ? input : rewritten;
  for (let i = 0; ; i++) {
    const res = await origFetch.call(this, target, init);
    // CDN fronting 端点会对高频重建限流，退避重试避免雪崩
    if (res.status !== 429 || i >= 3) return res;
    await new Promise(r => setTimeout(r, 5000 * (i + 1)));
  }
};
