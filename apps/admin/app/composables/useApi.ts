/**
 * `$fetch` for the BFF routes. The global one carries the CSRF header and sends the user to /login on a 401 (`plugins/api-session.client.ts`), so this is that same function under a name
 * that says what it is for. A page must use it: a bare `$fetch` or a `useFetch` without `$fetch: useApi()` goes through the library's own function, which has neither behavior, and the lint
 * config refuses both.
 */
export function useApi(): typeof $fetch {
  return globalThis.$fetch; // not the bare `$fetch`: the build may resolve that name to the library's own function, which the plugin did not wrap
}
