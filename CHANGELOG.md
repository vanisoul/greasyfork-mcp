# 更新紀錄

## [0.1.0] — 2026-12-05

### 新增

- 27 個 Greasy Fork MCP tools，涵蓋登入、腳本讀取、發佈、說明、同步、推薦、刪除與復原，以及 GitHub webhook 管理。
- Mac 本機瀏覽器與不回顯 Cookie 輸入，透過短期票證及 SSH 交接至無桌面的遠端 MCP。
- 寫入預覽、一次性明確確認、網站警告逐項確認及讀回驗證；逾時不盲目重送。
- 本機假站、MCP stdio client、乾淨 tarball 安裝與安全邊界測試。
- GitHub main／PR CI，以及 Tag 觸發的 npm OIDC 發布；驗證來源 commit 與 artifact SHA-512。

### 驗證界線

- 尚未完成真實 Mac／SSH 登入與測試專用腳本寫入驗收；以 T346 追蹤，不修改既有正式腳本或 hook。
