import { loginLocation } from '../utils/login-destination';

/** Only a convenience: the BFF refuses anonymous requests whatever the client does (server/middleware/02.auth-gate.ts). */
export default defineNuxtRouteMiddleware(async (to) => {
  const { loggedIn, fetch } = useUserSession();
  await fetch();
  if (to.path === '/login' || to.path === '/setup') return loggedIn.value ? navigateTo('/') : undefined; // ADR-0052: the setup screen is for nobody signed in yet
  if (to.path === '/invitation') return undefined; // ADR-0069 §6: whoever opens an invitation link signs in from it, with or without a session in this browser
  if (!loggedIn.value) return navigateTo(loginLocation(to.fullPath)); // T18: the sign-in lands back on this page, query and fragment included
});
