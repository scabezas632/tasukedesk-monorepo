import { TasukeApiError, TasukeNetworkError } from '@tasuke/sdk';
import type { H3Event } from 'h3';
import { newLoginReference } from './login-reference';
import { PANEL_COOKIES, panelCookieName } from './session-tenant';

/**
 * ADR-0103 §2: the panel's face of an MCP authorization. The API's `/v1/oauth/authorize` sends the browser to `/oauth/consent?transaction=<reference>` and sets,
 * on that browser, a binding cookie per transaction (`__Host-tasuke-mcp-authorization-<first 12 characters of the reference>`, HttpOnly). Every call of the
 * consent API must carry that cookie's value in `x-tasuke-mcp-browser`: the BFF reads it from the browser it serves and forwards it, server to server. These
 * names are the API's (`@tasuke/contracts`, `MCP_AUTHORIZATION_BROWSER_COOKIE`, `mcpAuthorizationBrowserCookieOf`, `MCP_AUTHORIZATION_BROWSER_HEADER`); the panel
 * may import only the SDK, so they are written here and a test compares them with the contracts' source.
 */
export const MCP_BROWSER_COOKIE = '__Host-tasuke-mcp-authorization';
export const MCP_BROWSER_HEADER = 'x-tasuke-mcp-browser';
const BROWSER_COOKIE_TAG_LENGTH = 12;
export const mcpBrowserCookieOf = (transaction: string): string => `${MCP_BROWSER_COOKIE}-${transaction.slice(0, BROWSER_COOKIE_TAG_LENGTH)}`;

/** The reference of a transaction as the API writes it (contracts `mcpTransactionPathSchema`), and the binding value (256 random bits, base64url). */
const TRANSACTION = /^[A-Za-z0-9_-]{43,128}$/;
const BINDING = /^[A-Za-z0-9_-]{43}$/;
export const isMcpTransaction = (value: unknown): value is string => typeof value === 'string' && TRANSACTION.test(value);

/** The panel pages of the flow (contracts `MCP_AUTHORIZATION_PANEL_PATHS`). */
export const mcpConsentPage = (transaction: string): string => `/oauth/consent?${new URLSearchParams({ transaction }).toString()}`;
export const mcpErrorPage = (reference: string): string => `/oauth/error?${new URLSearchParams({ reference }).toString()}`;

/** What a sign-in started for an MCP authorization seals next to its state: the transaction and the binding of this browser, bound to THAT state. */
export interface McpSignInMarker {
  readonly state: string;
  readonly transaction: string;
  readonly browser: string;
}

/**
 * The MCP marker of a sealed sign-in state, only when it was sealed with the same state: a panel login started afterwards in the same browser writes a new state, so an
 * abandoned MCP sign-in never captures it, and nothing in the provider's return (a query flag, a field) can make a sign-in an MCP one.
 */
export const mcpMarkerOf = (sealed: { readonly state?: string; readonly mcp?: McpSignInMarker }): McpSignInMarker | undefined =>
  sealed.mcp !== undefined && sealed.state !== undefined && sealed.mcp.state === sealed.state ? sealed.mcp : undefined;

/** The binding value the API set on this browser for this transaction, or `undefined` (no cookie, another transaction's, or not a binding value). */
export function mcpBrowserOf(event: H3Event, transaction: string): string | undefined {
  const value = getCookie(event, mcpBrowserCookieOf(transaction));
  return value !== undefined && BINDING.test(value) ? value : undefined;
}

/** The options of an SDK call of the consent API: the binding header and the end user's address for the API's brake. */
export function mcpCallOptions(event: H3Event, browser: string): { headers: Record<string, string> } {
  const address = clientAddressOf(event);
  return { headers: { [MCP_BROWSER_HEADER]: browser, ...(address === undefined ? {} : { 'X-Forwarded-For': address }) } };
}

/**
 * The sealed cookie that keeps the CSRF token of ONE consent (ADR-0103 §2 step 4), named after its transaction like the API's binding cookie, so two
 * authorizations in one browser never overwrite each other. The token never reaches page JavaScript: the bind answer is read here and sealed; the decision reads it
 * back here. `SameSite=Lax`: only the panel's own fetches and navigations carry it. It lives as long as the transaction (10 minutes).
 */
export const mcpConsentSession = (event: H3Event, transaction: string) =>
  useSession<{ transaction?: string; csrfToken?: string }>(event, {
    name: panelCookieName(`${PANEL_COOKIES.mcpConsent.name}-${transaction.slice(0, BROWSER_COOKIE_TAG_LENGTH)}`, useRuntimeConfig(event)),
    password: useRuntimeConfig(event).session.password,
    maxAge: 600,
    cookie: { httpOnly: true, secure: true, sameSite: 'lax', path: PANEL_COOKIES.mcpConsent.path },
  });

/** The CSRF token sealed for this transaction, only when the cookie was sealed for the very same reference. */
export async function sealedCsrfOf(event: H3Event, transaction: string): Promise<string | undefined> {
  const { data } = await mcpConsentSession(event, transaction);
  return data.transaction === transaction && typeof data.csrfToken === 'string' ? data.csrfToken : undefined;
}

/** The steps a failure is logged under. */
export type McpStep = 'consent' | 'sign_in_start' | 'sign_in' | 'bridge_sign_in' | 'approval' | 'denial';

/**
 * ADR-0103 §8: whatever failed, the browser learns one thing: the authorization did not go through. The BFF draws an opaque reference (no input shapes it) and logs
 * it with the step and a constant reason, so whoever runs the installation finds the line; never the reference of the transaction, a state, a code, a token or the
 * API's detail.
 */
export function mcpFailure(step: McpStep, reason: string): { readonly reference: string } {
  const reference = newLoginReference();
  console.warn(`mcp_authorization_failed step=${step} reason=${reason} reference=${reference}`);
  return { reference };
}

/** The reason of a failed API call for the log line: the Problem code of the API (a constant), or the kind of fault. Never its detail. */
export function failureReasonOf(error: unknown): string {
  if (error instanceof TasukeApiError) return /^[A-Z][A-Z0-9_]{0,63}$/.test(error.code) ? error.code : 'UNKNOWN';
  return error instanceof TasukeNetworkError ? 'API_UNREACHABLE' : 'BFF_FAULT';
}

/** The one error a consent route answers: 400 `MCP_AUTHORIZATION_FAILED` with the reference, nothing else. */
export function mcpRefusal(step: McpStep, reason: string): never {
  throw createError({ statusCode: 400, data: { code: 'MCP_AUTHORIZATION_FAILED', ...mcpFailure(step, reason) } });
}

/** The transaction of a consent route and the binding of this browser for it, or the generic refusal (never asking the API). */
export function mcpRouteContext(event: H3Event, step: McpStep): { readonly transaction: string; readonly browser: string } {
  const transaction = getRouterParam(event, 'transaction', { decode: true });
  if (!isMcpTransaction(transaction)) return mcpRefusal(step, 'transaction_malformed');
  const browser = mcpBrowserOf(event, transaction);
  if (browser === undefined) return mcpRefusal(step, 'browser_binding_missing');
  return { transaction, browser };
}

/** Runs one call of the consent API; any failure is the generic refusal. */
export async function mcpCall<T>(step: McpStep, call: () => Promise<T>): Promise<T> {
  try {
    return await call();
  } catch (error) {
    return mcpRefusal(step, failureReasonOf(error));
  }
}

/**
 * Where a decision sends the browser: the AI client's absolute redirect URI as the API built it. Anything else (relative, another scheme, unparseable) is never a place
 * to send the browser. Loopback clients (Claude Code) return over plain http to this machine.
 */
export function isClientRedirect(value: unknown): value is string {
  if (typeof value !== 'string' || !URL.canParse(value)) return false;
  const { protocol, hostname, username, password } = new URL(value);
  if (username !== '' || password !== '') return false;
  return protocol === 'https:' || (protocol === 'http:' && (hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]'));
}

/**
 * The end of a sign-in started for an MCP authorization, in the panel's callback that the provider returned to: binds the identity to the transaction (no panel
 * session is opened), seals the consent's CSRF token for that transaction and sends the browser back to the consent page. Any failure: the generic error page.
 */
export async function finishMcpSignIn(event: H3Event, marker: McpSignInMarker, step: 'sign_in' | 'bridge_sign_in', bind: (options: { headers: Record<string, string> }) => Promise<{ csrfToken: string }>): Promise<void> {
  let csrfToken: string;
  try {
    ({ csrfToken } = await bind(mcpCallOptions(event, marker.browser)));
  } catch (error) {
    return sendRedirect(event, mcpErrorPage(mcpFailure(step, failureReasonOf(error)).reference), 303);
  }
  const consent = await mcpConsentSession(event, marker.transaction);
  await consent.update({ transaction: marker.transaction, csrfToken });
  return sendRedirect(event, mcpConsentPage(marker.transaction), 303);
}

/** A sign-in return for an MCP authorization that cannot go on (a state that does not match, the provider's own error): the generic error page. */
export const failMcpSignIn = (event: H3Event, step: 'sign_in' | 'bridge_sign_in', reason: string): Promise<void> => sendRedirect(event, mcpErrorPage(mcpFailure(step, reason).reference), 303);
