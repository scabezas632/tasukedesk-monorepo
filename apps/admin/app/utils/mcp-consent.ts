import { loginReferenceOf } from '../../shared/utils/login-reference';

/** ADR-0103 §2: the reference of an authorization in the consent URL, as the API writes it (contracts `mcpTransactionPathSchema`). Anything else is no transaction. */
const TRANSACTION = /^[A-Za-z0-9_-]{43,128}$/;
export const mcpTransactionOf = (value: unknown): string | undefined => (typeof value === 'string' && TRANSACTION.test(value) ? value : undefined);

/** The reference the API's `/v1/oauth/authorize` logged a failure with: 9 random bytes, base64url. */
const API_REFERENCE = /^[A-Za-z0-9_-]{12}$/;

/**
 * Blocks of four joined by spaces. A space is in neither alphabet (base64url holds `-` and `_`), so removing the spaces gives back exactly the string the log
 * line holds, and the monospace display keeps the blocks aligned.
 */
const grouped = (reference: string): string => (reference.match(/.{1,4}/g) ?? []).join(' ');

/**
 * The reference the error page shows (ADR-0103 §8): one the BFF drew (8 characters of the login references' alphabet, «K7Q2 9FD4») or one the API's
 * `/v1/oauth/authorize` drew (12 base64url characters, «aB3_ x-9Q wErT»), both in blocks of four joined by spaces. Only a value of exactly one of those shapes; anything else
 * shows none.
 */
export function mcpErrorReferenceOf(value: unknown): string | undefined {
  const panel = loginReferenceOf(value);
  if (panel !== undefined) return grouped(panel);
  return typeof value === 'string' && API_REFERENCE.test(value) ? grouped(value) : undefined;
}

const record = (value: unknown): Record<string, unknown> | undefined => (typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : undefined);

/** Whether the BFF said a failed decision may pass if the person tries again (`retryable: true`: it kept the CSRF token). Anything else is a failure for good. */
export const isRetryableMcpFailure = (error: unknown): boolean => record(record(record(error)?.data)?.data)?.retryable === true;

/** The reference the BFF answered a failure with (the one its log line carries), only when it has the right shape; `undefined` otherwise. */
export const mcpFailureReferenceOf = (error: unknown): string | undefined => loginReferenceOf(record(record(record(error)?.data)?.data)?.reference);

/** Where a failed step sends the browser: the one error page, with the reference the BFF answered when it gave one of the right shape. */
export function mcpErrorLocation(error?: unknown): { path: '/oauth/error'; query: Record<string, string> } {
  const reference = mcpFailureReferenceOf(error);
  return { path: '/oauth/error', query: reference === undefined ? {} : { reference } };
}

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);

/** Whether a host is this computer (Claude Code's loopback redirect): the consent then says «esta computadora». */
export const isLoopbackHost = (host: string): boolean => LOOPBACK.has(host.replace(/:\d+$/, ''));

/** An absolute address the page may send the whole browser to: https, or plain http to this computer only, never with credentials in it. */
function navigableUrl(value: unknown): URL | undefined {
  if (typeof value !== 'string' || !URL.canParse(value)) return undefined;
  const url = new URL(value);
  if (url.username !== '' || url.password !== '') return undefined;
  return url.protocol === 'https:' || (url.protocol === 'http:' && LOOPBACK.has(url.hostname)) ? url : undefined;
}

/**
 * Whether the browser may be sent to the address a decision answered: a navigable address whose host (with its port) is the one the consent showed («Vuelve a»).
 * The BFF checked it too; the page never sends the agent anywhere the consent did not name.
 */
export function isConsentRedirect(value: unknown, redirectHost: string): value is string {
  return navigableUrl(value)?.host === redirectHost;
}

/**
 * Whether the browser may be sent to the address a sign-in start answered (the identity provider, or a bridge's `ssoUrl`): a navigable address. The BFF built
 * it from the organization's providers; the page still never follows a relative, script or plain-http address there.
 */
export function isSignInLocation(value: unknown): value is string {
  return navigableUrl(value) !== undefined;
}

/** A scope of the MCP as the API names it (`mcp:<name>`, contracts `MCP_OAUTH_SCOPES`). */
const MCP_SCOPE = /^mcp:([a-z][a-z0-9_-]*)$/;

/** The copy of a scope (`auth.mcp.consent.scopes.<name>`), or `undefined` for a value that is not one of the MCP's: never a key built from arbitrary text. */
export function mcpScopeKeyOf(scope: string): string | undefined {
  const name = MCP_SCOPE.exec(scope)?.[1];
  return name === undefined ? undefined : `auth.mcp.consent.scopes.${name}`;
}
