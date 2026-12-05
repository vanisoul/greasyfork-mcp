import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { formOf } from './http.js';
import { fail } from './errors.js';

export function ghRequest(path, method='GET', body) {
  return new Promise((resolve,reject)=>{
    const args=['api','--hostname','github.com','--method',method,path,'-H','Accept: application/vnd.github+json'];
    if(body)args.push('--input','-');
    const child=spawn('gh',args,{shell:false,stdio:['pipe','pipe','pipe'],env:{...process.env,GH_DEBUG:'',GH_PROMPT_DISABLED:'1',GH_PAGER:'cat'}});
    let stdout='';let bytes=0;let finished=false;
    const timer=setTimeout(()=>{child.kill('SIGKILL');finish(new Error());},25_000);timer.unref();
    const finish=(e,data)=>{if(finished)return;finished=true;clearTimeout(timer);if(e)reject(e);else resolve(data);};
    child.on('error',()=>finish(new Error()));child.stdout.on('data',b=>{bytes+=b.length;if(bytes>2_000_000){child.kill('SIGKILL');finish(new Error());}else stdout+=b;});
    child.stderr.resume(); // 永不回傳 gh stderr，可能包含站台回應或敏感資訊。
    child.stdin.on('error',()=>{});child.stdin.end(body?JSON.stringify(body):undefined);
    child.on('close',code=>{
      if(code!==0)return finish(new Error());
      try{finish(null,stdout.trim()?JSON.parse(stdout):{});}catch{finish(new Error());}
    });
  }).catch(()=>fail(method==='GET'?'github_error':'unknown','GitHub 操作失敗或結果未知；請檢查既有 gh 授權並先查 hook／delivery，不可盲目重送。'));
}
const summarize=h=>({id:h.id,active:h.active,events:h.events,url:h.config?.url,contentType:h.config?.content_type,insecureSsl:h.config?.insecure_ssl,lastResponse:h.last_response?{code:h.last_response.code,status:h.last_response.status}:undefined});
export class WebhookService {
  constructor(web, github=ghRequest) {this.web=web;this.github=github;this.handles=new Map();this.plans=new Map();}
  clear(){this.handles.clear();this.plans.clear();}
  async internal() {
    const user=await this.web.verify();const page=await this.web.request('/zh-TW/users/webhook-info');const doc=page.document();
    const heading=[...doc.querySelectorAll('h3')].find(h=>h.textContent.trim()==='GitHub');
    let dl=heading?.nextElementSibling;while(dl && dl.tagName!=='DL' && dl.tagName!=='H3')dl=dl.nextElementSibling;
    if(dl?.tagName!=='DL') fail('webhook_contract_changed','找不到 GitHub webhook 區段。');
    const dt=[...dl.querySelectorAll('dt')].find(e=>e.textContent.trim()==='Payload URL');
    const url=dt?.nextElementSibling?.textContent.trim();
    let parsed;try{parsed=new URL(url);}catch{fail('webhook_contract_changed','找不到 webhook URL。');}
    if(parsed.origin!=='https://api.greasyfork.org' || !new RegExp(`^/zh-TW/users/${user.id}(?:-[^/]+)?/webhook$`).test(parsed.pathname)||parsed.search||parsed.username||parsed.password)fail('unsafe_webhook','Webhook URL 與目前帳號不符。');
    const secret=dl.querySelector('textarea[readonly]')?.value;
    if(secret && !/^[A-Za-z0-9]{128}$/.test(secret))fail('webhook_contract_changed','簽章 secret 格式與預期不同。');
    return {user,page,dl,url,secret};
  }
  async status() {const {user,url,secret}=await this.internal();return {account:user,payloadUrl:url,contentType:'application/json',hasSecret:!!secret};}
  async credentials() {
    const value=await this.internal();if(!value.secret)fail('secret_missing','尚無 secret；請明確預覽並執行 generate。');
    if(this.handles.size>=100)this.handles.clear();const handle=randomBytes(24).toString('base64url');this.handles.set(handle,{...value,expires:Date.now()+300_000});
    return {credentialHandle:handle,account:value.user,payloadUrl:value.url,expiresAt:new Date(Date.now()+300_000).toISOString()};
  }
  async list(repo) {const data=await this.github(`repos/${repo}/hooks?per_page=100`);return {hooks:data.map(summarize),note:'最多回傳前 100 個 hook。'};}
  async deliveries(repo,id) {
    const data=await this.github(`repos/${repo}/hooks/${id}/deliveries?per_page=30`);
    return {deliveries:data.map(d=>({id:d.id,event:d.event,action:d.action,deliveredAt:d.delivered_at,status:d.status,statusCode:d.status_code,redelivery:d.redelivery,duration:d.duration}))};
  }
  async prepare({operation,repo,hookId,credentialHandle}) {
    const current=await this.internal();let existing;
    if(operation==='generate' && current.secret)fail('secret_exists','已有 secret；不會自動重新產生。若確定要輪替，請指定 rotate。');
    if(['configure','ping'].includes(operation)) {
      if(!repo)fail('repo_required','必須指定 GitHub owner/repo。');
      if(hookId)existing=await this.github(`repos/${repo}/hooks/${hookId}`);
      if(existing && existing.config?.url!==current.url)fail('hook_target_mismatch','既有 hook 不是此帳號的 Greasy Fork URL；拒絕覆寫。');
      if(operation==='ping' && !hookId)fail('hook_required','Ping 必須指定 hook ID。');
      if(operation==='configure') {
        const c=this.handles.get(credentialHandle);
        if(!c||c.expires<Date.now()||c.user.id!==current.user.id||c.secret!==current.secret)fail('invalid_credentials','Credentials handle 無效、過期或 secret 已變更。');
        if(!hookId) {const hooks=await this.github(`repos/${repo}/hooks?per_page=100`);if(hooks.length===100||hooks.some(h=>h.config?.url===current.url))fail('hook_exists','已有相同 hook 或列表不完整；請指定已確認的 hook ID，避免重複建立。');}
      }
    }
    if(this.plans.size>=100)this.plans.clear();const handle=randomBytes(24).toString('base64url');
    this.plans.set(handle,{operation,repo,hookId,credentialHandle,userId:current.user.id,url:current.url,secret:current.secret,existing:existing?summarize(existing):undefined,expires:Date.now()+300_000});
    return {state:'preview',planHandle:handle,account:current.user,operation,repo,hookId,payloadUrl:current.url,existing:existing?summarize(existing):null,desired:operation==='configure'?{active:true,events:['push'],contentType:'json',insecureSsl:'0',secret:'[內部使用，不回傳]'}:undefined,confirmation:`${current.user.id}:${operation}:${repo??'greasyfork'}:${hookId??'new'}`,warning:operation==='rotate'?'輪替會使所有使用舊 secret 的 hook 失效，必須逐一更新。':undefined};
  }
  async execute({planHandle,confirmation}) {
    const p=this.plans.get(planHandle);if(!p||p.expires<Date.now())fail('invalid_plan','Webhook 預覽不存在或已過期。');
    if(confirmation!==`${p.userId}:${p.operation}:${p.repo??'greasyfork'}:${p.hookId??'new'}`)fail('confirmation_required','請明確確認帳號、repo 與 hook。');
    this.plans.delete(planHandle);const current=await this.internal();
    if(current.user.id!==p.userId||current.url!==p.url||current.secret!==p.secret)fail('stale_plan','帳號或 secret 已變更，請重新預覽。');
    if(['generate','rotate'].includes(p.operation)) {
      const form=formOf({...current.page,document:()=>current.dl.ownerDocument},f=>f===current.dl.querySelector('form'));
      if(new URL(current.page.url).pathname!==form.action)fail('unsafe_form','Secret 表單目標與頁面不符。');
      await this.web.request(form.action,{method:'POST',body:form.data.toString()});
      const read=await this.internal();this.handles.clear();
      return {state:read.secret&&read.secret!==p.secret?'verified':'unknown',hasSecret:!!read.secret,account:read.user,note:'未輸出 secret；請另取 credential handle 供 GitHub 設定使用。'};
    }
    if(p.hookId) {const existing=await this.github(`repos/${p.repo}/hooks/${p.hookId}`);if(JSON.stringify(summarize(existing))!==JSON.stringify(p.existing))fail('stale_plan','Hook 狀態已變更，請重新預覽。');}
    if(p.operation==='ping') {
      await this.github(`repos/${p.repo}/hooks/${p.hookId}/pings`,'POST');
      return {state:'accepted',note:'GitHub 已接受 ping；這不代表 Greasy Fork 已回應 200。',...await this.deliveries(p.repo,p.hookId)};
    }
    const c=this.handles.get(p.credentialHandle);this.handles.delete(p.credentialHandle);
    if(!c||c.expires<Date.now()||c.secret!==current.secret)fail('invalid_credentials','Credentials handle 已失效。');
    if(!p.hookId) {const list=await this.github(`repos/${p.repo}/hooks?per_page=100`);if(list.length===100||list.some(h=>h.config?.url===p.url))fail('stale_plan','Hook 列表已變更；請重新查詢。');}
    const result=await this.github(`repos/${p.repo}/hooks${p.hookId?'/'+p.hookId:''}`,p.hookId?'PATCH':'POST',{name:'web',active:true,events:['push'],config:{url:p.url,content_type:'json',secret:c.secret,insecure_ssl:'0'}});
    const read=await this.github(`repos/${p.repo}/hooks/${result.id??p.hookId}`);
    return {state:read.active&&read.config?.url===p.url&&read.config?.content_type==='json'&&String(read.config?.insecure_ssl)==='0'&&JSON.stringify(read.events)===JSON.stringify(['push'])?'verified':'partial',hook:summarize(read),note:'GitHub 不讀回原始 secret；簽章是否一致須以 delivery 驗證。'};
  }
}
