const SAFE_CODE = /^[A-Z][A-Z0-9_]{1,63}$/;

/**
 * A short classification of a fault that is safe to log or store, because the message never is (third-party
 * messages can echo values, golden rule 7). Only a numeric `code` (Mongo server codes such as 11000) or an
 * upper-case identifier (Node system codes such as ECONNREFUSED) is kept; anything free-form is dropped.
 */
export function safeErrorCode(error: unknown): string | number | undefined {
  if (typeof error !== 'object' || error === null) return undefined;
  const { code } = error as { code?: unknown };
  if (typeof code === 'number' && Number.isSafeInteger(code)) return code;
  return typeof code === 'string' && SAFE_CODE.test(code) ? code : undefined;
}
