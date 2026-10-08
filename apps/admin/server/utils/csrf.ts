
const SAFE_METHODS: ReadonlySet<string> = new Set(['GET', 'HEAD', 'OPTIONS']);
/** The one mutating route a cross-site page legitimately posts to: the identity provider's form_post. It is protected by its own sealed `state`, not by origin. */
const CALLBACK_PATH = '/api/auth/callback';

export interface CsrfInput {
  readonly method: string;
  readonly pathname: string;
  /** The `Origin` header of the request. */
  readonly origin: string | undefined;
  /** The public origin of the panel. */
  readonly expectedOrigin: string;
  readonly csrfHeader: string | undefined;
}

/**
 * Origin check plus a custom header on every mutating BFF route (`/api/**`). Both, on purpose: a browser sends `Origin` on every POST, so a missing or
 * foreign one is refused (this stops cross-site forms and fetches), and the custom header cannot be set cross-origin without a preflight (this still
 * holds if an `Origin` check is ever bypassed, for instance by a proxy that rewrites it). `SameSite=Lax` on the session cookie is the third layer.
 * Returns the refusal code, or `undefined` when the request may go on.
 */
export function csrfRefusal(input: CsrfInput): 'CROSS_ORIGIN_REJECTED' | 'CSRF_HEADER_MISSING' | undefined {
  if (SAFE_METHODS.has(input.method.toUpperCase())) return undefined;
  if (!input.pathname.startsWith('/api/')) return undefined;
  if (input.pathname === CALLBACK_PATH) return undefined;
  if (input.origin !== input.expectedOrigin) return 'CROSS_ORIGIN_REJECTED';
  if (input.csrfHeader === undefined || input.csrfHeader === '') return 'CSRF_HEADER_MISSING';
  return undefined;
}
