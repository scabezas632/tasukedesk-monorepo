import { CSRF_HEADER } from '../../shared/utils/csrf-header';

/**
 * Installs the handler of the BFF's answers on the global `$fetch`: the CSRF header on every request and, on a 401, the end of the session (the user goes to /login). Pages reach it through
 * `useApi()`, and pass it to `useFetch` as `$fetch: useApi()`: `useFetch` and a bare `$fetch` use the library's own function, not this one, so the lint config refuses a `useFetch` without that
 * option and a bare `$fetch` call in app code (F37: a page that used a plain `useFetch` showed a generic error forever when the session ended).
 */
export default defineNuxtPlugin(() => {
  globalThis.$fetch = globalThis.$fetch.create({
    headers: { [CSRF_HEADER]: '1' },
    onResponseError({ response }) {
      if (response.status === 401) void navigateTo('/login');
    },
  });
});
