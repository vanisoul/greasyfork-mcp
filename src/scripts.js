import { createHash, randomBytes } from 'node:crypto';
import { formOf, actionEnds, warnings } from './http.js';
import { localCode, SITE } from './session.js';
import { fail, safeError } from './errors.js';
const hash = value => createHash('sha256').update(value).digest('hex');
const CODE = 'script_version[code]';
const INFO = 'script_version[additional_info][0]';
export const WARNING_FIELDS = ['version_check_override','namespace_check_override','license_missing_override','minified_confirmation','sensitive_site_confirmation','allow_code_previously_posted'];
function redactedFields(data) {
  return [...data].filter(([k])=>k !== 'authenticity_token' && !/secret|password|token/i.test(k)).map(([name,value])=>({name, value:name===CODE?{sha256:hash(value),bytes:Buffer.byteLength(value)}:value}));
}
function semantic(data) { return JSON.stringify([...data].filter(([k])=>k!=='authenticity_token')); }
function hasField(name) { return form => [...form.elements].some(e=>e.name===name); }
export class ScriptService {
  constructor(web, roots = []) { this.web=web;this.roots=roots;this.plans=new Map(); }
  async json(path, anonymous = false) {
    const r=await this.web.request(path,{anonymous});
    if(r.status!==200) return {state:r.status===410?'deleted':'not_found',httpStatus:r.status};
    try { return JSON.parse(r.text); } catch { fail('unexpected_response','網站未提供預期 JSON，可能尚未登入或契約已變更。'); }
  }
  async list({userId, mine=false, page=1, q, deleted=false}={}) {
    const user=mine?await this.web.verify():undefined;
    if(user) userId=user.id;
    if(deleted && !mine) fail('requires_owner','刪除分頁僅允許目前帳號。');
    if(mine) {
      // 使用帳號頁交叉驗證過的實際 profile URL，不重建 ID／slug、不替首頁增加 query。
      const url=new URL(user.url);
      if(url.origin!==this.web.origin || url.username || url.password || !new RegExp(`^/zh-TW/users/${user.id}(?:-[^/]+)?$`).test(url.pathname)) fail('profile_target_mismatch','已驗證帳號的個人頁網址不符合本站與帳號 ID。');
      url.search='';url.hash='';if(page>1)url.searchParams.set('page',String(page));
      const r=await this.web.request(url.href);
      if(r.status!==200) fail('profile_unavailable','個人頁未回傳正常清單；不將登入頁或錯誤頁視為空清單。',{httpStatus:r.status});
      const doc=r.document();
      if(doc.querySelector('input[type="password"]')) fail('not_authenticated','個人頁導向登入畫面，未清除現有 Session；請先查登入狀態。');
      const scope=deleted?'#user-deleted-script-list [data-script-id]':'[data-script-id]';
      const needle=q?.trim().toLocaleLowerCase();
      const scripts=[...doc.querySelectorAll(scope)].filter(e=>deleted||!e.closest('#user-deleted-script-list')).map(e=>{
        const link=e.querySelector('.script-link');const target=link?new URL(link.getAttribute('href'),r.url):undefined;
        const id=Number(e.getAttribute('data-script-id'));
        if(!Number.isSafeInteger(id)||id<=0||!target||target.origin!==this.web.origin||!new RegExp(`^/zh-TW/scripts/${id}(?:-[^/]+)?$`).test(target.pathname))return null;
        return {id,name:link.textContent.trim(),description:e.querySelector('.script-description')?.textContent.trim()??'',url:target.href};
      }).filter(Boolean).filter(s=>!needle||`${s.name}\n${s.description}`.toLocaleLowerCase().includes(needle));
      const next=[...doc.querySelectorAll('a[rel~="next"][href]')].map(a=>new URL(a.getAttribute('href'),r.url)).find(u=>u.origin===url.origin&&u.pathname===url.pathname);
      return {userId,page,deleted,q:q??null,filterScope:'current_page',hasMore:!!next,scripts,url:r.url,httpStatus:r.status,note:'q 只篩選目前頁面，不代表帳號所有分頁搜尋結果；未自動追頁或重試。'};
    }
    const query=new URLSearchParams({page:String(page)});if(q)query.set('q',q);
    return this.json(userId?`/zh-TW/users/${userId}.json?${query}`:`/zh-TW/scripts.json?${query}`,!mine);
  }
  async details(id, version) {
    return this.json(`/zh-TW/scripts/${id}.json${version?'?version='+version:''}`,true);
  }
  async versions(id,page=1) { return this.json(`/zh-TW/scripts/${id}/versions.json?page=${page}&show_all_versions=1`,true); }
  async source(id,version,metadata=false) {
    const path=this.web.origin===SITE?`https://update.greasyfork.org/scripts/${id}/${version?version+'/':''}script.${metadata?'meta':'user'}.js`:`/scripts/${id}/code.${metadata?'meta':'user'}.js${version?'?version='+version:''}`;
    const r=await this.web.request(path,{anonymous:true});
    if(r.status!==200) return {state:r.status===410?'deleted':'not_found',httpStatus:r.status};
    if(r.text.trimStart().startsWith('<')) fail('unexpected_response','網站未回傳原始碼。');
    return {id,version,code:r.text,sha256:hash(r.text),bytes:Buffer.byteLength(r.text),url:r.url};
  }
  async description(id, version) {
    const r=await this.web.request(`/zh-TW/scripts/${id}${version?'?version='+version:''}`,{anonymous:true});
    const doc=r.document(); const info=doc.querySelector('#script-content');
    return {id,httpStatus:r.status,state:r.status===410?'deleted':r.status===404?'not_found':'visible',html:info?.innerHTML??null,text:info?.textContent??null,url:r.url};
  }
  async admin(id) {
    await this.web.verify();
    const page=await this.web.request(`/zh-TW/scripts/${id}/admin`);
    const sync=formOf(page,actionEnds('sync_update'));const promoted=formOf(page,actionEnds('update_promoted'));
    return {id,sync:redactedFields(sync.data),promoted:redactedFields(promoted.data),evidence:page.document().querySelector('#source-syncing')?.textContent.trim().slice(0,4000),url:page.url};
  }
  async deletion(id) {
    await this.web.verify(); const p=await this.web.request(`/zh-TW/scripts/${id}/delete`);const doc=p.document();
    const paths=[...doc.forms].map(f=>new URL(f.action).pathname);
    const restorable=paths.some(p=>p.endsWith('/undelete'));
    const permanent=paths.some(p=>p.endsWith('/unrequest_permanent_deletion'));
    const deletable=doc.querySelector('[name="delete_type"]')!==null;
    return {id,deleted:restorable||permanent?true:deletable?false:null,restorable,permanentDeletionRequested:permanent,deleteTypes:[...doc.querySelectorAll('[name="delete_type"]')].map(e=>e.value),url:p.url};
  }
  async codeInput(input) {
    if((input.code!==undefined)===(input.localFile!==undefined)) fail('invalid_code_input','請擇一提供 code 或 localFile。');
    const code=input.code??await localCode(input.localFile,this.roots);
    if(!code || Buffer.byteLength(code)>2_000_000 || !code.startsWith('// ==UserScript==')) fail('invalid_code','只接受從 metadata 區塊開頭開始、大小不超過 2 MB 的 userscript；不會自動加空白或換行。');
    return code;
  }
  async build(kind,input) {
    const user=await this.web.verify();const id=input.scriptId;
    let page, selector;
    if(['create','publish','description'].includes(kind)) {
      page=await this.web.request(kind==='create'?'/zh-TW/script_versions/new':`/zh-TW/scripts/${id}/versions/new`);selector=hasField(CODE);
    } else if(['sync','promoted'].includes(kind)) {
      page=await this.web.request(`/zh-TW/scripts/${id}/admin`);selector=actionEnds(kind==='sync'?'sync_update':'update_promoted');
    } else {
      page=await this.web.request(`/zh-TW/scripts/${id}/delete`);
      selector=actionEnds(kind==='restore'?'undelete':kind==='permanent'?'request_permanent_deletion':'delete');
    }
    const selected=formOf(page,selector);const {data,form,action}=selected;
    // 只接受已確認的官方路徑；不讓錯誤頁面的其他表單被當成目標。
    const base=new URL(page.url).pathname;
    const scriptMatch=action.match(/^\/zh-TW\/scripts\/(\d+)(?:-[^/]+)?\//);
    if(kind==='create' ? action!=='/zh-TW/script_versions' : !scriptMatch || Number(scriptMatch[1])!==id) fail('target_mismatch','表單目標與指定腳本不符。');
    if(['locked','banned','unbanned','reason'].some(k=>[...form.elements].some(e=>e.name===k))) fail('moderator_form','拒絕以一般作者工具提交管理員專用表單。');
    const before=new URLSearchParams(data);const originalCode=data.get(CODE);
    if(kind==='publish'||kind==='create') data.set(CODE,await this.codeInput(input));
    if(['publish','create','description'].includes(kind)) {
      if(input.markdown!==undefined) {
        const defaults=[...data].filter(([k,v])=>/^script_version\[additional_info\]\[\d+\]\[attribute_default\]$/.test(k)&&v==='true');
        if(defaults.length!==1) fail('info_contract_changed','找不到唯一的預設語系說明欄位。');
        const prefix=defaults[0][0].replace('[attribute_default]','');
        data.set(prefix+'[attribute_value]',input.markdown);data.set(prefix+'[value_markup]','markdown');
      }
      if(input.changelog!==undefined) {data.set('script_version[changelog]',input.changelog);data.set('script_version[changelog_markup]','markdown');}
      if(kind==='create') data.set('script[script_type]','1');
      if(kind==='description' && data.get(CODE)!==originalCode) fail('code_changed','只更新說明不得改動原始碼。');
      const submit=[...form.elements].find(e=>e.type==='submit'&&e.name==='commit');if(submit)data.set('commit',submit.value);
    }
    if(kind==='sync') {
      if(input.stop) {
        if(input.source!==undefined || input.syncType!==undefined || input.additionalInfo!==undefined || input.syncNow) fail('invalid_sync','停用同步不能同時指定其他同步變更。');
      } else {
        if(input.source!==undefined) data.set('script[sync_identifier]',input.source);
        if(input.syncType!==undefined) data.set('script[sync_type]',input.syncType);
        for(const info of input.additionalInfo??[]) {
          const prefix=`additional_info_sync[${info.index}]`;
          if(!data.has(prefix+'[attribute_default]')) fail('unknown_info_index','請先讀取同步設定；只可更新既有 additional info 索引。');
          data.set(prefix+'[sync_identifier]',info.source); if(info.markup)data.set(prefix+'[value_markup]',info.markup);
        }
      }
      const button=input.stop?'stop-syncing':input.syncNow?'update-and-sync':'update-only';
      // 無同步來源時官方表單可能只提供 update-and-sync；不默默改成立即同步。
      if(![...form.elements].some(e=>e.type==='submit'&&e.name===button)) fail('submit_unavailable','網站未提供此提交選項；請確認是否需要明確選擇立即同步。');
      data.set(button,[...form.elements].find(e=>e.name===button).value);
    }
    if(kind==='promoted') data.set('promoted_script_id',input.targetId?`${this.web.origin}/zh-TW/scripts/${input.targetId}`:'');
    if(kind==='delete') {
      if(![...form.elements].some(e=>e.name==='delete_type'&&e.value===input.mode)) fail('delete_mode_unavailable','網站未提供指定刪除類型。');
      if(input.mode==='redirect'&&!input.replacementId) fail('replacement_required','redirect 刪除必須指定替代腳本。');
      data.set('delete_type',input.mode);data.set('replaced_by_script_id',input.replacementId?String(input.replacementId):'');
    }
    if(id !== undefined && (input.targetId===id || input.replacementId===id)) fail('self_reference','腳本不能推薦或導向自己。');
    return {kind,input,user,id,action,data,before,base,originalCode};
  }
  async prepare(kind,input) {
    const plan=await this.build(kind,input);
    if(this.plans.size>100) for(const [key,p]of this.plans)if(p.expires<Date.now())this.plans.delete(key);
    if(this.plans.size>=100) fail('plan_limit','待確認預覽過多，請等待過期。');
    const handle=randomBytes(24).toString('base64url');plan.expires=Date.now()+300_000;this.plans.set(handle,plan);
    const changes=redactedFields(plan.data).filter(e=>JSON.stringify(plan.before.getAll(e.name))!==JSON.stringify(plan.data.getAll(e.name)));
    return {state:'preview',planHandle:handle,expiresAt:new Date(plan.expires).toISOString(),kind,scriptId:plan.id??null,account:plan.user,changes,confirmation:`${plan.user.id}:${kind}:${plan.id??'new'}`,note:kind==='description'?'原始碼保持不變、不升 @version；網站仍可能建立相同程式碼的歷史紀錄。':kind==='permanent'?'這是永久刪除請求，不是一般可復原刪除。':'尚未寫入。'};
  }
  clear() { this.plans.clear(); }
  async execute({planHandle,confirmation,allowWarnings=[]}) {
    const plan=this.plans.get(planHandle);
    if(!plan || plan.expires<Date.now()) fail('invalid_plan','預覽不存在或已過期。');
    if(confirmation!==`${plan.user.id}:${plan.kind}:${plan.id??'new'}`) fail('confirmation_required','請明確確認帳號、操作與腳本 ID。');
    this.plans.delete(planHandle); // 每次嘗試只允許一次，不自動重送 POST。
    const fresh=await this.build(plan.kind,plan.input);
    if(fresh.user.id!==plan.user.id || fresh.action!==plan.action || semantic(fresh.before)!==semantic(plan.before) || semantic(fresh.data)!==semantic(plan.data)) fail('stale_plan','帳號、檔案或網站資料已變更；請重新預覽。');
    if(allowWarnings.length) fail('warning_requires_preview','初次寫入不接受預先略過警告；請先取得網站回傳的個別警告。');
    return this.submit(fresh);
  }
  async submit(plan) {
    const response=await this.web.request(plan.action,{method:'POST',body:plan.data.toString()});
    const warning=warnings(response);
    if(warning.length) {
      const allowed=warning.every(w=>WARNING_FIELDS.some(k=>w.field===`script_version[${k}]`));
      let handle;
      if(allowed) {handle=randomBytes(24).toString('base64url');this.plans.set(handle,{...plan,warning,warningPage:response,expires:Date.now()+300_000});}
      return {state:'needs_confirmation',warnings:warning,warningHandle:handle??null,account:plan.user,scriptId:plan.id,confirmation:`${plan.user.id}:${plan.kind}:${plan.id??'new'}`,note:'尚未確認成功；只可逐項同意，metadata 開頭或自動補欄位警告須修正原始碼。'};
    }
    if(response.document().querySelector('.validation-errors, .errors, .field_with_errors')) return {state:'rejected',message:'網站表單驗證失敗，未宣稱成功；請修正輸入後重新預覽。'};
    const id=plan.id??Number(new URL(response.url).pathname.match(/\/scripts\/(\d+)/)?.[1]);
    if(!id)return {state:'unknown',message:'無法確認新腳本 ID，請先查詢自己帳號的腳本列表。'};
    try {
      let evidence;
      if(['sync','promoted'].includes(plan.kind)) {
        evidence=await this.admin(id);
        const page=await this.web.request(`/zh-TW/scripts/${id}/admin`);
        const actual=formOf(page,actionEnds(plan.kind==='sync'?'sync_update':'update_promoted')).data;
        const keys=plan.kind==='promoted'?['promoted_script_id']:[...plan.data.keys()].filter(k=>k.startsWith('script[')||k.startsWith('additional_info_sync['));
        const matched=plan.kind==='sync'&&plan.input.stop ? !actual.get('script[sync_identifier]') && !actual.get('script[sync_type]') : keys.every(k=>JSON.stringify(actual.getAll(k))===JSON.stringify(plan.data.getAll(k)));
        return {state:matched?(plan.input.syncNow?'partial':'verified'):'partial',scriptId:id,evidence,note:plan.input.syncNow?'同步設定已讀回；遠端下載結果請檢查 evidence 與公開 metadata，不因設定已存就宣稱程式碼同步成功。':undefined};
      }
      if(['delete','restore','permanent'].includes(plan.kind)) {
        evidence=await this.deletion(id);
        const matched=plan.kind==='restore'?evidence.deleted===false:plan.kind==='permanent'?evidence.permanentDeletionRequested:evidence.deleted===true;
        return {state:matched?'verified':'unknown',scriptId:id,requestedMode:plan.input.mode,evidence,note:plan.kind==='delete'?'已讀回刪除／可復原狀態；刪除類型為已送出的模式，網站未直接提供模式讀回欄位。':undefined};
      }
      const page=await this.web.request(`/zh-TW/scripts/${id}/versions/new`);const actual=formOf(page,hasField(CODE)).data;
      const keys=[...plan.data.keys()].filter(k=>k===CODE||k.startsWith('script_version[additional_info]'));
      const matched=keys.every(k=>JSON.stringify(actual.getAll(k))===JSON.stringify(plan.data.getAll(k)));
      const details=await this.details(id);const description=await this.description(id);
      return {state:matched?'verified':'partial',scriptId:id,codeUnchanged:plan.kind==='description'?actual.get(CODE)===plan.originalCode:undefined,evidence:{codeSha256:hash(actual.get(CODE)??''),fieldsMatched:matched,details,description},url:response.url};
    } catch(error) { return {state:'unknown',scriptId:id,message:'寫入已送出，但讀回驗證未完成；請先查詢，不可直接重送。',error:safeError(error)}; }
  }
  async confirmWarnings({warningHandle,confirmation,fields}) {
    const p=this.plans.get(warningHandle);
    if(!p?.warning || p.expires<Date.now()) fail('invalid_plan','警告預覽不存在或已過期。');
    if(confirmation!==`${p.user.id}:${p.kind}:${p.id??'new'}` || fields.length!==p.warning.length || !p.warning.every(w=>fields.includes(w.field))) fail('confirmation_required','必須逐項明確同意網站列出的警告。');
    this.plans.delete(warningHandle);
    const user=await this.web.verify();if(user.id!==p.user.id) fail('account_changed','帳號已變更。');
    const fresh=await this.build(p.kind,p.input);
    if(semantic(fresh.before)!==semantic(p.before)||semantic(fresh.data)!==semantic(p.data)) fail('stale_plan','資料已變更，請重新預覽。');
    const f=formOf(p.warningPage,hasField(CODE));
    if(f.action!==p.action) fail('target_mismatch','警告表單目標不符。');
    for(const w of p.warning) {if(!WARNING_FIELDS.some(k=>w.field===`script_version[${k}]`))fail('unsupported_warning','此警告必須修正原始碼。');}
    // 不使用警告頁 textarea 重新生成原始碼；沿用已預覽的原始 bytes。
    p.data.set('authenticity_token',f.data.get('authenticity_token'));for(const field of fields)p.data.set(field,'true');
    return this.submit(p);
  }
}
