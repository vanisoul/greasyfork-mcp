import { createServer } from 'node:http';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { SITE, validCookie } from './session.js';
import { fail } from './errors.js';
export const TTL = 300_000;
export const encodeTicket = t => Buffer.from(JSON.stringify(t)).toString('base64url');
export function decodeTicket(code) {
  try {
    if (!/^[\w-]{1,2048}$/.test(code)) throw 0;
    const t = JSON.parse(Buffer.from(code, 'base64url'));
    if (t.version !== 1 || t.serverUrl !== SITE || !Number.isInteger(t.port) || t.port < 1024 || t.port > 65535 || !/^[\w-]{43}$/.test(t.nonce) || !Number.isFinite(Date.parse(t.expiresAt)) || Date.parse(t.expiresAt) <= Date.now() || Date.parse(t.expiresAt) > Date.now() + TTL + 5000) throw 0;
    return t;
  } catch { fail('invalid_ticket', '配對碼無效或已過期。'); }
}
function reply(res, status, data) {
  if (res.destroyed || res.writableEnded) return;
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Content-Type-Options':'nosniff', Connection:'close' }); res.end(JSON.stringify(data));
}
export class PairingService {
  constructor(api, store, ttl = TTL) { this.api = api; this.store = store; this.ttl = ttl; }
  async start() {
    if (this.starting) return this.starting;
    if (this.round?.state === 'waiting') return this.round.ticket;
    this.starting = this.open();
    try { return await this.starting; } finally { this.starting = undefined; }
  }
  async open() {
    await this.stop();
    const server = createServer({ headersTimeout: 5000, requestTimeout: 10_000, maxHeaderSize: 4096 });
    server.maxConnections = 8; server.setTimeout(12_000, socket => socket.destroy());
    await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
    const ticket = { version:1, serverUrl: SITE, port: server.address().port, nonce: randomBytes(32).toString('base64url'), expiresAt: new Date(Date.now()+this.ttl).toISOString() };
    const round = { server, ticket, state: 'waiting' }; this.round = round;
    server.on('request', (req, res) => { this.handle(round, req, res).catch(() => reply(res,400,{ error:'登入交接失敗。' })); });
    round.timer = setTimeout(() => this.finish(round, 'expired', true), this.ttl); round.timer.unref();
    return ticket;
  }
  finish(r, state, force = false) { r.state = state; clearTimeout(r.timer); r.server.close(); if(force) r.server.closeAllConnections(); }
  async handle(r, req, res) {
    const actual = Buffer.from(typeof req.headers['x-greasyfork-pairing-nonce'] === 'string' ? req.headers['x-greasyfork-pairing-nonce'] : '');
    const expected = Buffer.from(r.ticket.nonce);
    if (req.headers.origin !== undefined || req.headers.host !== `127.0.0.1:${r.ticket.port}` || actual.length !== expected.length || !timingSafeEqual(actual, expected)) return reply(res,403,{ error:'拒絕此來源或 nonce。' });
    if (Date.now() >= Date.parse(r.ticket.expiresAt) || !['waiting','verifying'].includes(r.state)) return reply(res,410,{ error:'配對已失效。' });
    if(req.method === 'GET' && req.url === '/pairing') return reply(res,200,{ serverUrl: SITE, expiresAt:r.ticket.expiresAt });
    if(req.method !== 'POST' || req.url !== '/callback') return reply(res,404,{});
    if(r.state !== 'waiting') return reply(res,409,{});
    if(req.headers['content-type']?.split(';')[0] !== 'application/json') return reply(res,415,{});
    r.state = 'verifying';
    r.attempt = (async () => {
      try {
        const chunks = []; let bytes=0;
        for await(const chunk of req) { bytes += chunk.length; if(bytes > 12_000) throw 0; chunks.push(chunk); }
        const data = JSON.parse(Buffer.concat(chunks));
        if(data.serverUrl !== SITE) throw 0;
        validCookie(data.cookie);
        const user = await this.api.verify(data.cookie);
        if(r.state !== 'verifying' || Date.now() >= Date.parse(r.ticket.expiresAt)) return reply(res,410,{});
        r.state = 'saving'; clearTimeout(r.timer);
        await this.store.save(data.cookie);
        reply(res,200,{ authenticated:true, user }); this.finish(r,'authenticated');
      } catch { reply(res,401,{ error:'Cookie 驗證或保存失敗，請重新配對。' }); this.finish(r,'failed'); }
    })();
    await r.attempt;
  }
  async stop() {
    const r = this.round; if(!r) return;
    if(r.state === 'saving') { await r.attempt; return; }
    this.finish(r,'cancelled',true); await r.attempt;
  }
  get status() { return { state:this.round?.state ?? 'idle', expiresAt:this.round?.ticket.expiresAt }; }
}
