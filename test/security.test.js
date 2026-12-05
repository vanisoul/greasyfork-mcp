import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp,rm,writeFile,readFile,chmod,symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join,delimiter } from 'node:path';
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { SessionStore } from '../src/session.js';
import { WebClient,formOf,documentOf } from '../src/http.js';
import { browserCookie } from '../src/login.js';
import { encodeTicket } from '../src/pairing.js';

test('匿名 API／update host 可讀但絕不送 Cookie，其餘 URL／redirect 拒絕',async()=>{
  const calls=[];const web=new WebClient({load:async()=>{throw Error('不應讀取 secret');}},{fetcher:async(url,options)=>{calls.push({url:url.href,headers:options.headers});return url.hostname==='greasyfork.org'?new Response('',{status:302,headers:{location:'https://api.greasyfork.org/zh-TW/scripts/999.json'}}):new Response('{"id":999}');}});
  const r=await web.request('/zh-TW/scripts/999.json',{anonymous:true});assert.equal(JSON.parse(r.text).id,999);assert.equal(calls.length,2);assert.ok(calls.every(c=>!c.headers.Cookie));
  await web.request('https://update.greasyfork.org/scripts/999/123/script.meta.js',{anonymous:true});
  await assert.rejects(()=>web.request('https://evil.test/script.js',{anonymous:true}),{code:'unsafe_redirect'});
  await assert.rejects(()=>web.request('https://api.greasyfork.org/anything',{anonymous:true}),{code:'unsafe_redirect'});
  await assert.rejects(()=>web.request('https://api.greasyfork.org/zh-TW/scripts/999.json',{cookie:'fixture-session'}),{code:'unsafe_redirect'});
});
test('沒有 CSRF、跨來源表單、 disabled controls、未勾選 checkbox',()=>{
  const p=html=>({url:'https://greasyfork.org/zh-TW/scripts/999/admin',document:()=>documentOf(html,'https://greasyfork.org')});
  assert.throws(()=>formOf(p('<form method="post"><input name="x" value="y"></form>'),()=>true),{code:'missing_csrf'});
  const form=formOf(p('<form method="post"><input name="authenticity_token" value="fixture"><input name="a" value="hidden"><fieldset disabled><input name="disabled" value="1"></fieldset><input type="checkbox" name="no" value="1"><input type="checkbox" name="yes" value="1" checked></form>'),()=>true);
  assert.equal(form.data.has('disabled'),false);assert.equal(form.data.has('no'),false);assert.equal(form.data.get('yes'),'1');
});
test('讀取憑證拒絕過寬權限、symbolic link 與 Cookie 注入',async t=>{
  const root=await mkdtemp(join(tmpdir(),'gf-permissions-'));t.after(()=>rm(root,{recursive:true,force:true}));const store=new SessionStore(root);
  await assert.rejects(()=>store.save('secret\r\nInjected: bad'),{code:'invalid_cookie'});
  await store.save('fixture-session');await chmod(store.path,0o644);await assert.rejects(()=>store.load(),{code:'unsafe_store'});
  await store.clear();const external=join(root,'external');await writeFile(external,'{"cookie":"fixture-session"}',{mode:0o600});await symlink(external,store.path);await assert.rejects(()=>store.load(),{code:'unsafe_store'});
});
test('可見瀏覽器遇 challenge 停止並清理，不處理驗證；取消 launch 後也清理',async()=>{
  let closed=0;const browser={isConnected:()=>true,close:async()=>{closed++;},newContext:async()=>({newPage:async()=>({goto:async()=>{},url:()=> 'https://greasyfork.org/zh-TW/users/sign_in',content:async()=>'<title>Just a moment...</title>'})})};
  await assert.rejects(()=>browserCookie(new AbortController().signal,Date.now()+1000,async()=>browser),{code:'site_blocked'});assert.equal(closed,1);
  const c=new AbortController();await assert.rejects(()=>browserCookie(c.signal,Date.now()+1000,async()=>{c.abort();return browser;}),{code:'browser_login_failed'});assert.equal(closed,2);
});
test('SSH 小幫手取消後終止已啟動的 SSH 子程序、不洩漏 cookie',{timeout:20_000},async t=>{
  const root=await mkdtemp(join(tmpdir(),'gf-ssh-'));t.after(()=>rm(root,{recursive:true,force:true}));const marker=join(root,'terminated');const started=join(root,'started');
  const fake=join(root,'ssh');await writeFile(fake,`#!${process.execPath}\nconst fs = require('node:fs');\nprocess.on('SIGTERM',()=>{fs.writeFileSync(${JSON.stringify(marker)},'terminated');process.exit();});\nfs.writeFileSync(${JSON.stringify(started)},'started');\nsetInterval(()=>{},1000);\n`,{mode:0o700});
  const ticket=encodeTicket({version:1,serverUrl:'https://greasyfork.org',port:65534,nonce:'a'.repeat(43),expiresAt:new Date(Date.now()+60_000).toISOString()});
  const child=spawn(process.execPath,['src/cli.js','login','--ssh','fixture-host','--ticket',ticket],{env:{...process.env,PATH:root+delimiter+process.env.PATH},stdio:['ignore','pipe','pipe']});
  t.after(()=>{if(child.exitCode===null)child.kill('SIGKILL');});let stdout='',stderr='';child.stdout.on('data',b=>stdout+=b);child.stderr.on('data',b=>stderr+=b);
  const exited=new Promise(r=>child.once('exit',r));
  let ready=false;
  for(let i=0;i<200;i++) {
    try {await readFile(started);ready=true;break;}catch{}
    if(child.exitCode!==null)break;
    await sleep(50);
  }
  assert.equal(ready,true,'SSH 測試替身必須先完成啟動');
  child.kill('SIGTERM');
  const timer=setTimeout(()=>child.kill('SIGKILL'),5000);const code=await exited;clearTimeout(timer);
  assert.equal(code,1);assert.equal(stdout,'');assert.equal(await readFile(marker,'utf8'),'terminated');assert.equal(stderr.includes('_greasyfork_session'),false);
});
