import { readFileSync } from 'node:fs';
// 套件版本為 CLI、MCP handshake、登入指令與 User-Agent 的唯一來源。
export const { name: PACKAGE_NAME, version: VERSION } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
