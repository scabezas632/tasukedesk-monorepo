/**
 * `$fetch` for the BFF routes. The global one already carries the CSRF header and sends the user to /login on a 401 (`plugins/api-session.ts`), so this is that same function under a name
 * that says what it is for; a page that calls `$fetch` or `useFetch` directly gets the same behavior.
 */
export function useApi(): typeof $fetch {
  return globalThis.$fetch; // not the bare `$fetch`: the build may resolve that name to the library's own function, which the plugin did not wrap
}
