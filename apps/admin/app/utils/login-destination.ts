import { isLoginPath, parsedUrl, safeReturnTo } from '../../shared/utils/return-to';

/** A base that only lets the URL parser read a path of the panel. */
const PANEL = 'http://panel.invalid';

/**
 * The login page, with the reason a session ended (`?error=`, F85) and the page to come back to (`returnTo`): its path, query and fragment. The router's `fullPath` holds the
 * fragment, which a browser never sends to a server; carried encoded inside the query it reaches the BFF, which checks it again and seals it with the sign-in's state
 * (shared/utils/return-to.ts), so the provider's round trip cannot lose or change it. T19: only a safe page of the panel is carried (`safeReturnTo`, the same rules as the BFF):
 * never the BFF or another site. The root needs no destination: a sign-in lands there anyway. Asked from the login page itself (an answer of the BFF that arrives once the
 * agent is already there), it names the destination that page was given, so the address stays the same and only a reason is added.
 */
export function loginLocation(fullPath: string, reason?: string): string {
  const query = new URLSearchParams();
  if (reason !== undefined) query.set('error', reason);
  const returnTo = safeReturnTo(destinationNamedBy(fullPath));
  if (returnTo !== undefined && returnTo !== '/') query.set('returnTo', returnTo);
  const search = query.toString();
  return search === '' ? '/login' : `/login?${search}`;
}

/** The page a full path names: itself, or for the login page, the destination it was given (fragment rules below). */
function destinationNamedBy(fullPath: string): unknown {
  const url = parsedUrl(fullPath, PANEL);
  if (url === undefined) return undefined;
  return isLoginPath(url.pathname) ? withLoginFragment(url.searchParams.get('returnTo'), url.hash) : fullPath;
}

/**
 * The destination the login page was given, with the fragment the browser kept on the login page added back when the destination has none: an anonymous navigation reached the
 * login page through a redirect of the BFF, which never sees a fragment. Undefined without a destination.
 */
function withLoginFragment(returnTo: unknown, hash: string): string | undefined {
  if (typeof returnTo !== 'string' || returnTo === '') return undefined;
  const meaningfulHash = hash.startsWith('#') && hash.length > 1;
  return !returnTo.includes('#') && meaningfulHash ? `${returnTo}${hash}` : returnTo;
}

/**
 * The address that starts a provider's sign-in (a full navigation: the BFF answers with a redirect), with the destination the login page was given (fragment rules above). The BFF
 * is the one that judges it.
 */
export function providerLoginHref(provider: string, returnTo: unknown, hash = ''): string {
  const start = `/api/auth/login/${encodeURIComponent(provider)}`;
  const destination = withLoginFragment(returnTo, hash);
  return destination === undefined ? start : `${start}?${new URLSearchParams({ returnTo: destination }).toString()}`;
}

/**
 * T19: where an agent who is already signed in goes from the login page: the destination it was given (fragment rules above), only when it is a safe page of the panel
 * (`safeReturnTo`, the same rules as the BFF), and the root otherwise. No open redirect: the value comes from the address bar, which anybody can write.
 */
export function signedInDestination(returnTo: unknown, hash = ''): string {
  return safeReturnTo(withLoginFragment(returnTo, hash)) ?? '/';
}
