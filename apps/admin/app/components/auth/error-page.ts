import type { TasuPose } from '../ui/UiTasu.vue';

/** The way out of the error page: to the inbox for whoever has a session in this browser, to the sign-in for anybody else. */
export interface ErrorPageExit {
  readonly to: '/inbox' | '/login';
  readonly key: 'errorPage.toInbox' | 'errorPage.toLogin';
}

/** What the panel's error page (`app/error.vue`, proposal 1) shows. */
export interface ErrorPageView {
  readonly kind: 'notFound' | 'failed';
  /** The HTTP status, the only thing of the error itself the page says. */
  readonly status: number;
  /** On a 404 only: the path that matched no page (no query, no fragment). */
  readonly path: string | undefined;
  readonly pose: TasuPose;
  /** A failure may pass if the page is shown again; a page that does not exist will not. */
  readonly retry: boolean;
  readonly exit: ErrorPageExit;
}

const field = (value: unknown, name: string): unknown => (typeof value === 'object' && value !== null ? (value as Record<string, unknown>)[name] : undefined);

/** `status` in Nuxt 4, `statusCode` before; anything that is not an error status of HTTP is a failure of the panel itself, a 500. */
function statusOf(error: unknown): number {
  const status = field(error, 'status') ?? field(error, 'statusCode');
  return typeof status === 'number' && Number.isInteger(status) && status >= 400 && status <= 599 ? status : 500;
}

/** The path alone, without the query or the fragment: those repeat whatever the link carried, which the page has no reason to show. */
const pathOnly = (value: unknown): string | undefined => (typeof value === 'string' && value.startsWith('/') ? value.split(/[?#]/, 1)[0] : undefined);

/**
 * Reads the error Nuxt hands the page. Only the status is taken from it, and the path on a 404 (the router puts the address it could not match in `data.path`; `currentPath`, the page the
 * browser shows, stands in when it does not): never the status text, the message, a stack or a problem detail, which may carry internal details.
 */
export function errorPage(error: unknown, signedIn: boolean, currentPath?: string): ErrorPageView {
  const status = statusOf(error);
  const notFound = status === 404;
  const exit: ErrorPageExit = signedIn ? { to: '/inbox', key: 'errorPage.toInbox' } : { to: '/login', key: 'errorPage.toLogin' };
  return {
    kind: notFound ? 'notFound' : 'failed',
    status,
    path: notFound ? (pathOnly(field(field(error, 'data'), 'path')) ?? pathOnly(currentPath)) : undefined,
    pose: notFound ? 'searching' : 'fixing',
    retry: !notFound,
    exit,
  };
}
