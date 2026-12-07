/** RFC 6797: browsers keep using https for this host for a year. A browser ignores it on a plain http answer (§8.1), so an http trial on localhost is unaffected. */
export const STRICT_TRANSPORT_SECURITY = 'max-age=31536000';

/** What the middleware writes on Express's response. */
interface HeaderSink {
  setHeader(name: string, value: string): unknown;
}

/**
 * The baseline headers of every answer of the API, the ones no route matches included: the load balancer sends `/v1` straight to the API and adds none (ZAP scan
 * of 2026-12-07). `nosniff` keeps a browser from reading a JSON answer as anything else; a route that serves a file still writes its own headers over these
 * (the widget bundle its CORS, a logo or an attachment its CSP). Registered before the routes (`configureApp`).
 */
export function securityHeadersMiddleware() {
  return (_request: unknown, response: HeaderSink, next: () => void): void => {
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Strict-Transport-Security', STRICT_TRANSPORT_SECURITY);
    next();
  };
}
