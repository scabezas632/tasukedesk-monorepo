import { applyDecorators, Header } from '@nestjs/common';

/**
 * ADR-0145 §9, ADR-0163 §6: what every page a customer opens from an e-mail answers with. Its address carries a token, so it stays out of caches, referrers and search
 * engines; and the page runs nothing, loads only a logo from this API and is in no frame.
 */
export const PUBLIC_PAGE_HEADERS: Readonly<Record<string, string>> = {
  'Cache-Control': 'no-store',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'X-Robots-Tag': 'noindex',
  'Content-Security-Policy': "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
};

/** Puts `PUBLIC_PAGE_HEADERS` on the answers of a route, a redirect included. */
export const PublicPageHeaders = (): MethodDecorator => applyDecorators(...Object.entries(PUBLIC_PAGE_HEADERS).map(([name, value]) => Header(name, value)));
