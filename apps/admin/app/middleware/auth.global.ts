import { loginLocation, signedInDestination } from '../utils/login-destination';

/** Only a convenience: the BFF refuses anonymous requests whatever the client does (server/middleware/02.auth-gate.ts). */
export default defineNuxtRouteMiddleware(async (to) => {
  const { loggedIn, fetch } = useUserSession();
  await fetch();
  // T19: an agent already signed in skips the login page, to the page it was asked to come back to when that is a safe one (fragment kept), and to the root otherwise.
  if (to.path === '/login') return loggedIn.value ? navigateTo(signedInDestination(to.query.returnTo, to.hash)) : undefined;
  if (to.path === '/setup') return loggedIn.value ? navigateTo('/') : undefined; // ADR-0052: the setup screen is for nobody signed in yet
  if (to.path === '/invitation') return undefined; // ADR-0069 §6: whoever opens an invitation link signs in from it, with or without a session in this browser
  if (to.path === '/oauth/consent' || to.path === '/oauth/error') return undefined; // ADR-0103 §2: an MCP authorization signs in through a provider anyway, with or without a session
  if (!loggedIn.value) return navigateTo(loginLocation(to.fullPath)); // T18: the sign-in lands back on this page, query and fragment included
});
