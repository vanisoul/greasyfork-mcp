// 僅測試入口；正式 CLI 不接受假站環境變數。
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createApp } from '../src/server.js';
import { WebClient } from '../src/http.js';
import { SessionStore } from '../src/session.js';
const store=new SessionStore(process.env.FIXTURE_STORE);
const web=new WebClient(store,{origin:process.env.FIXTURE_ORIGIN});
const app=createApp({store,web});
process.stdin.once('end',()=>{void app.close();});
await app.server.connect(new StdioServerTransport());
