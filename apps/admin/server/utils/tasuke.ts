import { TasukeApiError, createClient } from '@tasuke/sdk';
import type { TasukeClient } from '@tasuke/sdk';
import type { H3Event } from 'h3';
import { clientAddressOf } from './admin-config';
import { TENANT_SUSPENDED } from '../../shared/utils/login-error-codes';
import { isTenantSuspended } from './problem';
import { SessionEndedError, createTokenManager } from './token-manager';

/** Every call the BFF makes for a user tells the API who that user is (docs/07, `TRUSTED_PROXIES` on the API): the API's brake counts the end user, not the panel. */
export const forwardedFor = (address: string | undefined): { headers: Record<string, string> } | Record<string, never> =>
  address === undefined ? {} : { headers: { 'X-Forwarded-For': address } };

/** The calls that open, refresh and revoke a session carry their own credential in the body. */
export const sessionClient = (): TasukeClient => createClient({ baseUrl: useRuntimeConfig().tasukeApiUrl, auth: { type: 'none' } });

/** One per process: it serializes the refreshes of each panel session (ADR-0040 rotates the refresh token on every use). */
export const tokenManager = createTokenManager({
  refresh: (refreshToken, clientAddress) => sessionClient().authRefreshSession({ refreshToken }, forwardedFor(clientAddress)),
  now: () => Date.now(),
});

/** Ends an API session by its refresh token, best effort: a failure is logged by a constant key and never stops what the caller was doing. */
export async function revokeQuietly(refreshToken: string, clientAddress: string | undefined): Promise<void> {
  try {
    await sessionClient().authRevokeSession({ refreshToken }, forwardedFor(clientAddress));
  } catch {
    console.warn('session_revocation_failed'); // the API ends the session by its own limits (idle, absolute)
  }
}

/** Ends the panel session: the sealed cookie and everything the process remembers about it. */
export async function endSession(event: H3Event): Promise<void> {
  const session = await getUserSession(event);
  tokenManager.forget(session.id);
  await clearUserSession(event);
}

/** The one place a panel session is declared over: clear it, forget it and answer the 401 that sends the SPA to /login. */
async function sessionEnded(event: H3Event): Promise<never> {
  await endSession(event);
  throw createError({ statusCode: 401, data: { code: 'SESSION_ENDED' } });
}

/**
 * F84: the API says the agent's organization is suspended (403 TENANT_SUSPENDED, Q4: they proved who they are, so they learn why). Nobody works in it, so the panel session
 * ends here: the API session is revoked best effort (the refresh token is gone with the cookie), the cookie cleared, and the 401 carries the reason so that the SPA sends the
 * browser to the login page that says it.
 */
async function tenantSuspended(event: H3Event): Promise<never> {
  const refreshToken = (await getUserSession(event)).secure?.refreshToken;
  if (refreshToken !== undefined) await revokeQuietly(refreshToken, clientAddressOf(event));
  await endSession(event);
  console.warn('session_cleared reason=TENANT_SUSPENDED');
  throw createError({ statusCode: 401, data: { code: TENANT_SUSPENDED } });
}

/**
 * The access token of this request's session, refreshed first when it is about to expire; the sealed session is rewritten with the new pair. An ended session is cleared
 * and answered with a 401 so that the SPA goes to /login. Other refresh failures (429, 5xx, no answer) leave the session alone and surface as they are.
 */
export async function freshAccessToken(event: H3Event, options: { readonly force?: boolean } = {}): Promise<string> {
  const session = await requireUserSession(event);
  const stored = session.secure;
  if (stored === undefined) return sessionEnded(event);
  try {
    const tokens = await tokenManager.fresh({ sessionId: session.id, tokens: stored, clientAddress: clientAddressOf(event), ...(options.force === true ? { force: true } : {}) });
    if (tokens !== stored) await setUserSession(event, { secure: tokens });
    return tokens.accessToken;
  } catch (error) {
    if (error instanceof SessionEndedError) return sessionEnded(event);
    throw error;
  }
}

/** The SDK client of this request's agent, in bearer mode; `fetch` replaces the transport (to keep a copy of an answer the SDK reads as text). */
export const clientFor = (event: H3Event, fetch?: typeof globalThis.fetch): TasukeClient =>
  createClient({ baseUrl: useRuntimeConfig(event).tasukeApiUrl, auth: { type: 'bearer', getToken: () => freshAccessToken(event) }, ...(fetch === undefined ? {} : { fetch }) });

/** The BFF answers a failed API call with the API's status and Problem Details (`problem.ts`); a fault of the BFF itself is rethrown and becomes a 500. */
export function throwProblem(event: H3Event, error: unknown): never {
  const problem = problemOf(error);
  if (problem === undefined) throw error;
  for (const [name, value] of Object.entries(problem.headers ?? {})) setResponseHeader(event, name, value);
  throw createError({ statusCode: problem.statusCode, data: problem.data });
}

/**
 * Runs one API call for the agent of this request. If the API answers 401 to an access token that looked valid (the agent was deactivated, the session was revoked),
 * the token is refreshed once and the call repeated; if that fails too the session is over (401 to the browser).
 */
export async function callApi<T>(event: H3Event, call: (client: TasukeClient, options: ReturnType<typeof forwardedFor>) => Promise<T>): Promise<T> {
  const forwarded = forwardedFor(clientAddressOf(event));
  try {
    try {
      return await call(clientFor(event), forwarded);
    } catch (error) {
      if (!(error instanceof TasukeApiError) || error.status !== 401) throw error;
      await freshAccessToken(event, { force: true });
      return await call(clientFor(event), forwarded);
    }
  } catch (error) {
    if (error instanceof TasukeApiError && error.status === 401) return sessionEnded(event);
    if (isTenantSuspended(error)) return tenantSuspended(event);
    return throwProblem(event, error);
  }
}

/**
 * ADR-0102 §2.5: the bytes of an agent's image (`agentAvatarsGet`), through `callApi` (refresh on a 401, Problem Details on a refusal). The SDK reads that operation's
 * body as text, which would mangle an image, so the transport keeps an unread copy of the answer and the bytes come from it.
 */
export async function openAgentAvatar(event: H3Event, agentId: string, params: { readonly size: '64' | '256'; readonly v: number }): Promise<Uint8Array> {
  let answer: Response | undefined;
  const keepCopy: typeof globalThis.fetch = async (input, init) => {
    const response = await globalThis.fetch(input, init);
    answer = response.clone();
    return response;
  };
  await callApi(event, (_client, options) => clientFor(event, keepCopy).agentAvatarsGet(agentId, params, options));
  if (answer === undefined) throw createError({ statusCode: 502, data: { code: 'UNKNOWN' } });
  return new Uint8Array(await answer.arrayBuffer());
}
