import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { pairingRequest, checkPairingReceiver } from '../src/login.js';
import { SITE } from '../src/session.js';
import { safeError } from '../src/errors.js';

async function site(t,handler) {
  const server=createServer(handler);await new Promise(r=>server.listen(0,'127.0.0.1',r));
  t.after(()=>{server.closeAllConnections();server.close();});return server.address().port;
}
const ticket={port:49123,nonce:'fixture-nonce-not-for-logs',expiresAt:new Date(Date.now()+300_000).toISOString()};
test('配對 HTTP authority 與連線埠分離，同機和轉送皆不送 Origin',async t=>{
  const port=await site(t,(req,res)=>{
    assert.equal(req.headers.host,`127.0.0.1:${ticket.port}`);assert.equal(req.headers.origin,undefined);
    assert.equal(req.headers['x-greasyfork-pairing-nonce'],ticket.nonce);res.end(JSON.stringify({serverUrl:SITE,expiresAt:ticket.expiresAt}));
  });
  const response=await pairingRequest(port,ticket,'/pairing',{signal:AbortSignal.timeout(1000)});
  assert.doesNotThrow(()=>checkPairingReceiver(response,ticket));
});
test('拒絕回應診斷只含 HTTP status／分類，不回傳 nonce、Cookie 或伺服器錯誤內文',()=>{
  for(const status of [403,410,409,500,302]) {
    let error;try{checkPairingReceiver({status,data:{error:'private-fixture-cookie '+ticket.nonce}},ticket);}catch(e){error=e;}
    const result=safeError(error);assert.equal(result.code,'receiver_mismatch');assert.equal(result.httpStatus,status);
    assert.equal(JSON.stringify(result).includes(ticket.nonce),false);assert.equal(JSON.stringify(result).includes('private-fixture-cookie'),false);
  }
  assert.throws(()=>checkPairingReceiver({status:200,data:{serverUrl:'https://evil.test',expiresAt:ticket.expiresAt}},ticket),e=>e.details.reason==='ticket_binding_mismatch');
});
test('配對不跟隨 redirect、不解析超大回應、不將非 JSON 回應內容輸出',async t=>{
  let redirected=0;
  const target=await site(t,(_req,res)=>{redirected++;res.end('{}');});
  const port=await site(t,(req,res)=>{
    if(req.url==='/pairing'){res.writeHead(302,{Location:`http://127.0.0.1:${target}/`});return res.end('{}');}
    res.end('private-fixture-cookie');
  });
  const response=await pairingRequest(port,ticket,'/pairing',{signal:AbortSignal.timeout(1000)});
  assert.equal(response.status,302);assert.equal(redirected,0);
  await assert.rejects(()=>pairingRequest(port,ticket,'/callback',{signal:AbortSignal.timeout(1000),body:{fixture:true}}),e=>e.code==='receiver_invalid_response'&&!e.message.includes('private-fixture-cookie'));
  const big=await site(t,(_req,res)=>res.end('x'.repeat(20_000)));
  await assert.rejects(()=>pairingRequest(big,ticket,'/pairing',{signal:AbortSignal.timeout(1000)}),{code:'receiver_invalid_response'});
});
