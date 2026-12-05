import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { request } from 'node:http';
import { setTimeout as sleep } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright';
import { decodeTicket } from './pairing.js';
import { SITE, validCookie } from './session.js';
import { WebClient, challenge } from './http.js';
import { fail, SafeError } from './errors.js';

async function freePort() {
  const server=createServer();
  await new Promise((r,j)=>{server.once('error',j);server.listen(0,'127.0.0.1',r);});
  const port=server.address().port; await new Promise(r=>server.close(r)); return port;
}
/** TCP 連線到本機轉送埠，HTTP authority 維持票證接收端；不經 proxy、不跟隨導向。 */
export function pairingRequest(port, ticket, path, { signal, body } = {}) {
  if(!Number.isInteger(port) || port<1024 || port>65535 || !['/pairing','/callback'].includes(path)) fail('invalid_receiver','登入接收端參數無效。');
  const payload=body===undefined?undefined:JSON.stringify(body);
  return new Promise((resolve,reject)=>{
    const headers={Host:`127.0.0.1:${ticket.port}`,'X-Greasyfork-Pairing-Nonce':ticket.nonce,Accept:'application/json'};
    if(payload!==undefined) {headers['Content-Type']='application/json';headers['Content-Length']=Buffer.byteLength(payload);}
    const req=request({hostname:'127.0.0.1',port,path,method:payload===undefined?'GET':'POST',headers,signal,agent:false,maxHeaderSize:4096},res=>{
      const chunks=[];let bytes=0;
      res.on('error',reject);
      res.on('data',chunk=>{
        bytes+=chunk.length;
        if(bytes>16_384) {req.destroy(new SafeError('receiver_invalid_response','接收端回應過大，已停止登入交接；未輸出回應內容。'));return;}
        chunks.push(chunk);
      });
      res.on('end',()=>{
        let data;
        try {data=JSON.parse(Buffer.concat(chunks).toString('utf8'));}
        catch {return reject(new SafeError('receiver_invalid_response','接收端未回傳有效 JSON，已停止登入交接；未輸出回應內容。',{httpStatus:res.statusCode}));}
        resolve({status:res.statusCode,data});
      });
    });
    req.on('error',reject);req.end(payload);
  });
}
export function checkPairingReceiver(response,ticket) {
  if(response.status!==200) fail('receiver_mismatch',response.status===403?'接收端拒絕 Host／nonce／Origin 驗證（HTTP 403）；未交接 Cookie。請使用 0.1.1 以上的小幫手、確認 SSH 目標並重新取得票證。':`接收端回覆 HTTP ${response.status}；未交接 Cookie。請確認 MCP 與票證仍有效。`,{httpStatus:response.status,reason:'receiver_rejected'});
  if(response.data?.serverUrl!==SITE || response.data?.expiresAt!==ticket.expiresAt) fail('receiver_mismatch','接收端站台或有效期限與票證不符；未交接 Cookie。請確認 SSH 目標與 MCP 是否為同一個接收端。',{reason:'ticket_binding_mismatch'});
}
export async function browserCookie(signal, deadline, launch = () => chromium.launch({headless:false})) {
  let browser;
  const abort=()=>{void browser?.close().catch(()=>{});}; signal.addEventListener('abort',abort,{once:true});
  try {
    signal.throwIfAborted(); browser=await launch(); signal.throwIfAborted();
    const context=await browser.newContext(); const page=await context.newPage();
    await page.goto(SITE+'/zh-TW/users/sign_in',{waitUntil:'domcontentloaded',timeout:30_000});
    const api=new WebClient({load:async()=>undefined});
    while(!signal.aborted && browser.isConnected() && Date.now()<deadline) {
      if (new URL(page.url()).origin === SITE && challenge(await page.content())) fail('site_blocked','遇到網站機器人驗證，已停止。可改用自己一般瀏覽器登入後的人工 Cookie 交接，不保證遠端可用。');
      const cookie=(await context.cookies(SITE)).find(c=>c.name==='_greasyfork_session')?.value;
      if(cookie) {
        try { await api.verify(cookie); return cookie; }
        catch(e) { if(e.code !== 'not_authenticated') throw e; }
      }
      await sleep(1000,undefined,{signal});
    }
    fail('login_timeout','瀏覽器登入已取消或逾時。');
  } catch(error) {
    if(error instanceof SafeError) throw error;
    fail('browser_login_failed',signal.aborted?'瀏覽器登入已取消。':'瀏覽器登入失敗；請在本機安裝 Chromium 並確認有圖形桌面，或重新配對後改用 --manual-cookie。');
  } finally { signal.removeEventListener('abort',abort); await browser?.close().catch(()=>{}); }
}
async function hiddenCookie(signal) {
  if(!process.stdin.isTTY || !process.stdin.setRawMode) fail('tty_required','人工 Cookie 交接必須在本機互動式終端機執行。');
  process.stderr.write('請在自己的瀏覽器登入 https://greasyfork.org，再從開發者工具複製 _greasyfork_session 的值。\n請勿貼到 MCP 對話。此處輸入不回顯：');
  return new Promise((resolve,reject)=>{
    let value=''; const input=process.stdin;
    const cleanup=()=>{input.off('data',data);signal.removeEventListener('abort',abort);input.setRawMode(false);input.pause();process.stderr.write('\n');};
    const abort=()=>{cleanup();reject(new Error('登入已取消。'));};
    const data=chunk=>{
      for(const c of chunk.toString()) {
        if(c==='\u0003') return abort();
        if(c==='\r'||c==='\n') {cleanup();try{resolve(validCookie(value));}catch(e){reject(e);}return;}
        if(c==='\u007f') value=value.slice(0,-1); else if(c>=' '&&c<='~'&&value.length<8192) value+=c;
      }
    };
    signal.addEventListener('abort',abort,{once:true});input.setRawMode(true);input.resume();input.on('data',data);
    if(signal.aborted) abort();
  });
}
export async function login(args) {
  const {values}=parseArgs({args, options:{ssh:{type:'string'},ticket:{type:'string'},'manual-cookie':{type:'boolean'}}});
  if(values.ssh && !/^[A-Za-z0-9_][A-Za-z0-9_.@-]{0,254}$/.test(values.ssh)) fail('invalid_ssh','SSH alias 格式無效。');
  const ticket=decodeTicket(values.ticket); const controller=new AbortController(); const {signal}=controller;
  const abort=()=>controller.abort(); process.once('SIGINT',abort);process.once('SIGTERM',abort);
  const timer=setTimeout(abort,Date.parse(ticket.expiresAt)-Date.now());timer.unref();
  let ssh;
  try {
    let port=ticket.port;
    if(values.ssh) {
      port=await freePort();
      ssh=spawn('ssh',['-N','-T','-o','ExitOnForwardFailure=yes','-o','ConnectTimeout=20','-o','ServerAliveInterval=15','-o','ServerAliveCountMax=2','-o','ControlMaster=no','-o','ControlPath=none','-o','ForkAfterAuthentication=no','-L',`127.0.0.1:${port}:127.0.0.1:${ticket.port}`,'--',values.ssh],{shell:false,stdio:'inherit'});
      ssh.once('error',abort);ssh.once('exit',abort);
    }
    let ready=false;
    while(!signal.aborted && !ready) {
      const r=await pairingRequest(port,ticket,'/pairing',{signal:AbortSignal.any([signal,AbortSignal.timeout(2000)])}).catch(error=>{if(error instanceof SafeError)throw error;return undefined;});
      if(r) {checkPairingReceiver(r,ticket);ready=true;}
      else await sleep(500,undefined,{signal});
    }
    signal.throwIfAborted();
    const cookie=values['manual-cookie'] ? await hiddenCookie(signal) : await browserCookie(signal,Date.parse(ticket.expiresAt));
    // 人工交接也在本機驗證；遠端會再次驗證，不轉送 Cloudflare/身份提供者 Cookie。
    const api=new WebClient({load:async()=>undefined}); await api.verify(cookie);
    const r=await pairingRequest(port,ticket,'/callback',{body:{serverUrl:SITE,cookie},signal:AbortSignal.any([signal,AbortSignal.timeout(25_000)])});
    if(r.status!==200 || r.data?.authenticated!==true) fail('handoff_failed',`遠端未確認登入交接成功（HTTP ${r.status}）；請重新取得票證，無法保證本機 Session 可在遠端使用。`,{httpStatus:r.status});
    console.error('登入已安全交接，請回到 MCP 執行 greasyfork_auth_status。');
  } finally {
    clearTimeout(timer);controller.abort();process.removeListener('SIGINT',abort);process.removeListener('SIGTERM',abort);
    if(ssh && ssh.exitCode===null) { ssh.kill('SIGTERM'); await Promise.race([new Promise(r=>ssh.once('exit',r)),sleep(2000)]); if(ssh.exitCode===null) ssh.kill('SIGKILL'); }
  }
}
