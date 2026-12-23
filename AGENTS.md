# BNB Privacy Hackathon — Nym 赛道工作区规范

## 项目定位
BNB Privacy Hackathon（2026-12-15 ~ 2027-01-15 23:59 UTC）Nym 赛道：BNB Chain 钱包/dApp/Agent 流量走 Nym mixnet，交付可复验证据链。

## 目录约定
- `src/`：源码；`scripts/`：测试与证据生成脚本；`docs/`：Routing Report、设计说明、提交素材；`evidence/`：实测输出（JSON/日志/Markdown）。
- 脚本命名 `<阶段>_<用途>.mjs`，例如 `01_source_ip.mjs`。
- 密钥、私钥、API token 不进代码、不进 commit、不进日志；公开报告前把真实 IP 替换为文档地址（如 `203.0.113.7`），并去掉钱包地址。

## 硬性约束
- Node.js ≥ 22.17.0（bypass check 依赖 `net.client.socket` 发布全部 socket；低于此版本会假 PASS）。
- 禁用 `DebugConfig` 调低 mixnet 延迟（削弱匿名性）。
- 不做赛道排除项：grid trading、MEV 敏感 swap、bulk uploads、B402 merchant-to-facilitator、链上地址隐私。
- 提交四件套：代码仓库、App 网站、X 帖、视频 pitch；另加 Nym Routing Report 四项（出站流清单、echo 源 IP 对比、bypass check、≥3 条真实流延迟对比）。
- 任何对外发布（push、提交 HackQuest、发 X 帖）须经郑欢明确同意。

## 验证标准
- 源 IP 对比：mixnet 路径与 clearnet 路径 echo 返回的 IP 不同，且 mixnet IP 与出口网关 IP 一致。
- Bypass check：setup 阶段后无新增 TCP 连接到非隧道主机，输出 PASS。
- 延迟：≥3 条真实 BSC 流，各自给出 mixnet / clearnet 中位数与 tunnel 建立耗时。
