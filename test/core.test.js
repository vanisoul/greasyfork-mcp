import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp,rm,stat,readFile,mkdir,writeFile,symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { request as httpRequest } from 'node:http';
import { SessionStore,localCode } from '../src/session.js';
import { WebClient,documentOf,formOf } from '../src/http.js';
import { PairingService,decodeTicket,encodeTicket } from '../src/pairing.js';
import { ScriptService } from '../src/scripts.js';
import { WebhookService } from '../src/webhook.js';
import { CODE,fakeSite,versionForm } from './fixtures.js';
const memory=()=>({cookie:undefined,async load(){return this.cookie;},async save(c){this.cookie=c;},async clear(){this.cookie=undefined;}});
async function setup(t,options={}) {const site=await fakeSite(t);const store=memory();store.cookie='fixture-session';const web=new WebClient(store,{origin:site.origin,...options});return {...site,web,store,scripts:new ScriptService(web)};}
async function execute(s,p){return s.execute({planHandle:p.planHandle,confirmation:p.confirmation});}

test('私有憑證權限、原子儲存、清除與受控檔案讀取',async t=>{
  const root=await mkdtemp(join(tmpdir(),'gf-test-'));t.after(()=>rm(root,{recursive:true,force:true}));
  const store=new SessionStore(join(root,'config'));await store.save('fixture-session');assert.equal(await store.load(),'fixture-session');
  assert.equal((await stat(store.root)).mode&0o777,0o700);assert.equal((await stat(store.path)).mode&0o777,0o600);
  await store.clear();assert.equal(await store.load(),undefined);
  const codeRoot=join(root,'code');await mkdir(codeRoot);await writeFile(join(codeRoot,'a.js'),CODE);
  assert.equal(await localCode(join(codeRoot,'a.js'),[codeRoot]),CODE);
  await writeFile(join(root,'outside.js'),'outside');await symlink(join(root,'outside.js'),join(codeRoot,'escape.js'));
  await assert.rejects(()=>localCode(join(codeRoot,'escape.js'),[codeRoot]),{code:'file_not_allowed'});
});
test('HTML textarea leading newline、重複 hidden、未勾選 checkbox 保留瀏覽器語意',()=>{
  const page={url:'https://greasyfork.org/zh-TW/scripts/999/versions/new',document:()=>documentOf(versionForm(CODE,'info','namespace_check_override'),'https://greasyfork.org')};
  const f=formOf(page,()=>true);assert.equal(f.data.get('script_version[code]'),CODE);
  assert.deepEqual(f.data.getAll('script_version[attachments][]'),['signed-fixture-a','signed-fixture-b']);
  assert.equal(f.data.get('script_version[namespace_check_override]'),'false');assert.equal(f.data.has('commit'),false);
});
test('匿名 HTTP 200 不誤判登入；challenge／403／429 與跨來源導向停止',async t=>{
  const {web,store}=await setup(t);assert.deepEqual((await web.verify()).id,42);await store.clear();await assert.rejects(()=>web.verify('anonymous'),{code:'not_authenticated'});
  for(const response of [new Response('<title>Just a moment...</title>'),new Response('',{status:403}),new Response('',{status:429})]) {
    const w=new WebClient(store,{fetcher:async()=>response});await assert.rejects(()=>w.request('/'),{code:'site_blocked'});
  }
  let calls=0;const w=new WebClient(store,{fetcher:async()=>{calls++;return new Response('',{status:302,headers:{location:'https://evil.test/'}});}});
  await assert.rejects(()=>w.request('/',{cookie:'fixture-session'}),{code:'unsafe_redirect'});assert.equal(calls,1);
  assert.throws(()=>formOf({url:'https://greasyfork.org',document:()=>documentOf('<form method="post" action="https://evil.test"><input name="authenticity_token" value="x"></form>')},()=>true),{code:'unsafe_form'});
});
test('單獨更新說明：預覽無 POST、明確確認、原碼 bytes 與版號不變、讀回驗證',async t=>{
  const {scripts,state}=await setup(t);const p=await scripts.prepare('description',{scriptId:999,markdown:'摘要\n\n[原始碼](https://example.test/source)'});
  assert.equal(state.posts.length,0);assert.equal(p.changes.some(c=>c.name==='script_version[code]'),false);
  await assert.rejects(()=>scripts.execute({planHandle:p.planHandle,confirmation:'bad'}),{code:'confirmation_required'});
  const r=await execute(scripts,p);assert.equal(r.state,'verified');assert.equal(r.codeUnchanged,true);assert.equal(state.code,CODE);
  await assert.rejects(()=>execute(scripts,p),{code:'invalid_plan'});
});
test('預覽後網站資料改變即拒絕寫入',async t=>{
  const {scripts,state}=await setup(t);const p=await scripts.prepare('description',{scriptId:999,markdown:'new'});state.code=CODE+'// changed';
  await assert.rejects(()=>execute(scripts,p),{code:'stale_plan'});assert.equal(state.posts.length,0);
});
test('新建與發佈：官方表單 action、原始碼不加空白、附件 hidden 保留',async t=>{
  const {scripts,state}=await setup(t);const code=CODE.replace('1.0.0','2.0.0');
  const p=await scripts.prepare('publish',{scriptId:999,code,markdown:'new',changelog:'更新'});const r=await execute(scripts,p);assert.equal(r.state,'verified');assert.equal(state.code,code);
  assert.deepEqual(state.posts[0].data.getAll('script_version[attachments][]'),['signed-fixture-a','signed-fixture-b']);
  const create=await scripts.prepare('create',{code:CODE,markdown:'new script'});assert.equal((await execute(scripts,create)).scriptId,999);
});
test('namespace 警告逐項確認、不通用 bypass；不重用警告 textarea code',async t=>{
  const {scripts,state}=await setup(t);state.warning='namespace_check_override';const p=await scripts.prepare('publish',{scriptId:999,code:CODE.replace('example.test','new.test')});
  const r=await execute(scripts,p);assert.equal(r.state,'needs_confirmation');assert.equal(state.code,CODE);
  await assert.rejects(()=>scripts.confirmWarnings({warningHandle:r.warningHandle,confirmation:p.confirmation,fields:[]}),{code:'confirmation_required'});
  const done=await scripts.confirmWarnings({warningHandle:r.warningHandle,confirmation:p.confirmation,fields:['script_version[namespace_check_override]']});assert.equal(done.state,'verified');assert.ok(state.code.startsWith('// ==UserScript=='));
});
test('metadata 開頭警告不得略過；未登入不能寫入',async t=>{
  const {scripts,state,store}=await setup(t);state.warning='meta_not_at_start_confirmation';const p=await scripts.prepare('publish',{scriptId:999,code:CODE});const r=await execute(scripts,p);assert.equal(r.warningHandle,null);
  store.cookie=undefined;await assert.rejects(()=>scripts.prepare('delete',{scriptId:999,mode:'keep'}),{code:'not_authenticated'});
  await assert.rejects(()=>scripts.codeInput({code:'\n'+CODE}),{code:'invalid_code'});
});
test('同步欄位不意外覆蓋；立即同步保守回報 partial；推薦讀回',async t=>{
  const {scripts,state}=await setup(t);const p=await scripts.prepare('sync',{scriptId:999,source:'https://example.test/new.js',syncType:'manual'});
  assert.equal((await execute(scripts,p)).state,'verified');assert.equal(state.infoSync,'https://example.test/info.md');
  const now=await scripts.prepare('sync',{scriptId:999,syncNow:true,additionalInfo:[{index:0,source:'https://example.test/new.md'}]});assert.equal((await execute(scripts,now)).state,'partial');
  const promoted=await scripts.prepare('promoted',{scriptId:999,targetId:1000});assert.equal((await execute(scripts,promoted)).state,'verified');assert.ok(state.promoted.endsWith('/1000'));
  const stop=await scripts.prepare('sync',{scriptId:999,stop:true});assert.equal((await execute(scripts,stop)).state,'verified');
});
test('keep／blanked／redirect 與復原、永久刪除請求分離',async t=>{
  const {scripts,state}=await setup(t);
  for(const mode of ['keep','blanked','redirect']) {
    const p=await scripts.prepare('delete',{scriptId:999,mode,replacementId:mode==='redirect'?1000:undefined});const r=await execute(scripts,p);assert.equal(r.state,'verified');assert.equal(state.mode,mode);assert.equal(!!state.permanent,false);
    const restore=await scripts.prepare('restore',{scriptId:999});assert.equal((await execute(scripts,restore)).state,'verified');
  }
  const permanent=await scripts.prepare('permanent',{scriptId:999});assert.equal((await execute(scripts,permanent)).state,'verified');assert.equal(state.permanent,true);
});
test('部分成功與 POST 逾時回報，不盲目重送',async t=>{
  const {scripts,state}=await setup(t,{timeout:50});state.partial=true;let p=await scripts.prepare('description',{scriptId:999,markdown:'partial'});assert.equal((await execute(scripts,p)).state,'partial');
  state.timeout=true;p=await scripts.prepare('description',{scriptId:999,markdown:'unknown'});await assert.rejects(()=>execute(scripts,p),{code:'unknown'});assert.equal(state.posts.length,2);await assert.rejects(()=>execute(scripts,p),{code:'invalid_plan'});
});
test('登入 callback：loopback、nonce、來源、重播、到期、驗證後才儲存',async t=>{
  const {web,store}=await setup(t);await store.clear();const pairing=new PairingService(web,store);t.after(()=>pairing.stop());const ticket=await pairing.start();assert.equal(decodeTicket(encodeTicket(ticket)).nonce,ticket.nonce);
  const url=`http://127.0.0.1:${ticket.port}`;const h={'X-Greasyfork-Pairing-Nonce':ticket.nonce,'Content-Type':'application/json'};
  assert.equal((await fetch(url+'/pairing')).status,403);
  assert.equal((await fetch(url+'/pairing',{headers:{...h,Origin:'https://evil.test'}})).status,403);
  assert.equal(await new Promise((resolve,reject)=>{const req=httpRequest(url+'/pairing',{headers:{...h,Host:'evil.test'}},res=>{res.resume();resolve(res.statusCode);});req.on('error',reject);req.end();}),403);
  assert.equal((await fetch(url+'/callback',{method:'POST',headers:h,body:JSON.stringify({serverUrl:'https://greasyfork.org',cookie:'fixture-session'})})).status,200);
  assert.equal(await store.load(),'fixture-session');
  await assert.rejects(()=>fetch(url+'/callback',{method:'POST',headers:h,body:'{}'}));
  const exp=new PairingService(web,store,10);t.after(()=>exp.stop());const ex=await exp.start();await new Promise(r=>setTimeout(r,25));assert.equal(exp.status.state,'expired');assert.throws(()=>decodeTicket(encodeTicket({...ex,expiresAt:new Date(0).toISOString()})),{code:'invalid_ticket'});
});
test('登入資料錯誤後票證失效、並行回呼只允許一個驗證',async t=>{
  const store=memory();let count=0;const api={verify:async c=>{count++;await new Promise(r=>setTimeout(r,30));if(c!=='fixture-session')throw Error();return {id:42};}};const p=new PairingService(api,store);t.after(()=>p.stop());const ticket=await p.start();const url=`http://127.0.0.1:${ticket.port}/callback`;const options={method:'POST',headers:{'Content-Type':'application/json','X-Greasyfork-Pairing-Nonce':ticket.nonce},body:JSON.stringify({serverUrl:'https://greasyfork.org',cookie:'fixture-session'})};
  const responses=await Promise.all([fetch(url,options),fetch(url,options)]);assert.deepEqual(responses.map(r=>r.status).sort(),[200,409]);assert.equal(count,1);
  await store.clear();const next=await p.start();const r=await fetch(`http://127.0.0.1:${next.port}/callback`,{...options,headers:{...options.headers,'X-Greasyfork-Pairing-Nonce':next.nonce},body:JSON.stringify({serverUrl:'https://evil.test',cookie:'fixture-session'})});assert.equal(r.status,401);assert.equal(await store.load(),undefined);assert.equal(p.status.state,'failed');
});
test('webhook status 不生成 secret；opaque credentials、generate／rotate、GitHub 寫入不洩漏 secret',async t=>{
  const {web,state}=await setup(t);const calls=[];let hook;
  const github=async(path,method='GET',body)=>{calls.push({path,method,body});if(method==='POST'&&path.endsWith('/hooks')){hook={id:77,...body};return hook;}if(path.includes('/deliveries'))return [{id:1,status_code:200,event:'ping'}];if(method==='POST')return {};if(path.endsWith('/77'))return hook;return [];};
  const hooks=new WebhookService(web,github);assert.equal((await hooks.status()).hasSecret,false);assert.equal(state.posts.length,0);
  let p=await hooks.prepare({operation:'generate'});assert.equal((await hooks.execute({planHandle:p.planHandle,confirmation:p.confirmation})).state,'verified');assert.equal(state.secret.length,128);
  await assert.rejects(()=>hooks.prepare({operation:'generate'}),{code:'secret_exists'});const c=await hooks.credentials();assert.equal(JSON.stringify(c).includes(state.secret),false);
  p=await hooks.prepare({operation:'configure',repo:'fixture/repo',credentialHandle:c.credentialHandle});const r=await hooks.execute({planHandle:p.planHandle,confirmation:p.confirmation});assert.equal(r.state,'verified');assert.equal(JSON.stringify(r).includes(state.secret),false);
  assert.equal(calls.find(c=>c.body)?.body.config.secret,state.secret);assert.equal(JSON.stringify(await hooks.list('fixture/repo')).includes(state.secret),false);
  p=await hooks.prepare({operation:'ping',repo:'fixture/repo',hookId:77});assert.equal((await hooks.execute({planHandle:p.planHandle,confirmation:p.confirmation})).state,'accepted');
  p=await hooks.prepare({operation:'rotate'});assert.equal((await hooks.execute({planHandle:p.planHandle,confirmation:p.confirmation})).state,'verified');assert.equal(state.secret,'b'.repeat(128));
});
