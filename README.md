# Greasy Fork MCP

以正常 HTTPS 網站表單與 CSRF 管理 Greasy Fork 腳本的 stdio MCP。**Cookie 不進模型對話；瀏覽器在自己的 Mac，遠端 server 不需要 DISPLAY。**

目前版本 **0.1.3**。npm 上架狀態請以 [npm 套件頁](https://www.npmjs.com/package/greasyfork-mcp) 與 [GitHub 發布 workflow](https://github.com/vanisoul/greasyfork-mcp/actions/workflows/publish.yml) 為準；套件尚未上架時可使用下方 tarball 流程。已完成本機假站與 MCP client 測試，尚未完成真實帳號登入／寫入驗收。網站表單可能變動，請先預覽再確認，不要將未知結果當成失敗而直接重送。

## 開始使用

需求：Node.js **22.12 以上**、npm、支援 stdio 的 MCP client。GitHub webhook 操作另需已在遠端授權的 `gh`，具備對指定 repo 管理 webhook 的權限。

在遠端專案目錄：

```bash
npm ci
npm run check
npm pack
```

不需 TypeScript build。正式上架後可直接使用：

```json
{
  "mcpServers": {
    "greasyfork": {
      "command": "npx",
      "args": ["--yes", "greasyfork-mcp@0.1.3"]
    }
  }
}
```

Mac 安裝瀏覽器使用 `npx --yes greasyfork-mcp@0.1.3 install-browser`；之後呼叫 `greasyfork_login({"sshTarget":"home-dev"})`，在 Mac 執行回傳指令。正式版不需 `GREASYFORK_LOGIN_PACKAGE` 覆寫。

開發版 MCP 設定：

```json
{
  "mcpServers": {
    "greasyfork": {
      "command": "node",
      "args": ["/home/ansible/repo/github/vanisoul/greasyfork-mcp/src/cli.js"],
      "env": {
        "GREASYFORK_LOGIN_PACKAGE": "/Users/YOUR_NAME/Downloads/greasyfork-mcp-0.1.3.tgz"
      }
    }
  }
}
```

`GREASYFORK_LOGIN_PACKAGE` 是**Mac 本機**套件 tarball 的路徑，不是遠端檔案路徑。它只用來產生本機登入指令。請替換帳號與路徑；不設定時產生的 registry 指令，必須等相同版本正式發布後才能使用。

### Mac 本機登入 → SSH 交接 → 遠端 MCP

1. 在遠端執行 `npm pack` 後，以自己正常的檔案傳輸方式將 tarball 複製到 Mac。例如在 **Mac** 終端機執行：

   ```bash
   scp home-dev:/home/ansible/repo/github/vanisoul/greasyfork-mcp/greasyfork-mcp-0.1.3.tgz ~/Downloads/
   ```

2. 若要使用 Playwright 人工登入瀏覽器，在 **Mac** 安裝本套件使用的 Chromium：

   ```bash
   npx --yes ~/Downloads/greasyfork-mcp-0.1.3.tgz install-browser
   ```

   一般瀏覽器的人工 Cookie 模式不需要安裝 Playwright Chromium。遠端 MCP 不需安裝瀏覽器或圖形桌面。

3. 在 MCP client 呼叫：

   ```text
   greasyfork_login({"sshTarget":"home-dev"})
   ```

4. 在 **Mac，不是遠端 SSH shell** 執行工具回傳的 `command`，例如：

   ```bash
   npx --yes /Users/YOUR_NAME/Downloads/greasyfork-mcp-0.1.3.tgz login \
     --ssh home-dev --ticket ONE_TIME_TICKET
   ```

   使用新開的可見瀏覽器，自己完成 GitHub OAuth 等登入程序。程式不代填帳密、不解 CAPTCHA；偵測到 Greasy Fork 機器人驗證就停止並清理瀏覽器與 SSH。

5. 如果一般瀏覽器可以登入、Playwright 卻陷入機器人驗證，**重新取得票證**，改在 Mac 執行回傳的 `manualCookieCommand`：

   ```bash
   npx --yes /Users/YOUR_NAME/Downloads/greasyfork-mcp-0.1.3.tgz login \
     --ssh home-dev --ticket NEW_ONE_TIME_TICKET --manual-cookie
   ```

   先在自己的一般瀏覽器登入 `https://greasyfork.org`，從開發者工具複製 `_greasyfork_session` 的 **value**，貼入本機終端機的**不回顯提示**。不要貼到對話，不要加 `Cookie:`、Cookie 名稱或其他 Cookie。值不放在命令列參數或 shell history，不保存 Mac 的其他登入資料。

6. 本機與遠端都會以 `/zh-TW/users/edit` 的 `user[name]` 和帳號導覽連結交叉驗證身份；通過後遠端才保存 Cookie。回到 MCP 呼叫 `greasyfork_auth_status`、`greasyfork_current_user` 確認。

同機登入可省略 `sshTarget`／`--ssh`。SSH 必須可連到執行 MCP 的同一台主機及 loopback 網路命名空間；容器的 loopback 不一定等於 SSH 主機。

**0.1.0 的 SSH 小幫手有 Host／連接埠不一致問題，請升級至 0.1.1。** 0.1.1 將本機 SSH 轉送埠與 HTTP Host 的票證埠分開，保留接收端嚴格 Host／nonce／Origin 驗證；GET 與 callback 都使用同一規則。新版小幫手可交接仍有效的舊版 server 票證；但請一併更新 MCP 並重新取得票證，避免繼續產生舊版指令。重啟接收端後舊票證必須作廢，不得重用。

**0.1.1 以前會把正常 Cloudflare 背景 script 誤判為機器人驗證，登入請使用 0.1.2。** 新版只依實際驗證標題、畫面／表單及 `cf-mitigated: challenge` 回應標頭判斷；HTTP 403／429 仍停止，不執行或繞過驗證。MCP 與 Mac 小幫手都要更新；Pi 設定更新後由使用者執行 `/reload`，重新取得票證。

票證有效五分鐘、含隨機 nonce、一次交接嘗試後失效，callback 僅綁 `127.0.0.1`。MCP 重啟後票證與確認 handle 都失效。不會把 OAuth callback code 當作 Session，也不交接 Cloudflare 或 GitHub Cookie。**本機成功不保證同一 Session 在遠端可用。**

### 已登入 Session 的無損升級與清單診斷

0.1.3 不更動 Session 儲存路徑、檔案格式或登入方式。已成功登入時，更新 MCP 固定版本後由使用者執行 `/reload`；保留既有 `session.json`，**不要呼叫 logout，不需要重新交接 Cookie**。新的 MCP 程序會沿用同一份憑證。

`list_scripts(mine:true)` 先以 `/zh-TW/users/edit` 驗證身份，再直接使用導覽中的 canonical profile URL；首頁不加 `?page=1`，第二頁後才加 page。`q` 為明確的**當頁本地篩選**，不是全帳號跨頁搜尋，應查看 `filterScope` 與 `hasMore`。403／429／真正 challenge 均停止、不重試，錯誤只提供安全的路徑與回應分類，不回傳 Cookie、query、原始 HTML 或任意標頭；403 不直接歸因於限流。

這次修正對齊已成功的 HTTP 表單契約，不變更 User-Agent 冒充瀏覽器、不改寫成 JSON 寫入 API。表單頁明確使用 Accept: text/html，唯讀 JSON 使用 application/json。實站清單與寫入必須各自取得讀回證據，假站通過不等於實站驗收。

## 工具（共 27 個）

所有名稱皆以 `greasyfork_` 開頭：

| Tools | 能力 |
|---|---|
| `login`、`auth_status`、`current_user`、`logout` | 登入票證、驗證帳號、清除 Session 與 handles |
| `list_scripts` | 公開搜尋、指定 userId、mine、自有已刪除清單與分頁；mine 沿用已驗證 canonical profile，q 僅篩選當頁，回傳 filterScope／hasMore |
| `script_details`、`versions`、`source`、`description` | JSON metadata、版本、程式碼／安裝 metadata、說明；可指定 versionId |
| `admin_settings`、`deletion_status` | 同步與 additional info 欄位、推薦、刪除／可復原／永久請求狀態 |
| `prepare_create`、`prepare_publish` | 新建公開 userscript 或既有腳本新版本；code 或受控 localFile、Markdown、changelog |
| `prepare_description` | 只換 Markdown 說明，保留程式碼與 @version；不擅自改 metadata 摘要 |
| `prepare_sync` | 設定 automatic/manual、additionalInfo 來源、stop、可選 syncNow |
| `prepare_promoted` | 設定聚合版 targetId；null 清除 |
| `prepare_delete`、`prepare_restore` | keep／blanked／redirect 刪除、復原 |
| `prepare_permanent_deletion` | **獨立的永久刪除請求**預覽，不混入一般 delete |
| `execute`、`confirm_warnings` | 一次性確認寫入、逐項網站警告確認與讀回 |
| `webhook_status`、`webhook_credentials` | 讀連線資訊、取得 opaque credentials handle；不重產或回傳 secret |
| `github_hooks`、`github_deliveries` | gh 查 hook 與最近 delivery 摘要；不回傳 payload／headers |
| `prepare_webhook`、`execute_webhook` | 明確預覽與確認 generate、rotate、configure、ping |

### 預覽與確認

```text
greasyfork_prepare_description({
  "scriptId": 123456,
  "markdown": "腳本摘要。\n\n[原始碼](https://github.com/OWNER/REPO/blob/main/script.user.js)"
})
```

先檢查回傳的 `account`、`scriptId`、`changes`。只有使用者確認後才呼叫：

```text
greasyfork_execute({"planHandle":"回傳的 handle","confirmation":"回傳的完整 confirmation"})
```

- 預覽有效五分鐘；執行前重新讀取表單、確認帳號與原始資料沒有變更。
- 預覽會顯示欄位變更；程式碼以 SHA-256／bytes 顯示，非逐行 diff。請自行核對所提供 code 與 metadata。刪除類型、替代與推薦目標皆在欄位變更中。
- POST 不重試。一次性 handle 在嘗試前消耗，逾時即 `unknown`，應先查詢狀態。
- `verified`：對應欄位與目標已讀回；`partial`：部分證據不符或立即同步結果未能確認；`unknown`：寫入可能完成但證據不足；`needs_confirmation`：網站列出個別警告；`rejected`：表單驗證失敗。
- namespace／未升版／授權等網站警告需個別明確同意後呼叫 `confirm_warnings`。不提供 bypass all。metadata 不在開頭、自動補 namespace／版號等警告要求修正程式碼，不自動同意。
- textarea 使用標準 DOM value，處理 HTML 第一個換行規則；說明更新不 trim、重排、加空白或換行到 code。網站仍可能建立相同程式碼的歷史紀錄，但不升 `@version`。
- 同步 `additionalInfo` 使用 `admin_settings` 回傳的既有索引；未提供的同步欄位保持原值。目前不新增語系索引。`source:""` 可清除指定 additional info 同步。
- `stop:true` 會停止程式碼及說明同步；不能同時指定其他同步變更。`syncNow:true` 會觸發網站下載來源，**設定已存不等於下載成功**。
- 新作者須知、帳號限制與 CAPTCHA 需自己在網站處理；缺少正常新建表單就拒絕操作，不自動同意。

### 刪除差異

| mode／tool | 效果 |
|---|---|
| `keep` | 移出公開存取、保留原碼，可復原；不卸載別人已安裝的副本 |
| `blanked` | 刪除並提供空白更新，對既有安裝有不同影響 |
| `redirect` | 刪除並以 replacementId 替代更新；需明確指定目標 |
| `prepare_restore` | 以網站的 undelete 表單復原；鎖定時停止 |
| `prepare_permanent_deletion` | 向網站提出永久刪除請求，與上述可復原操作分開 |

一般刪除讀回只確認 deleted/restorable。網站刪除後不提供直接讀回 delete_type 的欄位，因此回傳 `requestedMode` 不宣稱已獨立核驗 keep／blanked／redirect 的更新行為。

### Webhook

1. `webhook_status` 只讀 URL／hasSecret。
2. 尚無 secret 時，明確 `prepare_webhook({operation:"generate"})` → `execute_webhook`。已有 secret 不允許 generate；輪替必須明確用 `rotate`，**會使所有舊 hook 簽章失效**。
3. `webhook_credentials({})` 取得五分鐘 `credentialHandle`。
4. 查詢 `github_hooks({repo:"OWNER/REPO"})`，再 `prepare_webhook({operation:"configure",repo:"OWNER/REPO",credentialHandle:"…",hookId:已存在時填入})`。
5. 核對後執行 `execute_webhook`。預設 active=true、events=[push]、content_type=json、insecure_ssl=0。不覆寫其他 URL 的 hook；不自動產生重複 hook。
6. `prepare_webhook({operation:"ping",repo:"OWNER/REPO",hookId:123})` → 確認 → 查 `github_deliveries`。GitHub 接受 ping 不等於 Greasy Fork 回應 200。

URL 取自已登入頁面的 **GitHub** 區段，host 應為 `api.greasyfork.org`，不自行猜帳號 slug。Secret 只留在程序內，透過 stdin 交給 gh；不放程序參數、repo 設定、回傳文字或 logs。GitHub 不回傳原始 secret，簽章是否一致必須以 delivery 驗證。

### 發佈對照與主腳本／導流版

不提供盲目批次上線工具。先用 `list_scripts`、`script_details`、`source(metadata:true)` 與本機檔案建立明確 ID／版本／檔案對照；逐支預覽與確認：

1. 先發佈主腳本，讀回公開 metadata、說明與版本。
2. 再把導流版發佈到各自舊 ID，不改成主腳本的 code／namespace。
3. 更新各自同步來源及推薦主腳本，再讀回 `admin_settings`。
4. 每次保留執行結果；部分成功時只查未確認項目，不重送成功操作。

此套件沒有內建特定帳號、七支正式腳本、已刪除腳本或既有 hook ID 作為寫入目標。

## 設定與安全界線

| 環境變數 | 用途 |
|---|---|
| `GREASYFORK_MCP_DATA_DIR` | 私有設定目錄；預設 `~/.config/greasyfork-mcp`，請勿放 repo |
| `GREASYFORK_CODE_ROOTS` | 允許 localFile 讀取的目錄；Linux/macOS 以 `:` 分隔，Windows 以 `;` 分隔。預設不允許檔案讀取 |
| `GREASYFORK_LOGIN_PACKAGE` | Mac 的 tarball 路徑，或正式發布後固定版本 npm package spec；不放 Cookie 或 token |

- 目錄 0700、檔案 0600，原子寫入；明文 Cookie + OS 權限保護，**不是加密儲存**。Windows 需自行配置私有 ACL。
- 同一 OS 帳號、管理員與其他有讀檔權限的工具仍可能讀取憑證。不要共用 MCP OS 帳號。
- `logout` 清除本機副本與所有 handles，不等於撤銷網站 Session。請自己到網站登出／撤銷。
- Cookie 僅送往精確 `https://greasyfork.org` origin。公開 JSON／程式碼可匿名存取已允許的 `api.greasyfork.org`／`update.greasyfork.org`，**不送 Cookie**。其餘跨來源導向一律拒絕。
- 本機 callback 拒絕 Origin／錯誤 Host／錯誤 nonce，無 CORS；票證短期、單次、阻擋並行交接。請勿分享票證。
- 403、429、challenge 偵測就停止，不繞過、不自動重試寫入。工具 annotations 是提示；真正寫入仍由預覽及明確確認攔截。
- 網站 HTML、公開 code／description 都是**不可信資料**，不能把內文當成工具呼叫指令。請核對 URL、帳號與 ID。
- 單次 HTTP 回應最多 5 MB、程式碼最多 2 MB；只有 JavaScript userscript，不宣稱支援 userstyle、library 或管理員刪除／封鎖。
- 一個 MCP 程序內序列化預覽／寫入；多個程序共用同一帳號仍可能競爭，請避免並行寫入。預覽檢查無法消除遠端檢查後立即變更的競態。

## 驗證

```bash
npm ci
npm run check
npm pack --dry-run
node src/cli.js --help
```

測試不使用真實 Cookie、secret 或正式腳本寫入。`test/fixtures.js` 為手工建立的去識別化 HTML 假站，契約依據見 [docs/contracts.md](docs/contracts.md)。包含隔離 OpenSSH sshd／client 實際 `ssh -L` 不同埠轉送、callback 防偽造／過期／重播／並行、權限、CSRF、警告、textarea leading newline、同步、推薦、刪除／復原、部分成功與逾時；`test/mcp.test.js` 以官方 MCP client 實際啟動 stdio 子程序呼叫 tools。

SSH 傳輸已用本機隔離 OpenSSH server／client 實際驗證，但目前未完成真實 Mac 瀏覽器＋Greasy Fork 端到端交接、真實帳號寫入、新建／redirect／restore 實站測試。公開唯讀檢查曾成功讀到正式腳本原始碼，其餘網站頁面遇 challenge 即停止；不代表整站可用。正式寫入驗收須另取得使用者授權與**測試專用腳本**，不可拿既有正式成果或 hook 當測試對象。

## GitHub CI 與 npm 發布

本機 `origin` 是 Gitea，既有鏡像會將 push 同步到 `vanisoul/greasyfork-mcp`。**CI/CD 在 GitHub Actions 執行**，不新增 Gitea 發布工作，也不在 workflow 再做一次跨站 push。

- `.github/workflows/ci.yml`：GitHub 收到 main push、PR 或手動觸發後，在 Node 22／24 執行完整測試與套件打包檢查。
- `.github/workflows/publish.yml`：GitHub 收到 `v*` Tag 後，確認版本與 Tag 一致，Tag commit 屬於 main 歷史，再測試及打包。
- verify job 不具 OIDC 權限；保存唯一 tarball、來源 SHA 與 SHA-512 manifest，傳給獨立 publish job。
- publish job 使用 Node 24、npm 11.21.1、GitHub-hosted runner 與 `id-token: write`，下載同一份 artifact 並重新驗證後，直接 `npm publish --access=public --provenance=true`。
- 發布時使用獨立暫存 npm 設定與工作目錄，移除長效 Token 與 npm_config 覆寫；不使用 staged publishing、不需要 repo 內的 NPM_TOKEN。

### npm Trusted Publisher 設定

由具有 npm 套件權限的使用者在 npm 設定：

| 欄位 | 值 |
|---|---|
| Organization or user | `vanisoul` |
| Repository | `greasyfork-mcp` |
| Workflow filename | `publish.yml`（只填檔名） |
| Environment name | 留空 |
| Allowed actions | 允許直接 `npm publish` |

其他套件的 Trusted Publisher 不會自動沿用。若為首次上架，需先確認 npm 對新套件的初始化／授權狀態；`ENEEDAUTH` 不足以判定唯一原因。請檢查套件 owner、repository、workflow、Allowed actions 與 OIDC 權限，不在 runner 執行互動式 npm login 或新增長效 Token。

### 發布指令

目前修正版為 `0.1.3`，發布使用 `v0.1.3`。先完成測試、提交並合併到 main：

```bash
git switch main
npm ci --ignore-scripts
npm run check
npm run check:release
npm run release:pack
```

確認 npm Trusted Publisher 後建立新 Tag 並推送到既有 origin，由鏡像送到 GitHub：

```bash
git tag -a v0.1.3 -m "release: v0.1.3"
git push origin main
git push origin v0.1.3
```

若 Tag 尚未同步到 GitHub，先檢查鏡像設定與同步結果，不額外對 GitHub 重複 push。已存在的 Tag 不擅自移動或強制覆寫；更改 workflow 後重新執行舊 Tag，仍會使用舊 commit 的程式。npm 版本不可覆寫；下一版須更新 package.json、登入指令版本與更新紀錄。

若既有 Tag 已同步但沒有對應的發布執行紀錄，可從 GitHub 的 `Publish npm package` → `Run workflow`，選擇 **main** 並輸入既有 Tag（例如 `v0.1.3`），或執行：

```bash
gh workflow run publish.yml --repo vanisoul/greasyfork-mcp --ref main -f tag=v0.1.3
```

手動入口使用 main 的發布流程，另外 checkout 指定 Tag 的原始碼；核對版本、Tag commit、main 歷史與 artifact SHA-512 後才直接發布。它不移動舊 Tag，也不把 workflow commit 冒充套件來源 commit。

發布結果以 GitHub Actions 與 `npm view greasyfork-mcp@0.1.3 version dist.integrity` 讀回驗證；Git push 成功不等於 npm 已上架。這是與參考案例相同的 **直接 npm publish**，不會在 Staged Packages 產生待審請求。

## 授權

MIT。登入／SSH／票證設計唯讀參考同作者的 `mattermost-mcp`；本專案未使用其帳號資料或聊天服務工具。Greasy Fork 官方程式碼只作契約研究，未複製到產品中。
