# 更新紀錄

## [0.1.2] — 2026-12-05

### 修正

- 修正正常登入／帳號頁含 Cloudflare 背景 challenge-platform script 時，被誤判為 HTTP 200 機器人驗證頁的問題。改查實際 DOM 驗證畫面與官方 cf-mitigated 標頭；403／429 與真正 challenge 仍立即停止，不繞過驗證。
- 忽略 scripts、註解、隱藏內容、程式碼與腳本說明中的驗證字詞引用，補上正常背景 script 與真正驗證頁的回歸測試。
- CLI、MCP handshake、登入指令與 HTTP User-Agent 統一由 package.json 讀取版本，移除固定 0.1.0 的 User-Agent。

### 驗證界線

- 無 Cookie 的公開登入頁實測 HTTP 200、正常密碼表單、challenge=false。這不代表完成真實帳號登入或寫入驗收；仍需更新 MCP 與 Mac 小幫手後由使用者重新登入。

## [0.1.1] — 2026-12-05

### 修正

- 修正 Mac 使用 SSH 隨機本機埠轉送時，HTTP Host 不等於票證埠而遭接收端拒絕的登入問題；GET 配對與 POST callback 都使用票證的精確 Host，不放寬 Host／nonce／Origin 安全檢查。
- 接收端拒絕、票證綁定不符與無效回應提供安全診斷，不輸出 nonce、Cookie 或原始回應。
- 補上隔離 OpenSSH sshd／client 真實不同埠轉送的 CLI 與 callback 回歸測試；CI 不允許略過這些測試。

### 升級

- MCP 設定與 Mac 小幫手同步升至 0.1.1；Pi 更新設定後執行 /reload，再重新取得票證。未重啟的舊版 MCP 仍可由新版小幫手交接有效票證，但建議同步更新。

## [0.1.0] — 2026-12-05

### 新增

- 27 個 Greasy Fork MCP tools，涵蓋登入、腳本讀取、發佈、說明、同步、推薦、刪除與復原，以及 GitHub webhook 管理。
- Mac 本機瀏覽器與不回顯 Cookie 輸入，透過短期票證及 SSH 交接至無桌面的遠端 MCP。
- 寫入預覽、一次性明確確認、網站警告逐項確認及讀回驗證；逾時不盲目重送。
- 本機假站、MCP stdio client、乾淨 tarball 安裝與安全邊界測試。
- GitHub main／PR CI，以及 Tag 觸發的 npm OIDC 發布；驗證來源 commit 與 artifact SHA-512。

### 驗證界線

- 尚未完成真實 Mac／SSH 登入與測試專用腳本寫入驗收；以 T346 追蹤，不修改既有正式腳本或 hook。
