/** The code of a failed BFF call: the `code` of the Problem Details it forwarded (the copy is chosen by it, never by `title` or `detail`), else UNKNOWN. */
export function problemCode(error: unknown): string {
  if (typeof error !== 'object' || error === null) return 'UNKNOWN';
  const data = (error as { data?: unknown }).data;
  if (typeof data !== 'object' || data === null) return 'UNKNOWN';
  const code = (data as { code?: unknown }).code;
  return typeof code === 'string' ? code : 'UNKNOWN';
}

const CODE = /^[A-Z][A-Z0-9_]*$/;

/** `errors.<code>` when the catalog has copy for it, else `errors.UNKNOWN`. Only an API code shape can build a key, so a message of the catalog (`retryAfter`) is never taken for a reason. */
export function problemMessageKey(code: string, hasMessage: (key: string) => boolean): string {
  const key = `errors.${code}`;
  return CODE.test(code) && hasMessage(key) ? key : 'errors.UNKNOWN';
}
