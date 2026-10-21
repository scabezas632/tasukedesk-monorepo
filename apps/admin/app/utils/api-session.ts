import { CSRF_HEADER } from '../../shared/utils/csrf-header';
import { TENANT_SUSPENDED } from '../../shared/utils/login-error-codes';
import { redirectToLogin, sessionEndReason } from './login-redirect';
import type { SessionEndReason } from './login-redirect';
import { problemCode } from './problem';

/** Where the unwrapped `$fetch` is kept, on the object that holds the global one: shared by every run of the install, however the module was loaded. */
const ORIGINAL = Symbol.for('tasuke.api-session.original');

interface FetchHolder {
  $fetch: { create: (defaults: Record<string, unknown>) => FetchHolder['$fetch'] };
  [ORIGINAL]?: FetchHolder['$fetch'];
}

/**
 * Installs the handler of the BFF's answers on the global `$fetch`: the CSRF header on every request and, on a 401, the end of the session (the user goes to /login). Idempotent: the
 * original `$fetch` is kept the first time, and every run derives from it, so a second run (hot reload, a second app) replaces the wrapper instead of wrapping the wrapper, which would
 * send the header twice and navigate twice. `onSessionEnded` runs before the navigation, with the reason when the login page has one to show: F85, the reason any answer gave before,
 * since the requests still in flight when the BFF ended the session for a reason get the plain 401 of an ended session. T19: the login page names the page the session ended on
 * (`currentPage`, its path, query and fragment), so signing in again comes back to it.
 */
export function installApiSession(
  target: FetchHolder,
  navigate: (path: string) => unknown,
  onSessionEnded: (reason: SessionEndReason | undefined) => void = () => undefined,
  currentPage: () => string | undefined = browserPage,
): void {
  const original = (target[ORIGINAL] ??= target.$fetch);
  target.$fetch = original.create({
    headers: { [CSRF_HEADER]: '1' },
    onResponseError({ response }: { response: { status: number; _data?: unknown } }) {
      if (response.status !== 401) return;
      // F84: the BFF ended the session because the organization is suspended; the login page says so (any other 401 is an ended session).
      const reason = sessionEndReason(problemCode({ data: response._data }) === TENANT_SUSPENDED ? TENANT_SUSPENDED : undefined);
      onSessionEnded(reason); // what the client holds for this agent goes first: the login page must not be able to show it
      void redirectToLogin(navigate, reason, currentPage()).catch(() => undefined); // a navigation the router cancelled (or replaced by one with the reason) is not a failure of the request
    },
  });
}

/**
 * The page the browser shows: what the router's `fullPath` holds in the panel's history mode (served from the root), fragment included. Undefined outside a browser. Whatever it
 * holds is judged before it is carried (`loginLocation`), and again by the BFF.
 */
function browserPage(): string | undefined {
  const location = (globalThis as { location?: { pathname: string; search: string; hash: string } }).location;
  return location === undefined ? undefined : `${location.pathname}${location.search}${location.hash}`;
}
