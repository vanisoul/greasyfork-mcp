import test from 'node:test';
import assert from 'node:assert/strict';
import { WebClient } from '../src/http.js';
import { ScriptService } from '../src/scripts.js';
const origin='https://greasyfork.org';
const account='<div id="nav-user-info"><a href="/zh-TW/users/42-fixture">fixture</a></div><form><input name="user[name]" value="fixture"></form>';
const profile='<title>fixture - Greasy Fork</title><ol id="user-script-list"><li data-script-id="999"><a class="script-link" href="/zh-TW/scripts/999-anihk">ANIHK player</a><span class="script-description">播放增強</span></li><li data-script-id="1000"><a class="script-link" href="/zh-TW/scripts/1000-other">Other</a></li></ol><section><ol id="user-deleted-script-list"><li data-script-id="1001"><a class="script-link" href="/zh-TW/scripts/1001-old">ANIHK old</a></li></ol></section><a rel="next" href="/zh-TW/users/42-fixture?page=2">Next</a>';
function setup({forbidden=false}={}){
 const requests=[];const store={load:async()=> 'fixture-session',save:async()=>{throw Error('不應覆寫 Session');}};
 const web=new WebClient(store,{fetcher:async(url,options)=>{
  requests.push({url:url.href,method:options.method,cookie:options.headers.Cookie,accept:options.headers.Accept});
  if(url.pathname==='/zh-TW/users/edit')return new Response(account);
  if(url.pathname==='/zh-TW/users/42-fixture'&&!forbidden)return new Response(profile);
  return new Response('<title>Forbidden</title><p>private fixture body must not leak</p>',{status:403});
 }});
 return {scripts:new ScriptService(web),web,requests};
}
test('mine 先驗證身份後使用實際 canonical profile，首頁不加 query，q 明確篩選當頁',async()=>{
 const {scripts,requests}=setup();const result=await scripts.list({mine:true,q:'anihk'});
 assert.equal(requests[1].url,origin+'/zh-TW/users/42-fixture');
 assert.equal(result.scripts.length,1);assert.equal(result.scripts[0].id,999);
 assert.equal(result.filterScope,'current_page');assert.equal(result.hasMore,true);assert.equal(result.httpStatus,200);
 assert.equal(requests.length,2);assert.ok(requests.every(r=>r.method==='GET'&&r.cookie==='_greasyfork_session=fixture-session'&&r.accept==='text/html'));
});
test('mine 只在第二頁後加 page；deleted 清單與 q 不混入公開列表',async()=>{
 const {scripts,requests}=setup();const result=await scripts.list({mine:true,page:2,deleted:true,q:'ANIHK'});
 assert.equal(requests[1].url,origin+'/zh-TW/users/42-fixture?page=2');assert.deepEqual(result.scripts.map(s=>s.id),[1001]);
});
test('真正403立即停止、未盲目重試，不把403斷言為限流或必然challenge；安全證據不含Cookie與回應內容',async()=>{
 const {scripts,requests}=setup({forbidden:true});
 await assert.rejects(()=>scripts.list({mine:true,q:'ANIHK'}),e=>{
  assert.equal(e.code,'site_blocked');assert.equal(e.details.httpStatus,403);assert.equal(e.details.responseKind,'forbidden');
  assert.equal(e.details.responsePath,'/zh-TW/users/42-fixture');assert.equal(e.details.challengePage,false);assert.equal(e.details.challengeHeader,false);
  assert.ok(!JSON.stringify(e.details).includes('fixture-session'));assert.ok(!JSON.stringify(e.details).includes('private fixture'));return true;
 });assert.equal(requests.length,2);
});
test('身份導覽不能把外站帳號連結當成本站 canonical profile',async()=>{
 const web=new WebClient({load:async()=> 'fixture-session'},{fetcher:async()=>new Response(account.replace('href="/zh-TW/users/42-fixture"','href="https://evil.test/zh-TW/users/42-fixture"'))});
 await assert.rejects(()=>web.verify(),{code:'not_authenticated'});
});
