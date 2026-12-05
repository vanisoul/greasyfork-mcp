import test from 'node:test';
import assert from 'node:assert/strict';
import { challenge, WebClient } from '../src/http.js';
import { readFile } from 'node:fs/promises';

const backgroundScript=`<script src="/cdn-cgi/challenge-platform/scripts/jsd/main.js"></script><script>window.fixture='cf-chl-background';</script>`;
const login=`<!doctype html><html><head><title>登入 Greasy Fork</title></head><body><form action="/zh-TW/users/sign_in"><input name="user[email]"><input type="password" name="user[password]"></form>${backgroundScript}</body></html>`;
const account=`<!doctype html><html><head><title>編輯帳號</title></head><body><div id="nav-user-info"><a href="/zh-TW/users/42-fixture">fixture</a></div><form><input name="user[name]" value="fixture"></form>${backgroundScript}</body></html>`;
const store={load:async()=>undefined};

test('正常登入／帳號頁含 Cloudflare 背景 script，不是阻擋頁',()=>{
  assert.equal(challenge(login),false);assert.equal(challenge(account),false);
});
test('說明、code、註解、hidden 與 scripts 引用 challenge 字詞，不是實際驗證頁',()=>{
  const html=`<title>Fixture script - Greasy Fork</title><body><!-- challenge-platform verify you are human --><script>const x='<form id="challenge-form">';</script><style>.challenge-platform {color:red}</style><main><h1>Fixture</h1><div id="script-content"><h2>Verify you are human</h2><p>challenge-platform cf-chl-</p></div><pre>&lt;form id="challenge-form"&gt;</pre><textarea>verify you are human</textarea><div hidden>verify you are human</div></main></body>`;
  assert.equal(challenge(html),false);
  assert.equal(challenge(JSON.stringify({code:'<title>Just a moment...</title>'})),false);
  assert.equal(challenge('// ==UserScript==\nconst code="<form id=\\"challenge-form\\">";'),false);
  assert.equal(challenge('<title>登入 Greasy Fork</title><div hidden><form id="challenge-form"></form></div>'),false);
});
test('真正 HTTP 200 challenge：title、驗證表單、主要驗證標題皆須停止',()=>{
  for(const html of [
    '<title>Just a moment...</title><script src="/cdn-cgi/challenge-platform/foo.js"></script>',
    '<title>Attention Required! | Cloudflare</title>',
    '<title>Security verification</title><form id="challenge-form" action="/cdn-cgi/challenge-platform/verify"></form>',
    '<title>Security verification</title><main><h1>Verify you are human</h1></main>',
    '<div id="cf-challenge-running">Checking your browser</div>',
  ])assert.equal(challenge(html),true,html);
});
test('WebClient 對正常背景 script 回傳正常結果，登入仍需帳號證據，不因 HTTP 200 宣稱登入',async()=>{
  let sentUA;
  const web=new WebClient(store,{fetcher:async(_url,options)=>{sentUA=options.headers['User-Agent'];return new Response(login,{headers:{'Content-Type':'text/html'}});}});
  assert.equal((await web.request('/zh-TW/users/sign_in',{anonymous:true})).status,200);
  await assert.rejects(()=>web.verify('fixture-cookie'),{code:'not_authenticated'});
  const pkg=JSON.parse(await readFile(new URL('../package.json',import.meta.url),'utf8'));assert.equal(sentUA,`greasyfork-mcp/${pkg.version}`);
  const authenticated=new WebClient(store,{fetcher:async()=>new Response(account,{headers:{'Content-Type':'text/html'}})});
  assert.deepEqual((await authenticated.verify('fixture-cookie')).id,42);
});
test('Cloudflare cf-mitigated: challenge header 即使正文不含關鍵字也停止',async()=>{
  const web=new WebClient(store,{fetcher:async()=>new Response('<p>Security check</p>',{headers:{'cf-mitigated':'challenge','Content-Type':'text/html'}})});
  await assert.rejects(()=>web.request('/',{anonymous:true}),{code:'site_blocked'});
});
test('HTTP 403／429 或真正 HTTP 200 驗證頁均停止，不重試；錯誤不含憑證',async()=>{
  for(const status of [200,403,429]){
    let calls=0;const web=new WebClient(store,{fetcher:async()=>{calls++;return new Response(status===200?'<title>Just a moment...</title>':login,{status,headers:{'Content-Type':'text/html'}});}});
    await assert.rejects(()=>web.verify('fixture-cookie'),e=>e.code==='site_blocked'&&e.details.httpStatus===status&&!e.message.includes('fixture-cookie'));assert.equal(calls,1);
  }
});
