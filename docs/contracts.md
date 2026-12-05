# 契約研究與驗證界線

研究日期：2026-12-05。來源為 Greasy Fork 官方文件與 `greasyfork-org/greasyfork` 的 main。main 可持續變動；以下為本版解析與測試的依據，不代表永久穩定 API。

## 第一方來源

- [官方 API 說明](https://greasyfork.org/zh-TW/help/api)：JSON／JSONP 唯讀，更新沒有一般 REST API，prefill 只填入表單；不把 prefill 當作已發布。
- [Metadata keys](https://greasyfork.org/zh-TW/help/meta-keys)：userscript 身份／版號等由 code 內 metadata 決定。
- [官方 routes.rb](https://github.com/greasyfork-org/greasyfork/blob/main/config/routes.rb)：新建 `/script_versions/new`、既有 `/scripts/:script_id/versions/new`；delete 與 undelete 是 POST，sync_update 與 update_promoted 是 PATCH。
- [ScriptVersionsController](https://github.com/greasyfork-org/greasyfork/blob/main/app/controllers/script_versions_controller.rb)：新作者須知、限制與 CAPTCHA；attachments hidden 必須保留；additional_info 各語系；code 驗證與 warnings。
- [版本表單](https://github.com/greasyfork-org/greasyfork/blob/main/app/views/script_versions/_form.html.erb)：標準 form、CSRF、code textarea、逐項警告 checkbox、Markdown 說明／changelog。
- [ScriptsController](https://github.com/greasyfork-org/greasyfork/blob/main/app/controllers/scripts_controller.rb)：sync_update 漏送語系欄位可能停用同步；stop-syncing 清除程式碼與 additional info 同步；update-and-sync 的結果可失敗，不等同設定成功。delete_type、replaced_by_script_id 與 permanent_deletion_request_date 不同。
- [同步表單](https://github.com/greasyfork-org/greasyfork/blob/main/app/views/scripts/_sync.html.erb)：update-only／update-and-sync／stop-syncing，以及既有 webhook sync_type。
- [推薦表單](https://github.com/greasyfork-org/greasyfork/blob/main/app/views/scripts/_set_promoted.html.erb)：promoted_script_id 為腳本 URL，PATCH。
- [刪除頁](https://github.com/greasyfork-org/greasyfork/blob/main/app/views/scripts/delete.html.erb)：尚未刪除時選 delete_type；已刪除時提供 undelete 表單，鎖定除外；永久刪除另有表單。
- [UsersController](https://github.com/greasyfork-org/greasyfork/blob/main/app/controllers/users_controller.rb)：webhook_info **POST 每次都重新產生 secret**，GET 不變更；user_webhook_url 使用 api subdomain。
- [Webhook 頁](https://github.com/greasyfork-org/greasyfork/blob/main/app/views/users/webhook_info.html.erb)：GitHub 區段 Payload URL 與 readonly secret；Bitbucket URL 可能包含 secret，不可整頁回傳。
- [帳號頁](https://github.com/greasyfork-org/greasyfork/blob/main/app/views/users/show.html.erb)：已刪除清單位於 `#user-deleted-script-list`，不是靠猜測 deleted query；目前帳號可見私有清單。
- [GitHub REST webhooks](https://docs.github.com/en/rest/repos/webhooks)：建立／更新 hook、pings、deliveries；簽章 secret 不可透過回傳的遮蔽值核驗。

SDK、Playwright、jsdom 與 GitHub REST API 文件已透過 Context7 查詢；實際鎖定版本見 package-lock.json。MCP 使用 `@modelcontextprotocol/sdk` v1 的 `McpServer.registerTool` 與 `StdioServerTransport`，測試使用同版 `Client`／`StdioClientTransport`。

## 實作策略

- action 從表單解析，並核對帳號、腳本 ID、官方目標路徑及同源。名稱 slug 不自行生成。
- 只送 successful controls，保留重複 hidden、多語系與 attachments；不把所有 checkbox 當成勾選。
- jsdom 不執行 script、不載入資源。標準 DOM textarea.value 處理第一個換行；警告重新提交仍沿用原始預覽 code。
- 公開 JSON 可能導向 api.greasyfork.org；程式碼由 update.greasyfork.org 提供。只有明確允許的匿名來源可導向，Cookie 不跨 origin。
- 刪除狀態從正常刪除頁的表單能力辨識，無表單時不宣稱未刪除；可回傳 null／契約錯誤。
- 只接受作者流程，出現 moderator reason／locked／banned 欄位即停止，不做管理員封鎖。

## 0.1.3 對齊既有成功 HTTP 表單流程

| 成功基準 | 對齊方式／驗證界線 |
|---|---|
| users/edit 以 user[name] 與導覽交叉驗證 | 保留，並拒絕外站導覽；目前使用者 pane 已讀回 429936／vanisoul／canonical profile URL |
| 以實際 /users/ID-slug 讀列表 | mine 使用 verify 回傳 URL，首頁不加 query；q 明確為當頁篩選，不假稱全帳號搜尋 |
| GET versions/new → 原表單 POST form.action | 保留目前表單解析、同源與腳本 ID 驗證，不新增 JSON 寫入或猜測 slug |
| 保留 hidden、重複欄位、authenticity_token | 保留 successful controls 與 CSRF 檢查；未勾選 checkbox 不送出 |
| 逐項 namespace 變更確認 | 不預先略過；僅網站實際列出且使用者明確同意時提交 |
| 重送使用原始 code、說明單改不升 @version | 保留 DOM textarea 第一個換行語意與預覽 code，不重用警告頁污染內容 |
| admin sync_update／update_promoted | 保留實際表單 action 與 PATCH override，未更換為猜測的 sync 端點 |
| requests.Session、Accept text/html | MCP 同樣維持同源 Session；HTML 使用 text/html，JSON 使用 application/json；不複製 Mozilla User-Agent 冒充瀏覽器 |
| 真實 403／429／challenge | 立即停止、不重試；只回傳安全路徑／分類，不推論所有 403 都是限流 |

Session 儲存模組未更動；reload 不等於 logout。請保留目前私有設定內的 session.json，不從另一程序擷取憑證，也不再要求使用者登入。清單修正版的實站唯讀驗證由已持有 MCP connection 的 pane 執行；未讀回前不能宣稱 ANIHK 可發佈。

## 自動測試與未驗證範圍

假站 HTML 為依上述契約手寫的去識別化 fixtures，不是從登入頁面保存的快照，不含任何真實 Cookie、CSRF、secret 或既有 hook。假站可模擬語系 hidden、namespace 警告、textarea leading newline、保留同步、各刪除模式、部分成功與寫入逾時。

本機 E2E 為 MCP client → stdio server 子程序 → HTTP 假站，透過真正 tools 呼叫登入交接、預覽、寫入及讀回。測試允許的 HTTP 假站只綁 loopback，正式 CLI 不接受任意站台 URL。

未完成真實 Mac 的 SSH／瀏覽器操作驗收，也未使用真實帳號寫入。公開唯讀曾成功下載 394445 的程式碼；其他頁面遇 challenge 後停止，不重試。新建／redirect／restore／永久請求／secret 輪替的實站行為不可視為已驗證。須另外取得測試帳號與測試專用腳本授權，不得修改原本正式成果。
