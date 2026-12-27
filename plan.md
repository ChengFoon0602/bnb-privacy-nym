# BNB Privacy Hackathon · Nym 赛道推进计划

> 状态：待评审（2026-12-23）。本文件是活的计划，每阶段结束按实测结果更新「当前状态」与「变更记录」，不预先锁死方案。

## 1. 定位与硬边界

**作品定位**：面向加密基金 / Web3 支付与薪资服务商 / 链上研究机构多 Agent 运营后台的**企业级隐私路由网关**（参考实现 + 可压测垂直切片）。Nym mixnet 是可插拔传输之一，不是全部。

**目标用户真实痛点**：① 多 Agent 共用出口时，RPC/API 元数据泄露策略与运营节奏；② 高并发下出口资源与内存失控；③ 合规审计需要可验证的路由证据。

**技术边界（必须诚实写明）**：mixnet 默认约 55 包/秒、上限约 100 KB/s，单次 RPC 0.6–2.6 s，只适合**低频、高敏、带身份或意图的运营动作**；高并发与内存优化发生在**外围调度与资源隔离层**，不试图给 mixnet 提速。

**赛道禁区**：grid trading、MEV 敏感 swap、bulk uploads、B402 merchant-to-facilitator、链上地址隐私。不做「匿名地址」卖点。

**截止**：2027-01-15 23:59 UTC（北京 01-16 07:59）；奖项 01-22 公布。提交四件套：代码仓库、App 网站、X 帖、视频 pitch；另加 Nym Routing Report 四项。

## 2. 目标架构（四层融合）

| 层 | 职责 | 对应工程方向 |
|---|---|---|
| 策略层 | 按 `method` / 参数 / 调用方 Agent 身份给出站流打敏感度标签；绑定延迟预算与合规白名单；LLM 辅助生成与解释策略，运营侧审批 | AI + 运营 |
| 调度层 | 隐私-SLA 联合调度：Agent 隐私预算（单位时间 mixnet 配额）+ 出口池健康度（延迟/成功率/IP 多样性）→ 选 mixnet 出口 / 直连池 / 排队 / 拒绝；高敏流 fail-closed | 架构融合算法 |
| 执行层 | N 个独立隧道进程组成出口池，每进程 RSS 与队列有界；JSON-RPC 批量合并、紧凑缓冲、背压与过载保护；直连池 keep-alive 复用 | 高并发内存优化 |
| 闭环层 | Agent 任务 → 路由决策 → 证据采集 → 泄漏/性能评估 → 反馈调权（出口健康度 EWMA、预算重分配）→ 自动 Routing Report + 可选 BSC 测试网存证 | 智能体系统闭环 |

**与官方参考的差异**：官方是「单隧道、单应用、静态证明流量走了 mixnet」；本项目是「多 Agent、多出口、隐私与 SLA 可调度、资源有界、闭环自愈」。官方只给 Zcash 写了现成 swizzle 策略，BSC 空白，可作为后续差异化加分项（非主线）。

## 3. 分阶段路线与决策门槛

| 阶段 | 内容 | 验证指标 | Go / 回退门槛 |
|---|---|---|---|
| P0 基线 ✅ 已完成 | `mixFetch` + viem 打通 BSC 主网；四项 Routing Report 证据；单隧道 `/rpc` 代理 + 证据面板 | 源 IP 不同、bypass=PASS、4 条流延迟中位数 833/1019/1700/979 ms（clearnet ~100 ms） | 已通过 |
| P1 策略 + 双池 + 有界队列 ✅ 已完成 | 策略表（敏感度分级、延迟预算、Agent 提升规则）；mixnet 池 / 直连池分流；有界并发队列与背压；高敏流 fail-closed；supervisor 出口失败自愈；`/api/metrics` 与 `/api/policy`；保留 `/api/verify` 与 `/api/report.md` | 见「当前状态」的三组并发对比实测；高敏流泄漏率 = 0 | 32 并发 p99 达 15.6 s 触发门槛 → 按实测调低 `maxConcurrency` 4→2→1，确认隧道内并发无益，扩容留给 P2 多进程出口池。**注意：默认 1 是主动限速调优，调度器本身完整支持多并发（实测 4/2/1，`MAX_CONCURRENCY` 可调），不是实现能力限制** |
| P2 多出口池 + 故障切换 ✅ 已完成 | 从 nym-api 实时拓扑取在线 IPR 并随机分配；2 个独立 worker 进程各持固定 `preferredIpr` 隧道；健康度评分（成功率×EWMA 延迟×连败惩罚）+ 近同分轮询；故障注入 `kill` / `hang` 与自动重 spawn | 见「当前状态」；连续请求出口 IP 多样性、kill 切换成功率、hang 绕开率、恢复时间 | go/no-go 门槛已通过（双在线 IPR 出口 IP 不同）；实测旧 IPR 会失效，改为运行时从拓扑动态获取，保留失败退出+重 spawn 自愈 |
| P3 Agent 闭环 + 运营台 ✅ 已完成 | 出口配额调度（修复 P2 负载下出口集中）；多 Agent 工作流（watchdog → risk → reporter/审批门禁 → feedback）；运营台增加闭环面板、出口占比与故障注入控件；Routing Report 第 7 节 | 见「当前状态」P3 实测；24 次调用出口分布 10/9/5，Agent 闭环无人工介入完成，报告随运行状态更新 | 配额目标 0.4 实测 0.417（30 窗口与 24 样本的边界误差），较 P2 的 24/24 集中显著改善；Agent 告警分级修正后无误报 |
| P4 压测与证据固化 ✅ 已完成 | 三组对比基线（全 mixnet / 全直连 / 混合调度）；24h 跨时段稳定性采样；脱敏 Routing Report + 附录（并发/内存/隐私指标） | 小样本 16×3 通过；80 次高频 p99 7.01 s；24h 采样 96 轮 / 1536 次 / 24.00 h，全程 94.0%、自愈修复后 96.2%，覆盖 26 个出口 | 已通过，见 `docs/p4_24h_summary.md` |
| P5 提交四件套 | 公开仓库（README + license + 复现说明）、可访问网站、X 帖、2–3 分钟视频 pitch；按赛道要求补合作方表单 | 四件套齐全、提前 2 天提交 | 任何对外发布须经郑欢明确同意 |

## 4. 风险与回退

| 风险 | 表现 | 回退 |
|---|---|---|
| 出口网关波动 | 单次 setup 曾达 31 s，首请求偶发 60 s 超时 | 预热 + 重试 + 出口健康度降权；超时阈值可配置 |
| 多进程内存 | 每个 WASM 隧道自带 client identity 与 cover traffic | 限制隧道进程数（先 2→4），每进程设 RSS 上限与队列上限 |
| 赛道范围误判 | 若产品叙事滑向「交易策略保护」 | 严守禁区，叙事锚定「机构运营元数据与合规审计」 |
| 时间不足 | 22 天内 P3/P4 压缩 | 优先保 P1+P2+P4 的硬指标与四项 Routing Report，P3 降级为静态策略面板 |

## 5. 动态调整规则

1. 每阶段结束更新本文件「当前状态」与「变更记录」，写明实测数字与决策依据。
2. 触发调整的条件：实测指标跌破门槛、`preferredIpr` 不可用、赛道规则更新、或出现更高价值的产业对接点。
3. 调整只改本计划与对应代码，不扩大到无关功能；大改动先给方案再动手。

## 6. 当前状态（2026-12-23）

- P0 完成：mixnet 打通 BSC 主网，四项 Routing Report 证据齐备。
- P1 完成（2026-12-23 20:31）：服务运行于 `http://127.0.0.1:8787`，由 `src/supervisor.mjs` 守护。
  - 压测脚本 `scripts/03_p1_bench.mjs`，8/32/64 并发（每波 6 种高敏 RPC + 1 公开方法）：
    - `maxConcurrency=4`：N=8 ok 7/8 p99 24.3 s；N=32 ok 11/32（21×429）p99 26.4 s；RSS 128.5→133.9 MB。
    - `maxConcurrency=2`：N=8 ok 7/8 p99 12.1 s；N=32 ok 19/32 p99 15.5 s；RSS 129.3→140.8 MB。
    - `maxConcurrency=1`（选定默认）：N=8 ok 7/8 p99 8.6 s；N=32 ok 18/32（14×429）p99 15.6 s；N=64 ok 21/64（43×429）p99 15.1 s；RSS 129.6→134.2 MB。
  - 三组实验高敏流泄漏率均为 **0**；429 为有界队列主动背压，非隐私泄漏。
  - 关键结论：单条 Nym 隧道的 Poisson 发送队列使隧道内并发无收益（4→1 后 N=8 p99 从 24.3 s 降到 8.6 s），RSS 稳定在 ~130 MB；扩容必须靠多进程出口池（P2）与按敏感度分流的直连池，而非提高隧道并发。
  - **实现能力澄清**：`src/scheduler.mjs` 是完整的信号量 + 有界队列并发调度器，4/2/1 三组实测均真实跑通，`MAX_CONCURRENCY` 环境变量可任意调高；默认 1 是依据实测数据选择的**主动限速策略**，避免无收益的排队与 p99 恶化，不是「实现不了多并发」。比赛评分在 Nym 赛道不奖励隧道内并发，故把工程投入放在横向多进程出口池（P2）与策略分流上。
  - 稳定性实测：`ExitSilent` 与 IPR 握手超时会导致隧道一次性失败，已加 `getTunnelState()` 检测 + supervisor 自动重启换出口。
- P2 完成（2026-12-23 21:02）：入口 `src/pool.mjs` + 工作进程 `src/worker.mjs`，`npm start` 默认起 2 出口池（当前运行任务 `pwsh-a645c2fc72394e61`）。
  - go/no-go 门槛 `scripts/04_preferred_ipr_probe.mjs`：两个实时在线 IPR 分别经独立进程得到不同出口 IP（文档地址 `198.51.100.10` vs `198.51.100.11`）；先前用历史日志里的旧 IPR 全部超时，故改为运行时从 Nym 拓扑端点（633 个在线 exit_ipr）随机取。
  - 池验证 `scripts/05_p2_pool_test.mjs`：连续 6 次 `eth_blockNumber` 覆盖 **2 个不同出口 IP**；`kill w0` 后 6/6 请求成功切换至 w1，恢复耗时 135.7 s（期间仍可用）；`hang w0` 后 4/4 绕开降权 worker。
  - 稳定性实测：`ExitSilent` / IPR 握手超时仍偶发，已加出口 echo 心跳失败即退出 + 池侧 90 s 启动超时重 spawn；故障期间另一 worker 持续服务，无 clearnet 回落。
  - Routing Report 增加第 6 节「Exit pool & failover」；`/api/pool` 与 `/api/fault` 供运营台使用。
- P3 待启动。

### P3 实测（2026-12-23 21:33）

- `scripts/07_p3_agent_quota.mjs`：23 次有效调用分布 8/10/2（配额 0.5 时），看出配额上限需收紧；将 `MAX_EXIT_SHARE` 默认改为 **0.4** 并严格 `<` 判定后，24 次顺序调用分布 **10 / 9 / 5**，最大占比 **0.417**（`share30` 0.21/0.38/0.42），相比 P2 的 24/24 集中显著改善。
- Agent 闭环连续 3 轮无人工介入完成，`watchdog` 两次链上查询均经 mixnet 出口池（记录出口 IP），`risk` 输出结构化 flags，`reporter` 生成审批门禁与 AI 运营诊断上下文，`feedback` 记录配额与 EWMA 状态；单轮 0.9–3.7 s。
- 故障注入 `kill` 后 2.96 s 恢复至 3 就绪，Agent 闭环 `autoRecovered=true`；`GET /api/report.md` 含第 7 节。
- 修正告警分级：WBNB 合约地址的 BNB 余额本身随充提变化，`balance_changed` 从 high 降为 info，避免审批门禁误报；审批门禁只对 `rpc_failed` / `chain_stalled` / `pool_degraded` 触发。
- 证据：`evidence/p3_agent_quota_*.json`、`evidence/p3_quota_04.json`。
- P4 待启动。

### P4 小样本验证（2026-12-23 21:40，`scripts/08_p4_small_sample.mjs`）

同负载 16 次顺序调用（12 高敏 + 4 公开，4 种方法循环），三基线均 16/16 成功：

| 基线 | p50 ms | p95 / p99 ms | 高敏流隐私覆盖 | 全流覆盖 | 出口 IP 数 |
|---|---|---|---|---|---|
| 全直连 | 97 | 1092 / 1092 | 0% | 0% | 0 |
| 全 mixnet（`X-Force-Route: mixnet`） | 1281 | 31973 / 31973 | 100% | 100% | 3 |
| 混合调度（默认策略） | 994 | 4111 / 4111 | 100% | 75% | 3 |

- 结论：混合调度在**保持 100% 高敏流隐私**的前提下，把 p95/p99 从 31.97 s 降到 4.11 s（约 7.8×），且 3 个出口均被用到；全直连 p50 约 10× 快但零隐私保护。这就是「隐私-SLA 联合调度」的核心量化依据。
- 局限：16 次小样本下单个 mixnet 慢请求即可主导 p99（31.97 s），不能作为稳定性结论；P4 全量阶段需扩大样本并跨天采样，确认 p95/p99 分布与出口故障率。
- 证据：`evidence/p4_small_sample_*.json`。

### P4 高频采样（2026-12-23 21:48，`scripts/09_p4_highfreq.mjs`）

连续 5 轮 × 16 次混合调度请求（共 80 次，约 100 s）：

| 指标 | 结果 |
|---|---|
| 成功率 | **80 / 80**，零错误 |
| 总体延迟 | p50 1003 ms、p95 3576 ms、p99 **7005 ms**、max 7005 ms |
| 逐轮 p95 | 7005 / 4246 / 3050 / 3576 / 3998 ms |
| 出口分布 | 3 个出口，`share30` 稳定在 0.37–0.40 / 0.20–0.23 / 0.40，配额 0.4 生效 |
| 池与内存 | pool ready=3 全程；池进程 RSS 162.5→164.2 MB（+1.7 MB，无泄漏迹象） |

- 对比 16 次小样本 p99 31.97 s，80 次高频采样把 p99 收敛到 7.01 s，说明小样本极端值属偶发出口抖动而非系统性退化；跨 24h 多时段采样仍待做。
- 「一天」定义：连续 24 小时（跨时段观察出口质量波动），不是白天 8 小时。
- 证据：`evidence/p4_highfreq_*.json`。

### P4 24h 采样（2026-12-25）

- 15:33–15:54 受阻：`validator.nymtech.net` DNS 被污染（每次解析返回随机 IP，HTTPS 超时），改走 Nym 官方 CDN fronting 端点 `https://cdn1.media-platform.net/api/v1/nym-nodes/described`（624 个在线 exit IPR），新增 `src/nym_api_shim.mjs` 并在 `src/worker.mjs` 入口将 WASM 客户端的 API 请求一并改写；但当时 mixFetch 回程全超时、12-23 可用的 5 个出口 `51264` 端口不可达，判定为移动 WiFi 出口对 Nym 流量的临时阻断。
- 16:09 日本直连节点测试：拓扑与隧道能建（w2 ready 8.5 s），但 echo 探针失败且节点导致 harness 连接异常，放弃。
- 21:03 切回 WiFi（`zgbyjm` 2.4G）后连通性恢复：单隧道 setup 16 s，echo 6.6 s 返回文档地址 `198.51.100.24`，BSC `eth_blockNumber` 6.4 s 返回 `0x86dcc0b`；3 出口池 ready=3。
- 顺带修复 4 个工程问题：
  - `src/pool.mjs` `sanitizeIp` 按不同真实 IP 映射到不同文档地址，且 `buildFullReport()` 每次清空映射，避免直连与 mixnet 同为 IPv4 时脱敏后伪装成相同 IP；
  - `src/pool.mjs` `spawnWorker` 加 generation 并在 90 s 启动超时时 `SIGKILL` 旧子进程，消除重拨竞态导致的 `EADDRINUSE:127.0.0.1:8789`；
  - `scripts/10_one_click_verify.mjs` `rpc()` 捕获超时返回 `status=0`，避免单条出口抖动直接崩溃；
  - `scripts/11_p4_24h.mjs` 改为**可续跑累计模式**：自动接上最新 `evidence/p4_24h_*.jsonl`，按累计观测覆盖计 24 h（支持 `TARGET_H`/`SESSION_H`/`RESUME_FROM`），校园网或 WiFi 不能长开时分段补齐。
- 21:34 启动采样：`node scripts/11_p4_24h.mjs`（每 15 分钟一轮 ×16 次混合调度，目标 24 h = 96 轮 / 1536 次）。第 1 轮 15/16 成功，p50 1288 ms、p95 32544 ms，1 条 `eth_getCode:500`，poolReady=3，RSS 162.6 MB；当晚出口质量波动明显（w0 setup 66 s，`npm test` 在 9–10/10 间波动）。
- 22:30 巡检发现自愈机制失效：第 4 轮 12 条高敏流全 45 s 超时（4/16），三个 worker 的 `score` 全归零但 `poolReady=3` 仍报健康。根因：`src/worker.mjs` 的 echo 探测只在启动时执行一次，`/health` 不重探；`src/pool.mjs` `score()` 连续失败后归零，pickWorker 退回轮询，继续喂死出口。
- 22:39 修复并加限流保护：
  - `src/worker.mjs` 每 60 s 做一次 mixFetch echo 心跳，连续 3 次失败即 `process.exit(1)` 换 IPR 重建；
  - `src/pool.mjs` `consecutiveFails >= 6` 即 `SIGKILL` 触发 respawn；`RESTART_DELAY_MS` 从 2 s 提到 15 s，避免重建过频把 Nym CDN fronting 拓扑端点打到 429；
  - `src/nym_api_shim.mjs` 对 429 做 5/10/15 s 退避重试。
- 22:56 重启池后 ready=3（新出口），23:00 续跑采样；第 5 轮 **16/16 成功**，p50 1312 ms、p95 31715 ms，share30=0.4/0.2/0.4，w0/w2 健康度恢复（score 0.574/0.595）。累计 1.25 h / 80 次。
- 22:30 起每 2 小时定时巡检 + 断线自动续跑（schedule `06dd5dd9-2813-4780-9056-21917e212ff7`）；新增 `scripts/12_status.mjs` 输出累计覆盖、成功率、分位延迟与停滞时长。
- **24h 完成（2026-12-26 22:00 CST）**：96 轮 / 1536 次，累计覆盖 24.00 h（2 个 session，跨 2026-12-25T13:34:42Z ~ 2026-12-26T13:45:45Z）。全程 1443/1536 = **94.0%** 成功，p50 900 / p95 26756 / p99 45011 ms，覆盖 **26 个不同出口 IP**，池进程 RSS 62.9–75.5 MB 无泄漏。剔除修复前前 4 轮（40 次死出口超时）后：1472 次调用 1416 成功 = **96.2%**，p50 885 / p95 11053 / p99 45001 ms。逐小时明细见 `docs/p4_24h_summary.md`，原始数据 `evidence/p4_24h_2026-12-25T13-34-42-908Z.{jsonl,json}`。

### P5 前置准备（2026-12-23 22:11）

- **报告一致性修复**：`/api/verify` 在 pool 架构下现完整执行 echo 源 IP + bypass + 4 条 BSC 流 ×3 延迟基线，`docs/routing_report.md` 七节全部由当前 pool 状态生成；第 6 节出口 IP 也脱敏为文档地址。
- **一键复验**：`npm test`（`scripts/10_one_click_verify.mjs`）10/10 PASS，覆盖 3 出口就绪、策略分流、源 IP 对比、bypass、4 条延迟、出口配额、Agent 闭环、七节脱敏报告。
- **公开仓库安全**：`.gitignore` 排除 `evidence/`（含真实 IP 与 IPv6）、`node_modules/`、`.env`、`package-lock.json`；`LICENSE` 为 MIT。
- **提交文案草稿（未发布）**：`docs/pitch.md`（叙事 + 30/25/25/20 评分对照）、`docs/demo_script.md`（3 分钟录屏脚本）、`docs/submission_copy.md`（X 帖 4 条 + 视频旁白）。
- **3 分钟演示视频完成（2026-12-27 20:56）**：`evidence/demo_pitch.mp4`（1260×840，H.264/AAC，3:00，内置烧录英文字幕 + 英文 AI 配音）。Demo 模式见 `public/index.html?demo=1`（自动按时间轴执行 RPC probe / 出口配额 / Agent 闭环 / kill 故障注入 / 完整验证 / 报告与权衡展示，全屏画面中真实 IP 全部映射为 RFC 5737 文档地址）。英文字幕 `docs/demo_subtitles_en.srt`，英文旁白 `docs/demo_narration_en.md`；配音生成脚本 `scripts/14_voiceover.ps1`（Windows SAPI Zira）与 `scripts/15_assemble_voiceover.py`，录屏脚本 `scripts/16_record_demo.py`。
  - 配音方案：用户选择 edge-tts 神经语音（`edge-tts 7.4.3`，`en-US-GuyNeural`）。首次测试时移动网络阻断 `speech.platform.bing.com:443`，先用离线 SAPI Zira 完成画面录制；切到香港节点后改为**逐条字幕合成**（`scripts/18_voiceover_cues.py`）：按 `demo_subtitles_en.srt` 的 18 条 cue 逐条生成语音并放到各自时间窗内，18 条全部落在对应字幕区间（仅 4 条需 +10%/+20% 语速），与烧录字幕逐句对齐，再与 `evidence/demo_raw.mp4` 混流，画面无需重录。
- 剩余：公开仓库 push 与平台提交（均须郑欢明确同意）；24h 采样与录屏均已完成。

### P2 三出口运行检查（2026-12-23 21:10，`POOL_SIZE=3`）

- 3 个 worker 全部就绪，出口 IP（文档地址）分别为 `198.51.100.10` / `198.51.100.11` / `198.51.100.12`，setup 10.5 / 10.8 / 7.9 s；池进程 + 3 worker 合计 RSS ≈ 402 MB（不含 npm 外壳）。
- 顺序 12 次 `eth_blockNumber`：12/12 成功，p50 716 ms，p95 14.3 s，覆盖 3 个出口 IP，但分布为 **10 / 1 / 1**。
- 并发 24 次混合高敏 RPC：24/24 成功，p50 13.5 s，p99 28.4 s，但 **24/24 全落到最快的一个出口**（名义 3 出口、实际出口熵 ≈ 1）。
- 1/3 故障注入 `kill w0`：11/12 成功切换至 w1，恢复至 3 就绪耗时 100.9 s，最终 ready=3。
- **容量与命名结论**：3 出口满足 N+1 冗余与数十个低频高敏 Agent 的吞吐需求，推荐作为生产默认；但健康度加权会把流量集中到低延迟出口，导致出口多样性在负载下退化。P3/P4 需加**每出口请求占比上限 / 最小轮换配额**，把「最差出口占比 ≤ 50%」做成可量化指标，否则堆更多出口也不增加实际匿名性。
- 证据：`scripts/06_p2_three_exits.mjs`、`evidence/p2_three_exits_*.json`。

## 7. 变更记录

- 2026-12-23：初版。从「Nym 官方范本 GUI 化」→「单隧道出口轮换 + swizzle」→ 按用户要求重定位为「企业级多 Agent 隐私路由网关」，对齐产业需求与高并发/智能体闭环/AI+运营/架构融合算法四个方向。
- 2026-12-23 P1 完成：按实测把 `maxConcurrency` 默认值定为 1（4→2→1 三组对比）；新增 supervisor 进程守护应对 `ExitSilent`；修复策略授权直连池被误判为 bypass 的 phase 标记 bug；Routing Report 增加第 5 节调度与资源指标。
  - 文档补充（2026-12-23）：明确标注「默认 1 = 主动限速，非实现能力上限」，附三组并发实测与 `MAX_CONCURRENCY` 可调说明。
- 2026-12-23 P2 完成：架构从「单进程 supervisor + 单隧道」升级为「pool 路由 + N 个独立 pinned-IPR worker」；IPR 改为运行时从 nym-api 拓扑动态获取；新增健康度评分、轮询、故障注入与自愈；Routing Report 增加第 6 节。
- 2026-12-23 P2 三出口检查：默认运行配置改为 `POOL_SIZE=3`（N+1 冗余）；实测确认健康度加权导致负载下出口集中，将「每出口请求占比上限」列为 P3/P4 必做项。
- 2026-12-23 P3 完成：新增 `src/agent.mjs` 闭环与出口配额调度（默认 0.4），运营台增加 Agent 面板与故障注入控件，Routing Report 增加第 7 节；修正 `balance_changed` 误报。
- 2026-12-23 P4 小样本完成：新增 `X-Force-Route: mixnet` 基准入口（仅本机绑定），三基线 16×3 对比通过，确认混合调度的隐私-SLA 收益；多日采样待确认窗口后执行。
- 2026-12-23 P4 高频采样完成：80 次成功率 100%，p50 1003 / p95 3576 / p99 7005 ms，出口配额与内存稳定；24h 跨时段采样仍待执行。
- 2026-12-23 P5 前置完成：统一 verify/报告七节并脱敏出口 IP；新增 `npm test` 10/10 一键复验；`.gitignore` + LICENSE + 提交文案草稿就绪，未做任何对外发布。
- 2026-12-25 24h 采样启动受阻后恢复：拓扑端点切到官方 CDN fronting 并加 WASM API shim；修复报告 IP 脱敏、worker 重拨竞态、一键复验超时崩溃；采样脚本改为可续跑累计模式，21:34 在移动 WiFi 下拉起并开始落盘。
- 2026-12-26 24h 采样完成：22:39 修复 worker 心跳（60 s / 3 次失败）与池侧 6 次连续失败熔断，加 429 退避；22:30 起每 2 小时自动巡检与断线续跑；22:00 跑满 96 轮 / 1536 次 / 24.00 h，修复后成功率 96.2%，结论写入 `docs/p4_24h_summary.md`。
- 2026-12-27 视频 Pitch 完成：Dashboard 增加 `?demo=1` 自动演示与 IP 脱敏；整理英文字幕 SRT 与英文旁白；生成 180 s 英文配音并烧录字幕合成 `evidence/demo_pitch.mp4`。
