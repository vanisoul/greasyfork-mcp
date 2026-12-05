import { mkdir, open, rename, unlink, lstat, chmod, realpath } from 'node:fs/promises';
import { join, resolve, relative, isAbsolute } from 'node:path';
import { homedir } from 'node:os';
import { randomBytes } from 'node:crypto';
import { constants } from 'node:fs';
import { fail } from './errors.js';
export const SITE = 'https://greasyfork.org';
export function validCookie(value) {
  if (typeof value !== 'string' || !value || value.length > 8192 || /[^!-~]|[;,]/.test(value)) fail('invalid_cookie', 'Session Cookie 格式無效。');
  return value;
}
export class SessionStore {
  constructor(root = process.env.GREASYFORK_MCP_DATA_DIR || join(homedir(), '.config', 'greasyfork-mcp')) {
    this.root = resolve(root); this.path = join(this.root, 'session.json');
  }
  async secureDirectory() {
    await mkdir(this.root, { recursive: true, mode: 0o700 });
    const stat = await lstat(this.root);
    if (!stat.isDirectory() || stat.isSymbolicLink() || (process.getuid && stat.uid !== process.getuid())) fail('unsafe_store', '憑證目錄不安全。');
    await chmod(this.root, 0o700);
  }
  async load() {
    try {
      const dir = await lstat(this.root);
      if (!dir.isDirectory() || dir.isSymbolicLink() || (process.getuid && dir.uid !== process.getuid()) || (process.platform !== 'win32' && (dir.mode & 0o077))) fail('unsafe_store', '憑證目錄權限不安全。');
      const pathStat = await lstat(this.path);
      if(pathStat.isSymbolicLink()) fail('unsafe_store', '憑證檔案不得為 symbolic link。');
      const file = await open(this.path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
      try {
        const stat = await file.stat();
        if (!stat.isFile() || stat.size > 12_000 || (process.getuid && stat.uid !== process.getuid()) || (process.platform !== 'win32' && (stat.mode & 0o077))) fail('unsafe_store', '憑證檔案權限不安全。');
        const data = JSON.parse(await file.readFile('utf8'));
        return validCookie(data.cookie);
      } finally { await file.close(); }
    } catch (e) { if (e.code === 'ENOENT') return undefined; throw e; }
  }
  async save(cookie) {
    validCookie(cookie); await this.secureDirectory();
    const tmp = join(this.root, '.session-' + randomBytes(16).toString('hex'));
    const file = await open(tmp, 'wx', 0o600);
    try { await file.writeFile(JSON.stringify({ cookie })); await file.sync(); }
    finally { await file.close(); }
    try { await rename(tmp, this.path); } finally { await unlink(tmp).catch(() => {}); }
  }
  async clear() { await unlink(this.path).catch(e => { if(e.code !== 'ENOENT') throw e; }); }
}
export async function localCode(file, roots = []) {
  if (!roots.length) fail('file_not_allowed', '未設定 GREASYFORK_CODE_ROOTS，不能讀取本機檔案。');
  const path = await realpath(file);
  let allowed = false;
  for (const root of roots) { const rel = relative(await realpath(root), path); if (rel && !rel.startsWith('..') && !isAbsolute(rel)) allowed = true; }
  if (!allowed) fail('file_not_allowed', '檔案不在允許的原始碼目錄內。');
  const pathStat = await lstat(path);
  if(!pathStat.isFile() || pathStat.size > 2_000_000) fail('invalid_file', '只接受小於 2 MB 的一般檔案。');
  const h = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    const stat = await h.stat();
    if (!stat.isFile() || stat.size > 2_000_000) fail('invalid_file', '只接受小於 2 MB 的一般 UTF-8 檔案。');
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(await h.readFile());
  } finally { await h.close(); }
}
