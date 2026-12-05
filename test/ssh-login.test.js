import test from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { writeFile } from 'node:fs/promises';
import { join, delimiter } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { PairingService, encodeTicket } from '../src/pairing.js';
import { SITE } from '../src/session.js';
import { sshFixture } from './ssh-fixture.js';
const exec=promisify(execFile);
function raw(port,ticket,{path='/pairing',method='GET',headers={},body}={}) {
  return new Promise((resolve,reject)=>{
    const req=request({hostname:'127.0.0.1',port,path,method,headers:{Host:`127.0.0.1:${ticket.port}`,'X-Greasyfork-Pairing-Nonce':ticket.nonce,...headers}},res=>{
      let text='';res.on('data',chunk=>text+=chunk);res.on('end',()=>resolve({status:res.statusCode,text}));
    });req.on('error',reject);req.end(body);
  });
}
function receiver(t) {
  const store={saved:undefined,async save(cookie){this.saved=cookie;}};
  const pairing=new PairingService({verify:async cookie=>{assert.equal(cookie,'ssh-fixture-only');return {id:42,name:'fixture'};}},store);
  t.after(()=>pairing.stop());return {store,pairing};
}

test('真實 OpenSSH CLI：不同本機／遠端埠完成接收端驗證才進入人工輸入', {timeout:20_000},async t=>{
  const ssh=await sshFixture(t);if(!ssh)return;
  const {store,pairing}=receiver(t);const ticket=await pairing.start();
  // 只包裝設定檔路徑，實際啟動系統 OpenSSH client 與隔離的 sshd，不模擬 TCP 轉送。
  const binary=await exec('sh',['-c','command -v ssh']);
  await writeFile(join(ssh.root,'ssh'),`#!${process.execPath}\nconst {spawn}=require('node:child_process');\nconst child=spawn(${JSON.stringify(binary.stdout.trim())},['-F',${JSON.stringify(ssh.clientConfig)},...process.argv.slice(2)],{stdio:'inherit'});\nprocess.on('SIGTERM',()=>child.kill('SIGTERM'));\nchild.on('exit',(code)=>process.exit(code??1));\n`,{mode:0o700});
  let failed;
  try {await exec(process.execPath,['src/cli.js','login','--ssh','fixture-host','--ticket',encodeTicket(ticket),'--manual-cookie'],{env:{...process.env,PATH:ssh.root+delimiter+process.env.PATH},timeout:12_000});}
  catch(e){failed=e;}
  assert.ok(failed,'測試未提供 TTY，應在接收端驗證成功後拒絕人工輸入。');
  assert.match(failed.stderr,/tty_required/);assert.doesNotMatch(failed.stderr,/receiver_mismatch/);
  assert.equal(store.saved,undefined);assert.equal(pairing.status.state,'waiting');
});

test('真實 OpenSSH：轉送前後埠不同；GET／callback 保留精確 Host／nonce／Origin 與單次使用', {timeout:20_000},async t=>{
  const ssh=await sshFixture(t);if(!ssh)return;
  const {store,pairing}=receiver(t);const ticket=await pairing.start();const port=await ssh.forward(ticket.port);
  assert.notEqual(port,ticket.port);
  // 先重現 0.1.0 的 URL Host，證明伺服器仍拒絕隨機本機埠，沒有放寬檢查。
  assert.equal((await raw(port,ticket,{headers:{Host:`127.0.0.1:${port}`}})).status,403);
  assert.equal((await raw(port,ticket,{headers:{Origin:'https://evil.test'}})).status,403);
  assert.equal((await raw(port,ticket,{headers:{'X-Greasyfork-Pairing-Nonce':'wrong-fixture'}})).status,403);
  const { pairingRequest }=await import('../src/login.js');
  const ready=await pairingRequest(port,ticket,'/pairing',{signal:AbortSignal.timeout(3000)});
  assert.equal(ready.status,200);assert.equal(ready.data.serverUrl,SITE);assert.equal(store.saved,undefined);
  const rejected=await raw(port,ticket,{path:'/callback',method:'POST',headers:{Host:`127.0.0.1:${port}`,'Content-Type':'application/json'},body:JSON.stringify({serverUrl:SITE,cookie:'ssh-fixture-only'})});
  assert.equal(rejected.status,403);assert.equal(store.saved,undefined);
  const result=await pairingRequest(port,ticket,'/callback',{signal:AbortSignal.timeout(3000),body:{serverUrl:SITE,cookie:'ssh-fixture-only'}});
  assert.equal(result.status,200);assert.equal(result.data.authenticated,true);assert.equal(store.saved,'ssh-fixture-only');
  await assert.rejects(()=>pairingRequest(port,ticket,'/callback',{signal:AbortSignal.timeout(1000),body:{serverUrl:SITE,cookie:'ssh-fixture-only'}}));
});
