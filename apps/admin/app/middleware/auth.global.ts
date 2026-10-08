/** Only a convenience: the BFF refuses anonymous requests whatever the client does (server/middleware/02.auth-gate.ts). */
export default defineNuxtRouteMiddleware(async (to) => {
  const { loggedIn, fetch } = useUserSession();
  await fetch();
  if (to.path === '/login') return loggedIn.value ? navigateTo('/') : undefined;
  if (!loggedIn.value) return navigateTo('/login');
});
