import { installApiSession } from '../utils/api-session';

/**
 * Installs the handler of the BFF's answers on the global `$fetch` (`utils/api-session.ts`). Pages reach it through `useApi()`, and pass it to `useFetch` as `$fetch: useApi()`: `useFetch` and
 * a bare `$fetch` use the library's own function, not this one, so the lint config refuses a `useFetch` without that option and a bare `$fetch` call in app code (F37: a page that used a
 * plain `useFetch` showed a generic error forever when the session ended). Client only: the panel is a SPA, and the session ends in the browser.
 */
export default defineNuxtPlugin((nuxtApp) => {
  installApiSession(globalThis, navigateTo, (reason) =>
  void nuxtApp.runWithContext(() => {
    forgetAgentData();
    // The login page then says the session ended (and Tasu rests) instead of greeting a stranger; a suspended organization is said by its own message (`?error=`) instead.
    useState('session-ended', () => false).value = reason === undefined;
  }),
);
});
