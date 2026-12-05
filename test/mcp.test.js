import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp,rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { fakeSite,CODE } from './fixtures.js';
const decode=r=>{assert.equal(r.isError,undefined,JSON.stringify(r));return r.structuredContent??JSON.parse(r.content[0].text);};
test('MCP client → 真實 stdio 子程序 → 本機 HTTP 假站：登入交接、讀取、預覽、寫入、讀回與登出',async t=>{
  const {origin,state}=await fakeSite(t);const root=await mkdtemp(join(tmpdir(),'gf-mcp-'));t.after(()=>rm(root,{recursive:true,force:true}));
  const transport=new StdioClientTransport({command:process.execPath,args:['test/stdio-fixture.js'],env:{...process.env,FIXTURE_ORIGIN:origin,FIXTURE_STORE:root},stderr:'pipe'});
  let stderr='';transport.stderr?.on('data',b=>stderr+=b);
  const client=new Client({name:'greasyfork-integration',version:'1.0.0'});await client.connect(transport);t.after(()=>client.close());
  const call=async(name,args={})=>decode(await client.callTool({name:'greasyfork_'+name,arguments:args}));
  const tools=(await client.listTools()).tools;assert.equal(tools.length,27);
  for(const tool of tools){assert.equal(typeof tool.annotations.readOnlyHint,'boolean');assert.equal(typeof tool.annotations.destructiveHint,'boolean');}
  assert.equal(tools.find(t=>t.name==='greasyfork_execute').annotations.idempotentHint,false);
  assert.equal((await call('auth_status')).authenticated,false);
  const blocked=await client.callTool({name:'greasyfork_prepare_delete',arguments:{scriptId:999,mode:'keep'}});assert.equal(blocked.isError,true);assert.equal(state.posts.length,0);
  const login=await call('login',{sshTarget:'home-dev'});assert.match(login.command,/--ssh home-dev --ticket/);
  const ticket=JSON.parse(Buffer.from(login.command.split('--ticket ')[1],'base64url'));const response=await fetch(`http://127.0.0.1:${ticket.port}/callback`,{method:'POST',headers:{'Content-Type':'application/json','X-Greasyfork-Pairing-Nonce':ticket.nonce},body:JSON.stringify({serverUrl:'https://greasyfork.org',cookie:'fixture-session'})});assert.equal(response.status,200);
  assert.equal((await call('auth_status')).authenticated,true);assert.equal((await call('current_user')).name,'fixture');
  const own=await call('list_scripts',{mine:true,q:'ANIHK'});assert.equal(own.filterScope,'current_page');assert.deepEqual(own.scripts.map(s=>s.id),[999]);assert.equal(own.url,origin+'/zh-TW/users/42-fixture');
  assert.ok(state.requests.some(r=>r.url==='/zh-TW/users/42-fixture'));assert.ok(!state.requests.some(r=>r.url.startsWith('/zh-TW/users/42?')));
  assert.equal((await call('source',{scriptId:999})).code,CODE);await call('script_details',{scriptId:999});await call('versions',{scriptId:999});await call('description',{scriptId:999});await call('admin_settings',{scriptId:999});
  let plan=await call('prepare_description',{scriptId:999,markdown:'新摘要與原始碼連結'});assert.equal(state.posts.length,0);
  let result=await call('execute',{planHandle:plan.planHandle,confirmation:plan.confirmation});assert.equal(result.state,'verified');assert.equal(state.code,CODE);
  plan=await call('prepare_sync',{scriptId:999,source:'https://example.test/new.js',syncType:'manual'});assert.equal((await call('execute',{planHandle:plan.planHandle,confirmation:plan.confirmation})).state,'verified');
  plan=await call('prepare_delete',{scriptId:999,mode:'keep'});await call('execute',{planHandle:plan.planHandle,confirmation:plan.confirmation});assert.equal((await call('deletion_status',{scriptId:999})).restorable,true);
  plan=await call('prepare_restore',{scriptId:999});await call('execute',{planHandle:plan.planHandle,confirmation:plan.confirmation});assert.equal(state.deleted,false);
  plan=await call('prepare_webhook',{operation:'generate'});await call('execute_webhook',{planHandle:plan.planHandle,confirmation:plan.confirmation});const status=await call('webhook_status');assert.equal(status.hasSecret,true);assert.equal(JSON.stringify(status).includes(state.secret),false);
  await call('webhook_credentials');await call('logout');assert.equal((await call('auth_status')).authenticated,false);
  assert.equal(stderr.includes('fixture-session'),false);assert.equal(stderr.includes(state.secret),false);
});

test('正式 CLI 的 stdio stdout 僅傳送 MCP protocol；唯讀工具與 schema 可用',async t=>{
  const root=await mkdtemp(join(tmpdir(),'gf-cli-'));t.after(()=>rm(root,{recursive:true,force:true}));
  const client=new Client({name:'cli-test',version:'1.0.0'});await client.connect(new StdioClientTransport({command:process.execPath,args:['src/cli.js'],env:{...process.env,GREASYFORK_MCP_DATA_DIR:root},stderr:'pipe'}));t.after(()=>client.close());
  assert.equal((await client.listTools()).tools.length,27);
  assert.equal(decode(await client.callTool({name:'greasyfork_auth_status',arguments:{}})).authenticated,false);
});
