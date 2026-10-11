import type { TENANT_SUSPENDED } from '../../shared/utils/login-error-codes';

/** Why a session ended, when the login page has something to say about it (`?error=`); a plain end of the session has none. */
export type SessionEndReason = typeof TENANT_SUSPENDED;

let inFlight: { readonly path: string; readonly promise: Promise<unknown> } | undefined;
let recorded: SessionEndReason | undefined;

/**
 * F85: the reason the session ended, once one was given. Several requests of a page are in flight when the organization is suspended: the first one learns why and the BFF
 * clears the session, so the others get the plain 401 of an ended session, in any order. A reason, once recorded, is never taken back by a plain end: what the agent reads is
 * why. It lasts as long as the page: every sign-in ends in a redirect of the server, which loads the panel again.
 */
export function sessionEndReason(reason?: SessionEndReason): SessionEndReason | undefined {
  recorded ??= reason;
  return recorded;
}

/**
 * Sends the user to the login page, once: the navigation that is already on its way is the one every other ask joins. A page whose requests end with a 401 together, and a logout whose
 * own 401 started the navigation before the logout looked at where it was, would otherwise navigate twice. A later ask, after the navigation ended (or failed), navigates again. F85: the
 * page carries the reason the session ended (`sessionEndReason`); an ask that brings one to a plain navigation on its way replaces it, so the reason wins whichever answer came first.
 */
export function redirectToLogin(navigate: (path: string) => unknown, reason?: SessionEndReason): Promise<unknown> {
  const strongest = sessionEndReason(reason);
  const path = strongest === undefined ? '/login' : `/login?error=${strongest}`;
  if (inFlight?.path === path) return inFlight.promise;
  const navigation = {
    path,
    promise: Promise.resolve(navigate(path)).finally(() => {
      if (inFlight === navigation) inFlight = undefined;
    }),
  };
  inFlight = navigation;
  return navigation.promise;
}
