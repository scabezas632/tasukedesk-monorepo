import { TasukeApiError, createClient } from '@tasuke/sdk';
import type { TasukeClient } from '@tasuke/sdk';
import type { H3Event } from 'h3';
import { clientAddressOf } from './admin-config';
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

/** Ends the panel session: the sealed cookie and everything the process remembers about it. */
export async function endSession(event: H3Event): Promise<void> {
  const session = await getUserSession(event);
  tokenManager.forget(session.id);
  await clearUserSession(event);
}

/**
 * The access token of this request's session, refreshed first when it is about to expire; the sealed session is rewritten with the new pair. An ended session is cleared
 * and answered with a 401 so that the SPA goes to /login. Other refresh failures (429, 5xx, no answer) leave the session alone and surface as they are.
 */
export async function freshAccessToken(event: H3Event, options: { readonly force?: boolean } = {}): Promise<string> {
  const session = await requireUserSession(event);
  const stored = session.secure;
  if (stored === undefined) {
    await endSession(event);
    throw createError({ statusCode: 401, data: { code: 'SESSION_ENDED' } });
  }
  try {
    const tokens = await tokenManager.fresh({ sessionId: session.id, tokens: stored, clientAddress: clientAddressOf(event), ...(options.force === true ? { force: true } : {}) });
    if (tokens !== stored) await setUserSession(event, { secure: tokens });
    return tokens.accessToken;
  } catch (error) {
    if (error instanceof SessionEndedError) {
      await endSession(event);
      throw createError({ statusCode: 401, data: { code: 'SESSION_ENDED' } });
    }
    throw error;
  }
}

/** The SDK client of this request's agent, in bearer mode. */
export const clientFor = (event: H3Event): TasukeClient =>
  createClient({ baseUrl: useRuntimeConfig(event).tasukeApiUrl, auth: { type: 'bearer', getToken: () => freshAccessToken(event) } });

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
    if (error instanceof TasukeApiError && error.status === 401) {
      await endSession(event);
      throw createError({ statusCode: 401, data: { code: 'SESSION_ENDED' } });
    }
    return throwProblem(event, error);
  }
}
