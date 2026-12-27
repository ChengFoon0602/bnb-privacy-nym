# Nym-shielded BSC RPC · Enterprise Multi-Agent Privacy Routing Gateway

BNB Privacy Hackathon · Nym 赛道提交。

面向加密基金 / Web3 支付与薪资服务商 / 链上研究机构多 Agent 运营后台的隐私路由网关：把 BSC 主网 JSON-RPC 按敏感度分级路由，高敏流强制走 Nym mixnet，公开方法走直连池，出口池健康度与配额联合调度，并自动生成可复验的脱敏 Routing Report。

官方范本是「单隧道、单应用、证明流量走了 mixnet」；本项目是它的生产形态：多进程 pinned-IPR 出口池 + 策略分流 + 有界队列 + 出口配额 + Agent 运营闭环 + 心跳自愈。

**诚实边界**：mixnet 默认约 55 包/秒、上限约 100 KB/s，只适合低频、高敏、带身份或意图的运营动作；高并发与内存优化发生在调度与资源隔离层，不给 mixnet 提速。不做赛道排除项（grid trading、MEV 敏感 swap、bulk uploads、B402 merchant-to-facilitator、链上地址隐私）。

## 运行与复验

```bash
npm install
npm start     # 启动 3 出口池（POOL_SIZE=3）
# 浏览器打开 http://127.0.0.1:8787
npm test      # 对运行中的服务做 10 项一键复验
```

Node.js ≥ 22.17.0 或 ≥ 24.2.0（`net.client.socket` 发布全部 socket，bypass 检测依赖；低于此版本会假 PASS）。

| 环境变量 | 默认 | 说明 |
|---|---|---|
| `POOL_SIZE` | `3` | 独立 pinned-IPR 隧道进程数（N+1 冗余） |
| `MAX_EXIT_SHARE` | `0.4` | 单出口在最近 30 次路由中的占比上限 |
| `MAX_CONCURRENCY` / `MAX_QUEUE` / `QUEUE_TIMEOUT_MS` | `64` / `128` / `15000` | 池级调度器有界队列与背压 |
| `RESTART_DELAY_MS` | `15000` | 出口重建退避，避免触发 Nym 拓扑端点限流 |
| `WORKER_BASE_PORT` | `8788` | worker HTTP 端口起始 |

不修改 `DebugConfig` 降低 mixnet 延迟。

## 接口

| 方法 | 路径 | 说明 |
|---|---|---|
| POST | `/rpc` | 策略分流：高敏强制 `mixFetch`，bypass 检出 503 fail-closed；公开方法走直连池；有界队列背压 |
| GET | `/api/evidence` | 当前隧道状态、源 IP、延迟、bypass 与连接明细 |
| GET | `/api/metrics` | 调度器配置/队列/吞吐/p99/RSS/结果统计 + 策略描述 |
| GET | `/api/policy` | 当前策略版本与公开方法列表 |
| GET | `/api/pool` | worker 状态、出口 IP、健康度评分、出口多样性与故障事件 |
| GET | `/api/agent/status` | Agent 闭环最近 20 轮运行记录与配置 |
| POST | `/api/agent/run` | 运行一轮 watchdog → risk → reporter(审批门禁) → feedback |
| POST | `/api/fault` | 故障注入 `{action:'kill'|'hang', workerId}` |
| POST | `/api/verify` | 跑完整四项验证，写 `evidence/verify_*.json` 与 `docs/routing_report.md` |
| GET | `/api/report.md` | 脱敏 Routing Report（七节，RFC 5737 文档地址） |

## 结构与证据

- `src/pool.mjs`：多出口池入口，在线 IPR 拓扑分配、健康度评分、出口配额、故障切换与自愈
- `src/worker.mjs`：独立 pinned-IPR 隧道进程，mixnet-only RPC + bypass 监控 + 60 s echo 心跳（连续 3 次失败退出重建）
- `src/nym_api_shim.mjs`：Nym WASM 客户端 API 请求改写为官方 CDN fronting 端点，并对 429 退避重试
- `src/policy.mjs` / `src/scheduler.mjs` / `src/agent.mjs`：敏感度分级、有界队列与背压、Agent 运营闭环
- `src/server.mjs` / `src/supervisor.mjs`：单隧道守护实现与报告生成
- `public/index.html`：零外部依赖单页证据与指标面板；`?demo=1` 为自动演示模式（画面中 IP 全部脱敏）
- `scripts/10_one_click_verify.mjs`：`npm test` 10 项一键复验
- `docs/routing_report.md`：脱敏七节 Routing Report
- `docs/p4_24h_summary.md`：24h 跨时段稳定性采样结果
- `docs/pitch.md`：项目叙事与评分对照
- `evidence/`：原始实测 JSON（含真实 IP，仅本地；`.gitignore` 排除，不进公开仓库）

## 实测结果

| 项 | 数据 |
|---|---|
| 一键复验 | `npm test` 10/10 PASS（3 出口就绪、策略分流、源 IP 对比、bypass、4 条 BSC 流延迟、出口配额、Agent 闭环、七节脱敏报告） |
| 三基线（同负载 16 次） | 全直连 p50 97 ms / 隐私 0%；全 mixnet p99 31.97 s / 隐私 100%；混合调度 p99 4.11 s / 高敏隐私 100% |
| 出口配额 | 24 次调用分布 10/9/5（上限 0.4，修复 P2 的 24/24 集中） |
| 单隧道并发结论 | 并发 4→2→1 后 N=8 p99 从 24.3 s 降到 8.6 s；**调度器完整支持多并发（`MAX_CONCURRENCY` 可调），默认 1 是主动限速策略，不是实现能力上限** |
| 高频采样 | 80/80 成功，p50 1003 / p95 3576 / p99 7005 ms |
| 24h 采样 | 96 轮 / 1536 次 / 24.00 h，全程 94.0%、自愈修复后 96.2%，覆盖 26 个出口，RSS 62.9–75.5 MB 无泄漏 |
| 认证 | MIT（见 `LICENSE`） |
