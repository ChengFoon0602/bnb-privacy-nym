# Nym-shielded BSC RPC

BNB Privacy Hackathon · Nym 赛道原型。把 BSC 主网 JSON-RPC 请求强制经 Nym mixnet 发出，并自动生成符合 Nym 官方规范的 Routing Report 证据链。

## 运行

```bash
npm install
npm start     # 启动 P2 多出口池（POOL_SIZE 默认 3，建议显式设置）
# 打开 http://127.0.0.1:8787
npm test      # 对运行中的服务做 10 项一键复验
```

Node.js 需 ≥ 22.17.0 或 ≥ 24.2.0（`net.client.socket` bypass 检测依赖）。
可调参数：`POOL_SIZE`（默认 3，生产推荐 N+1）、`MAX_EXIT_SHARE`（默认 0.4，单出口最近 30 次路由占比上限）、`WORKER_BASE_PORT`（8788）、`MAX_CONCURRENCY`（池内调度 64，单 worker 串行）、`MAX_QUEUE`（128）、`QUEUE_TIMEOUT_MS`（15000）、`RESTART_DELAY_MS`（2000）。

## 接口

| 方法 | 路径 | 说明 |
|---|---|---|
| POST | `/rpc` | 策略分流：高敏强制 `mixFetch`、bypass 检出 503 fail-closed；公开方法走直连池；有界队列背压 |
| GET | `/api/evidence` | 当前隧道状态、源 IP、延迟、bypass 与连接明细 |
| GET | `/api/metrics` | 调度器配置/队列/吞吐/p99/RSS/结果统计 + 策略描述 |
| GET | `/api/policy` | 当前策略版本与公开方法列表 |
| GET | `/api/pool` | worker 状态、出口 IP、健康度评分、出口多样性与故障事件 |
| GET | `/api/agent/status` | Agent 闭环最近 20 轮运行记录与配置 |
| POST | `/api/agent/run` | 运行一轮 watchdog → risk → reporter(审批门禁) → feedback |
| POST | `/api/fault` | 故障注入 `{action:'kill'|'hang', workerId}` |
| POST | `/api/verify` | 跑完整四项验证，写 `evidence/verify_*.json` 与 `docs/routing_report.md` |
| GET | `/api/report.md` | 脱敏 Routing Report 下载（含第 5 节调度指标、第 6 节出口池与故障切换） |

## 结构

- `src/supervisor.mjs`：进程守护，隧道 `ExitSilent` / 握手失败时自动重启换出口
- `src/pool.mjs`：多出口池入口，在线 IPR 分配、健康度评分、轮询、故障切换与自愈
- `src/agent.mjs`：多 Agent 运营闭环与审批门禁
- `src/worker.mjs`：独立 pinned-IPR 隧道进程，mixnet-only RPC + bypass 监控 + 出口心跳
- `src/server.mjs`：隧道自举、bypass 监控、RPC 代理、证据 API、Markdown 报告生成
- `src/policy.mjs`：敏感度分级、延迟预算、Agent 提升规则（高敏永不降级 clearnet）
- `src/scheduler.mjs`：有界并发队列、背压、p50/p95/p99 与 RSS 指标
- `public/index.html`：零外部依赖单页证据与指标面板
- `scripts/01_source_ip.mjs` ~ `scripts/07_p3_agent_quota.mjs`：独立复现、压测、池验证与 Agent 闭环验证脚本
- `evidence/`：原始实测 JSON（含真实 IP，仅本地）；`docs/routing_report.md`：脱敏报告
- `plan.md`：动态推进计划与阶段实测记录
- `docs/pitch.md`、`docs/demo_script.md`、`docs/submission_copy.md`：提交叙事、录屏脚本与文案草稿
- `.gitignore` 已排除 `evidence/`（含真实 IP）、`node_modules/`、`.env`；`LICENSE` 为 MIT

## 状态（2026-12-23，P2 完成）

- P0：隧道、源 IP 对比、bypass check、4 条 BSC RPC 延迟基线全部 PASS
- P1：策略分流 + 双池 + 有界队列 + 指标 API + supervisor 自愈；8/32/64 并发压测完成，高敏流泄漏率 0，RSS 稳定 ~130 MB
- 关键结论：单条隧道内并发无收益（4→1 后 N=8 p99 从 24.3 s 降到 8.6 s），扩容需靠 P2 多进程出口池。**`src/scheduler.mjs` 完整支持多并发（4/2/1 实测均跑通，`MAX_CONCURRENCY` 可调），默认 1 是依据实测做的主动限速策略，不是实现能力上限**
- P2：2 个独立在线 IPR worker 出口池；连续 6 次请求覆盖 2 个出口 IP；kill 故障 6/6 切换成功、hang 故障 4/4 绕开，自愈恢复 ~136 s（期间服务不中断）
- P2 三出口检查：3 出口（合计 ~402 MB RSS）顺序 12 次覆盖 3 IP、并发 24 次 24/24 成功但全部集中到最快出口；1/3 kill 故障 11/12 切换成功、100.9 s 恢复至 3 就绪。结论：3 出口用于 N+1 冗余，出口多样性需靠「每出口请求占比上限」而非堆数量
- P3：出口配额（默认 0.4）修复集中问题，24 次调用分布 10/9/5；Agent 闭环（watchdog→risk→reporter→feedback）无人工介入运行，故障 2.96 s 恢复；运营台增加闭环面板与故障注入控件
- 待办：见 `plan.md`（P4 压测固化 → P5 提交四件套）
- P5 前置：提交叙事/评分对照、3 分钟录屏脚本、X 帖与旁白草稿已就绪；`npm test` 10/10 通过；24h 采样待周五执行
