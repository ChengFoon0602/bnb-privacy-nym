# 创建 GitHub Classic PAT（用于建私有仓库）

1. 打开 https://github.com/settings/tokens （登录后直达）：右上角头像 → **Settings** → 左侧最底 **Developer settings** → **Personal access tokens** → **Tokens (classic)**。
2. 点 **Generate new token** → **Generate new token (classic)**。
3. **Note**：填 `bnb-privacy-nym setup`；**Expiration**：选 `7 days` 即可。
4. **Select scopes**：勾 **repo**（第一项，完整勾上「repo:status / repo_deployment / public_repo / repo:invite / security_events」那一组）。其他不用勾。
5. 拉到底点 **Generate token**。
6. 页面只显示一次，点复制按钮立刻拿到 `ghp_...` 开头的串。

把 token 直接发我即可；我只在本次 API 调用里用它创建私有仓库并 push，不写进任何文件、git 配置或日志，用完即弃。

> token 只用于本次 `POST /user/repos` 建仓；push 仍走已验证可用的 SSH/凭据管理器，不把 token 写进 `.git/config` 或文件。7 天后自动过期，也可随时在 Settings → Tokens (classic) 点 Delete 撤销。
