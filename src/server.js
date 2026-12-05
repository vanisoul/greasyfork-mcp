import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { delimiter } from 'node:path';
import { SessionStore } from './session.js';
import { WebClient } from './http.js';
import { PairingService, encodeTicket } from './pairing.js';
import { ScriptService } from './scripts.js';
import { WebhookService } from './webhook.js';
import { fail, safeError } from './errors.js';
import { PACKAGE_NAME, VERSION } from './package-info.js';

export function createApp({store=new SessionStore(),web,roots,github,loginCommand=`npx --yes '${(process.env.GREASYFORK_LOGIN_PACKAGE || `${PACKAGE_NAME}@${VERSION}`).replaceAll("'", "'\\''")}' login`}={}) {
  web??=new WebClient(store);roots??=(process.env.GREASYFORK_CODE_ROOTS??'').split(delimiter).filter(Boolean);
  const pairing=new PairingService(web,store);const scripts=new ScriptService(web,roots);const hooks=new WebhookService(web,github);
  const server=new McpServer({name:PACKAGE_NAME,version:VERSION});
  let writeActive=false;
  function tool(name,description,inputSchema,handler,{readOnly=true,destructive=false,idempotent=readOnly,openWorld=true,serialize=!readOnly}={}) {
    server.registerTool('greasyfork_'+name,{description,inputSchema,annotations:{readOnlyHint:readOnly,destructiveHint:destructive,idempotentHint:idempotent,openWorldHint:openWorld}},async input=>{
      let acquired=false;
      try {
        if(serialize){if(writeActive)fail('busy','另一個寫入或預覽正在處理，請稍後讀回。');writeActive=true;acquired=true;}
        const data=await handler(input);
        const result=Array.isArray(data)||data===null||typeof data!=='object'?{data}:data;
        return {content:[{type:'text',text:JSON.stringify(result)}],structuredContent:result};
      } catch(error) { const result=safeError(error);return {isError:true,content:[{type:'text',text:JSON.stringify(result)}],structuredContent:result}; }
      finally{if(acquired)writeActive=false;}
    });
  }
  const id=z.number().int().positive().safe();const page=z.number().int().min(1).max(10000).default(1);
  const scriptId={scriptId:id};const version={versionId:id.optional()};const text=z.string().max(2_000_000);
  const code={code:text.optional(),localFile:z.string().min(1).max(4096).optional()};
  const repo=z.string().regex(/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/).refine(s=>!s.split('/').some(p=>p==='.'||p==='..'));
  tool('login','建立五分鐘、單次使用登入票證；請在自己的 Mac 終端機執行回傳指令，Cookie 不得貼進對話。',{sshTarget:z.string().regex(/^[A-Za-z0-9_][A-Za-z0-9_.@-]{0,254}$/).optional()},async ({sshTarget})=>{
    const t=await pairing.start();const command=`${loginCommand}${sshTarget?' --ssh '+sshTarget:''} --ticket ${encodeTicket(t)}`;
    return {command,manualCookieCommand:command+' --manual-cookie',expiresAt:t.expiresAt,note:'瀏覽器在本機執行，遠端無需 DISPLAY；票證仍應保密。一般瀏覽器登入後可選不回顯 Cookie 輸入，不搬移 Cloudflare Cookie。'};
  },{readOnly:false,idempotent:false,openWorld:false});
  tool('auth_status','驗證登入帳號，不回傳 Cookie。',{},async()=>{
    try {return {authenticated:true,user:await web.verify(),pairing:pairing.status};}
    catch(e){if(e.code==='not_authenticated')return {authenticated:false,pairing:pairing.status};throw e;}
  });
  tool('current_user','取得經網站帳號表單與導覽交叉驗證的目前帳號。',{},()=>web.verify());
  tool('logout','取消登入交接、清除本機 Session 與所有確認 handle；不代表遠端撤銷。',{},async()=>{await pairing.stop();await store.clear();scripts.clear();hooks.clear();return {cleared:true,note:'只刪除此 MCP 的憑證副本；撤銷 Session 請在網站操作。'};},{readOnly:false,destructive:true,idempotent:true,openWorld:false});
  tool('list_scripts','查公開或目前帳號腳本列表；mine=true 沿用經驗證的 canonical profile URL，q 僅篩選當頁並回傳 filterScope／hasMore，不自動追頁；可讀 deleted 清單。',{userId:id.optional(),mine:z.boolean().default(false),deleted:z.boolean().default(false),page,q:z.string().max(500).optional()},i=>scripts.list(i));
  tool('script_details','讀取腳本公開 JSON 詳細資料與版本 metadata。',{...scriptId,...version},i=>scripts.details(i.scriptId,i.versionId));
  tool('versions','讀取包含相同程式碼紀錄的版本列表。',{...scriptId,page},i=>scripts.versions(i.scriptId,i.page));
  tool('source','讀取原始碼或安裝 metadata，回傳 SHA-256，不改動空白。',{...scriptId,...version,metadata:z.boolean().default(false)},i=>scripts.source(i.scriptId,i.versionId,i.metadata));
  tool('description','讀取公開說明 HTML 與文字。',{...scriptId,...version},i=>scripts.description(i.scriptId,i.versionId));
  tool('admin_settings','讀取同步來源、additional info 同步、推薦設定；不重產 secret。',scriptId,i=>scripts.admin(i.scriptId));
  tool('deletion_status','從刪除頁辨識可復原及永久刪除請求狀態。',scriptId,i=>scripts.deletion(i.scriptId));
  const preview={readOnly:true,idempotent:false,serialize:true};
  tool('prepare_create','預覽新建公開 userscript。使用官方新建表單；需網站完成新作者須知與機器人驗證，不會自動同意。',{...code,markdown:text},i=>scripts.prepare('create',i),preview);
  tool('prepare_publish','預覽既有腳本新版本、Markdown 說明與更新紀錄；原始碼只接受 code 或允許目錄內 localFile。',{...scriptId,...code,markdown:text.optional(),changelog:z.string().max(100_000).optional()},i=>scripts.prepare('publish',i),preview);
  tool('prepare_description','只預覽更新預設語系的 Markdown 說明；摘要與原始碼連結可直接組成 markdown。保留 code 與 @version，不自動補空白。',{...scriptId,markdown:text},i=>scripts.prepare('description',i),preview);
  tool('prepare_sync','預覽設定／停用同步，保留未指定的 additional info 欄位；syncNow 需明確同意。',{...scriptId,source:z.url().startsWith('https://').max(4096).optional(),syncType:z.enum(['automatic','manual']).optional(),stop:z.boolean().default(false),syncNow:z.boolean().default(false),additionalInfo:z.array(z.object({index:z.number().int().min(0).max(100),source:z.union([z.literal(''),z.url().startsWith('https://').max(4096)]),markup:z.enum(['markdown','html']).optional()})).max(100).optional()},i=>scripts.prepare('sync',i),preview);
  tool('prepare_promoted','預覽網站推薦腳本導向；targetId=null 表示清除。',{...scriptId,targetId:id.nullable()},i=>scripts.prepare('promoted',i),preview);
  tool('prepare_delete','預覽可復原刪除：keep 保留原碼、blanked 發出空白更新、redirect 替代更新；不是永久刪除。',{...scriptId,mode:z.enum(['keep','blanked','redirect']),replacementId:id.optional()},i=>scripts.prepare('delete',i),preview);
  tool('prepare_restore','預覽從刪除頁復原；若網站鎖定、不提供表單則停止。',scriptId,i=>scripts.prepare('restore',i),preview);
  tool('prepare_permanent_deletion','獨立預覽永久刪除請求，會影響所有歷史與復原能力；不得當作一般 delete 使用。',scriptId,i=>scripts.prepare('permanent',i),preview);
  tool('execute','以一次性 planHandle 與完整 confirmation 執行已預覽的寫入；不重試 POST，讀回 verified/partial/unknown。',{planHandle:z.string().max(100),confirmation:z.string().max(200)},i=>scripts.execute(i),{readOnly:false,destructive:true,idempotent:false});
  tool('confirm_warnings','逐項同意前一次提交的特定網站警告；namespace 變更不可預先略過。',{warningHandle:z.string().max(100),confirmation:z.string().max(200),fields:z.array(z.string().max(200)).max(20)},i=>scripts.confirmWarnings(i),{readOnly:false,destructive:true,idempotent:false});
  tool('webhook_status','讀取帳號 webhook URL 與 hasSecret，不回傳或重設 secret。',{},()=>hooks.status());
  tool('webhook_credentials','取得五分鐘 opaque handle，供內部 GitHub 設定使用；不將 secret 回傳模型。',{},()=>hooks.credentials(),preview);
  tool('github_hooks','使用既有 gh 授權，查詢 repo 前 100 個 hook；不回傳 secret。',{repo},({repo})=>hooks.list(repo));
  tool('github_deliveries','查 GitHub hook 最近 30 筆 delivery 狀態；不回傳 headers/body/signature。',{repo,hookId:id},i=>hooks.deliveries(i.repo,i.hookId));
  tool('prepare_webhook','預覽 generate／rotate secret、configure GitHub hook 或 ping；rotate 會使舊簽章失效。',{operation:z.enum(['generate','rotate','configure','ping']),repo:repo.optional(),hookId:id.optional(),credentialHandle:z.string().max(100).optional()},i=>hooks.prepare(i),preview);
  tool('execute_webhook','明確確認後執行已預覽 webhook 操作，不重送未知寫入。',{planHandle:z.string().max(100),confirmation:z.string().max(300)},i=>hooks.execute(i),{readOnly:false,destructive:true,idempotent:false});
  return {server,web,scripts,hooks,pairing,async close(){await pairing.stop();scripts.clear();hooks.clear();await server.close();}};
}
export async function serve(){
  const app=createApp();let closing=false;
  const close=async()=>{if(closing)return;closing=true;await app.close();};
  process.once('SIGINT',()=>{void close();});process.once('SIGTERM',()=>{void close();});process.stdin.once('end',()=>{void close();});
  await app.server.connect(new StdioServerTransport());
}
