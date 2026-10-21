/**
 * T18: the login page for a signed-out agent, naming the page they were going to (`returnTo`): its path, query and fragment. The router's `fullPath` holds the fragment, which a
 * browser never sends to a server; carried encoded inside the query it reaches the BFF, which checks it and seals it with the sign-in's state (server/utils/return-to.ts), so the
 * provider's round trip cannot lose or change it. The root needs no destination: a sign-in lands there anyway. This side does not validate: the BFF may discard an unsafe value
 * (`safeReturnTo`), and the sign-in then lands on the root.
 */
export function loginLocation(fullPath: string): string {
  if (fullPath === '' || fullPath === '/') return '/login';
  return `/login?${new URLSearchParams({ returnTo: fullPath }).toString()}`;
}

/**
 * The address that starts a provider's sign-in (a full navigation: the BFF answers with a redirect), with the destination the login page was given. The BFF is the one that judges
 * it. An anonymous navigation reached the login page through a redirect of the BFF, which never sees a fragment: the browser kept it on the login page (`hash`), and it is added
 * back to a destination that has none.
 */
export function providerLoginHref(provider: string, returnTo: unknown, hash = ''): string {
  const start = `/api/auth/login/${encodeURIComponent(provider)}`;
  if (typeof returnTo !== 'string' || returnTo === '') return start;
  const hasFragment = returnTo.includes('#');
  const meaningfulHash = hash.startsWith('#') && hash.length > 1;
  const destination = !hasFragment && meaningfulHash ? `${returnTo}${hash}` : returnTo;
  return `${start}?${new URLSearchParams({ returnTo: destination }).toString()}`;
}
