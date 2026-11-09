import { displayedLoginReference, loginReferenceOf } from '../../shared/utils/login-reference';

/** ADR-0103 §2: the reference of an authorization in the consent URL, as the API writes it (contracts `mcpTransactionPathSchema`). Anything else is no transaction. */
const TRANSACTION = /^[A-Za-z0-9_-]{43,128}$/;
export const mcpTransactionOf = (value: unknown): string | undefined => (typeof value === 'string' && TRANSACTION.test(value) ? value : undefined);

/** The reference the API's `/v1/oauth/authorize` logged a failure with: 9 random bytes, base64url. */
const API_REFERENCE = /^[A-Za-z0-9_-]{12}$/;

/**
 * The reference the error page shows (ADR-0103 §8): one the BFF drew (8 characters of the login references' alphabet, shown «K7Q2-9FD4») or one the API's
 * `/v1/oauth/authorize` drew (12 base64url characters, shown as they are). Only a value of exactly one of those shapes; anything else shows none.
 */
export function mcpErrorReferenceOf(value: unknown): string | undefined {
  const panel = loginReferenceOf(value);
  if (panel !== undefined) return displayedLoginReference(panel);
  return typeof value === 'string' && API_REFERENCE.test(value) ? value : undefined;
}

const record = (value: unknown): Record<string, unknown> | undefined => (typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : undefined);

/** Where a failed step sends the browser: the one error page, with the reference the BFF answered when it gave one of the right shape. */
export function mcpErrorLocation(error?: unknown): { path: '/oauth/error'; query: Record<string, string> } {
  const reference = loginReferenceOf(record(record(record(error)?.data)?.data)?.reference);
  return { path: '/oauth/error', query: reference === undefined ? {} : { reference } };
}

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);

/** Whether a host is this computer (Claude Code's loopback redirect): the consent then says «esta computadora». */
export const isLoopbackHost = (host: string): boolean => LOOPBACK.has(host.replace(/:\d+$/, ''));

/**
 * Whether the browser may be sent to the address a decision answered: an absolute https address (http only to this computer) whose host is the one the consent
 * showed («Vuelve a»). The BFF checked it too; the page never sends the agent anywhere the consent did not name.
 */
export function isConsentRedirect(value: unknown, redirectHost: string): value is string {
  if (typeof value !== 'string' || !URL.canParse(value)) return false;
  const url = new URL(value);
  if (url.username !== '' || url.password !== '' || url.host !== redirectHost) return false;
  return url.protocol === 'https:' || (url.protocol === 'http:' && LOOPBACK.has(url.hostname));
}
