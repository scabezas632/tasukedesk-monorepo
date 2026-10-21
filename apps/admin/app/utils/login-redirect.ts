import type { TENANT_SUSPENDED } from '../../shared/utils/login-error-codes';
import { loginLocation } from './login-destination';

/** Why a session ended, when the login page has something to say about it (`?error=`); a plain end of the session has none. */
export type SessionEndReason = typeof TENANT_SUSPENDED;

let inFlight: { readonly reason: SessionEndReason | undefined; readonly promise: Promise<unknown> } | undefined;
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
 * T19: it also names the page the session ended on (`from`, the router's full path), so signing in again comes back to it; `loginLocation` leaves out the root, the login page itself
 * and anything the sign-in would refuse. Which page an ask names does not make it a different navigation: the first one on its way wins.
 */
export function redirectToLogin(navigate: (path: string) => unknown, reason?: SessionEndReason, from?: string): Promise<unknown> {
  const strongest = sessionEndReason(reason);
  if (inFlight !== undefined && inFlight.reason === strongest) return inFlight.promise;
  const navigation = {
    reason: strongest,
    promise: Promise.resolve(navigate(loginLocation(from ?? '', strongest))).finally(() => {
      if (inFlight === navigation) inFlight = undefined;
    }),
  };
  inFlight = navigation;
  return navigation.promise;
}
