/**
 * `$fetch` for the BFF routes: every request carries the CSRF header (the BFF refuses a mutating request without it), and a 401 means the session is over, so the user goes to login.
 */
export function useApi() {
  return $fetch.create({
    headers: { [CSRF_HEADER]: '1' },
    onResponseError({ response }) {
      if (response.status === 401) void navigateTo('/login');
    },
  });
}
