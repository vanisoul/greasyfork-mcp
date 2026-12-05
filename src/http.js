import { JSDOM } from 'jsdom';
import { SITE, validCookie } from './session.js';
import { fail, SafeError } from './errors.js';
import { PACKAGE_NAME, VERSION } from './package-info.js';

export function documentOf(html, url = SITE) {
  const dom = new JSDOM(html, { url }); // 不執行 scripts、不下載 resources。
  return dom.window.document;
}
export function challenge(html) {
  // 背景 JavaScript Detections 也會載入 challenge-platform；資源名稱不是阻擋證據。
  if(!/^\s*</.test(html) || !/<(?:!doctype\s+html|html|head|body|title|form|div|main|h[1-6])\b/i.test(html)) return false;
  const dom=new JSDOM(html);
  try {
    const doc=dom.window.document;
    if(/^(?:Just a moment(?:\s|[.!…]|$)|Attention Required(?:\s|[!|]|$))/i.test(doc.title.trim())) return true;
    // 排除非畫面內容與使用者貼上的程式碼／說明，避免把引述誤認為驗證畫面。
    for(const node of doc.querySelectorAll('script, style, template, pre, code, textarea, #script-content, [hidden], [aria-hidden="true"]')) node.remove();
    const visible=node=>{for(let parent=node;parent;parent=parent.parentElement)if(/display\s*:\s*none|visibility\s*:\s*hidden/i.test(parent.getAttribute('style')??''))return false;return true;};
    const controls=doc.querySelectorAll('#challenge-form, #cf-challenge-running, #challenge-running, form[action*="/cdn-cgi/challenge-platform/"]');
    if([...controls].some(visible)) return true;
    return [...doc.querySelectorAll('h1, h2, [role="heading"]')].some(node=>visible(node)&&/^(?:verify (?:that )?you are human|verifying (?:you are human|your (?:browser|connection))|checking your browser|確認您是(?:真人|人類)|驗證您是(?:真人|人類))(?:\s|[.!。！…]|$)/i.test(node.textContent.trim()));
  } finally {dom.window.close();}
}
export class WebClient {
  constructor(store, { origin = SITE, fetcher = fetch, timeout = 20_000 } = {}) {
    const url = new URL(origin);
    if (origin !== SITE && !(url.protocol === 'http:' && url.hostname === '127.0.0.1')) fail('unsafe_origin', '僅允許 Greasy Fork 或本機假站。');
    this.origin = url.origin; this.store = store; this.fetcher = fetcher; this.timeout = timeout;
  }
  async request(path, { method = 'GET', body, cookie, anonymous = false } = {}) {
    let url = new URL(path, this.origin);
    let secret = anonymous ? undefined : cookie ?? await this.store.load();
    if (secret) validCookie(secret);
    const write = method !== 'GET';
    const initialSecret = secret;
    const persistCookie = !anonymous && cookie === undefined && !!secret;
    const allowed = target => target.origin === this.origin || (anonymous && !write && this.origin === SITE && ((target.origin === 'https://update.greasyfork.org' && /^\/scripts\/\d+(?:\/|\.)/.test(target.pathname)) || (target.origin === 'https://api.greasyfork.org' && /^\/zh-TW\/(?:scripts|users)(?:[/.]|$)/.test(target.pathname))));
    for (let n = 0; n < 6; n++) {
      if (!allowed(url) || url.username || url.password) fail('unsafe_redirect', '已阻擋跨來源請求，未傳送 Cookie。');
      const headers = { Accept: url.pathname.endsWith('.json')?'application/json':'text/html', 'User-Agent': `${PACKAGE_NAME}/${VERSION}` };
      if (secret) headers.Cookie = `_greasyfork_session=${secret}`;
      if (method !== 'GET') { headers.Origin = this.origin; headers.Referer = this.origin + '/'; }
      if (body) headers['Content-Type'] = 'application/x-www-form-urlencoded';
      let response;
      try { response = await this.fetcher(url, { method, body, headers, redirect: 'manual', signal: AbortSignal.timeout(this.timeout) }); }
      catch { fail(write ? 'unknown' : 'network_error', write ? '寫入結果未知；請先讀回狀態，不可直接重送。' : '網站連線失敗或逾時。'); }
      if (!anonymous && url.origin === this.origin) {
        for (const header of response.headers.getSetCookie?.() ?? []) {
          const value = header.match(/^_greasyfork_session=([^;]+)/)?.[1];
          if (value) secret = validCookie(value);
        }
      }
      if ([301, 302, 303, 307, 308].includes(response.status)) {
        const location = response.headers.get('location');
        if (!location) fail('invalid_redirect', '網站導向缺少目標。');
        const next = new URL(location, url);
        if (!allowed(next) || next.username || next.password) fail('unsafe_redirect', '已阻擋跨來源導向，未傳送 Cookie。', { outcome: write ? 'unknown' : 'rejected' });
        if (method !== 'GET' && [307, 308].includes(response.status)) fail('unknown', '網站要求重送寫入，已停止；請先讀回狀態。');
        url = next; method = 'GET'; body = undefined; continue;
      }
      let text;
      try {
        const chunks = []; let bytes = 0;
        for await (const chunk of response.body ?? []) { bytes += chunk.length; if(bytes > 5_000_000) { await response.body?.cancel().catch(() => {}); fail('response_too_large', '網站回應過大。'); } chunks.push(chunk); }
        text = Buffer.concat(chunks).toString('utf8');
      } catch(e) { if(e instanceof SafeError) throw e; fail(write ? 'unknown' : 'network_error', '讀取回應失敗；寫入可能已完成，請先讀回。'); }
      const challengeHeader=response.headers.get('cf-mitigated')==='challenge';
      const challengePage=challenge(text);
      if ([403, 429].includes(response.status) || challengeHeader || challengePage) {
        const responseKind=challengeHeader||challengePage?'challenge':response.status===429?'rate_limited':'forbidden';
        // 只回傳已知分類與數字路徑／slug；不包含 Cookie、token、原始 HTML、query 或任意回應標頭。
        const responsePath=/^\/zh-TW\/(?:users|scripts)\/(?:[0-9]+(?:-[^/?#]+)?(?:\/(?:admin|delete|versions(?:\/new)?))?|edit|webhook-info)$/.test(url.pathname)?url.pathname:'[其他站台路徑]';
        fail('site_blocked',responseKind==='challenge'?'網站回傳驗證頁，已停止，不嘗試繞過。':responseKind==='rate_limited'?'網站回傳 HTTP 429，已停止，不自動重試。':'網站回傳 HTTP 403，原因尚未確定；已停止，不自動重試或變更標頭繞過。',{httpStatus:response.status,outcome:write?'unknown':'rejected',responseKind,responsePath,challengeHeader,challengePage});
      }
      if (response.status === 401) fail('not_authenticated', 'Session 已失效，請重新登入。');
      if (!response.ok && ![404, 410, 422].includes(response.status)) fail(write ? 'unknown' : 'http_error', '網站拒絕操作；請讀回確認狀態。', { httpStatus: response.status });
      if (persistCookie && secret !== initialSecret) {
        try { await this.store.save(secret); }
        catch { fail(write?'unknown':'session_save_failed','網站已回應，但更新 Session 保存失敗；請先檢查狀態。'); }
      }
      return { text, url: url.href, status: response.status, document: () => documentOf(text, url.href) };
    }
    fail('redirect_limit', '網站導向次數過多。');
  }
  async verify(cookie) {
    if (!(cookie ?? await this.store.load())) fail('not_authenticated', '尚未登入，請先執行 greasyfork_login。');
    const page = await this.request('/zh-TW/users/edit', cookie === undefined ? {} : { cookie });
    const doc = page.document();
    const name = doc.querySelector('input[name="user[name]"]')?.value;
    const links = [...doc.querySelectorAll('#nav-user-info a[href], a.user-profile-link[href]')];
    const account = links.map(a => ({ name: a.textContent.trim(), url: new URL(a.href) })).filter(a=>a.url.origin===this.origin&&!a.url.username&&!a.url.password&&!a.url.search&&!a.url.hash).map(a=>({name:a.name,path:a.url.pathname})).find(a => /^\/zh-TW\/users\/\d+(?:-[^/]+)?$/.test(a.path) && a.name === name);
    if (page.status !== 200 || !name || !account || !doc.querySelector('form input[name="user[name]"]')) fail('not_authenticated', '無法驗證登入帳號；HTTP 200 不代表已登入。');
    return { id: Number(account.path.match(/\/users\/(\d+)/)[1]), name, url: this.origin + account.path };
  }
}

export function formOf(page, predicate) {
  const doc = page.document();
  const forms = [...doc.forms].filter(predicate);
  if (forms.length !== 1) fail('form_contract_changed', '找不到唯一的預期表單；可能需要人工確認或網站契約已變更。');
  const form = forms[0];
  const target = new URL(form.getAttribute('action') || page.url, page.url);
  if (target.origin !== new URL(page.url).origin || target.username || target.password || form.method.toLowerCase() !== 'post') fail('unsafe_form', '已拒絕不安全的表單。');
  const data = new URLSearchParams();
  for (const field of form.elements) {
    if (!field.name || field.matches(':disabled') || ['submit','button','reset','file','image'].includes(field.type)) continue;
    if (['checkbox','radio'].includes(field.type) && !field.checked) continue;
    if (field.tagName === 'SELECT') { for (const option of field.selectedOptions) if (!option.disabled) data.append(field.name, option.value); }
    else data.append(field.name, field.value);
  }
  if (!data.get('authenticity_token')) fail('missing_csrf', '網站表單缺少 CSRF token，未寫入。');
  return { form, data, action: target.pathname + target.search };
}
export const actionEnds = (suffix) => form => new URL(form.action).pathname.endsWith('/' + suffix);
export function warnings(page) {
  return [...page.document().querySelectorAll('.validation-errors input[type="checkbox"][name]')].map(e => ({ field: e.name, message: e.closest('p')?.textContent.trim().slice(0,1000) || '網站要求明確確認。' }));
}
