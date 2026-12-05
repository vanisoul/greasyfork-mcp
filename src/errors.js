export class SafeError extends Error {
  constructor(code, message, details = {}) { super(message); this.code = code; this.details = details; }
}
export function fail(code, message, details) { throw new SafeError(code, message, details); }
export function safeError(error) {
  return error instanceof SafeError ? { code: error.code, message: error.message, ...error.details } :
    { code: 'internal_error', message: '操作失敗；未輸出網站回應或敏感資料。請先讀回狀態，勿直接重送寫入。' };
}
