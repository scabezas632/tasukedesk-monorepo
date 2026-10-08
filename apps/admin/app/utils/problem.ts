const record = (value: unknown): Record<string, unknown> | undefined => (typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : undefined);

/**
 * The code of a failed BFF call: the `code` of the Problem Details it forwarded (the copy is chosen by it, never by `title` or `detail`), else UNKNOWN.
 * `$fetch` puts the body of the answer in `error.data`, and Nitro makes that body from the error of the route, so the problem is one level further in: `error.data.data.code`.
 * An error that already is the problem (`error.data.code`) reads too.
 */
export function problemCode(error: unknown): string {
  const body = record(record(error)?.data);
  const code = record(body?.data)?.code ?? body?.code;
  return typeof code === 'string' ? code : 'UNKNOWN';
}

const CODE = /^[A-Z][A-Z0-9_]*$/;

/** `errors.<code>` when the catalog has copy for it, else `errors.UNKNOWN`. Only an API code shape can build a key, so a message of the catalog (`retryAfter`) is never taken for a reason. */
export function problemMessageKey(code: string, hasMessage: (key: string) => boolean): string {
  const key = `errors.${code}`;
  return CODE.test(code) && hasMessage(key) ? key : 'errors.UNKNOWN';
}
