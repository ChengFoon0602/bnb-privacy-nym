# 3 分钟演示录屏脚本（待录制）

> 目标：一段连贯录屏同时证明「与官方范本不同」+「产业可用」+「所有评分证据可复现」。
> 前置：`npm start` 已运行，`http://127.0.0.1:8787` 打开；画面录控制台 + 浏览器。

| 时间 | 画面操作 | 解说要点 |
|---|---|---|
| 0:00–0:25 | 打开 Dashboard，显示 3 个 worker 就绪、3 个不同出口 IP | 定位：面向多 Agent 运营后台的企业级隐私路由网关，不是单隧道演示；固定出口是官方 threat model 承认的 linking key |
| 0:25–0:55 | RPC probe：发 `eth_chainId`（直连）和 `eth_getBalance`（mixnet），展示响应头 `X-Route` / `X-Worker-Id` / `X-Exit-Ip` | 策略分流：公开方法走直连池，高敏流强制 mixnet 且 fail-closed；高敏永不降级 clearnet |
| 0:55–1:30 | 连续点 6 次 probe，观察出口 IP 与 `share30` 变化 | 出口配额 0.4 + 健康度 EWMA，避免负载下集中到最快出口；P2 实测 24/24 集中 → P3 分布 10/9/5 |
| 1:30–2:05 | 点「运行一轮闭环」，展示 watchdog / risk / approvalRequired / aiOpsPrompt；再点 `kill worker` 后立刻再跑一轮 | Agent 闭环 + 故障注入：2–3 s 自动重 spawn，期间服务不中断，无 clearnet 回落 |
| 2:05–2:35 | 点「下载 Routing Report」，滚动展示第 1–7 节 | 四项官方证据 + 调度指标 + 出口池/故障切换 + Agent 闭环；IP 已脱敏，可第三方复验 |
| 2:35–3:00 | 切到 `docs/pitch.md` 的评分对照表与三基线数字 | 混合调度保持 100% 高敏隐私、p99 从 31.97 s 降到 4.11 s；80/80 高频采样；诚实边界：mixnet 仅适合低频高敏动作 |

## 录制注意事项
- 不要在录屏中露出真实家用 IP（Dashboard 源 IP 区会显示真实 IP，录制前先脱敏或遮挡；`/api/report.md` 已脱敏）。
- 不展示任何 API key、钱包地址或私钥。
- 公开仓库前必须清掉 `evidence/*.json`（含真实 IP 与 IPv6）。
