import { applyDecorators, Header } from '@nestjs/common';

/**
 * ADR-0145 §9, ADR-0163 §6: what every page a customer opens from an e-mail answers with. Its address carries a token, so it stays out of caches, referrers and search
 * engines; and the page runs nothing, loads only a logo from this API and is in no frame. One with a script says which (`publicPageHeadersWith`).
 */
export const PUBLIC_PAGE_HEADERS: Readonly<Record<string, string>> = {
  'Cache-Control': 'no-store',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'X-Robots-Tag': 'noindex',
  'Content-Security-Policy': "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
};

/** ADR-0163 §9: the headers of a page with one script, by its hash (`'sha256-…'`), which may only talk to the address it came from. */
export const publicPageHeadersWith = (scriptSource: string): Readonly<Record<string, string>> => ({
  ...PUBLIC_PAGE_HEADERS,
  'Content-Security-Policy': `${PUBLIC_PAGE_HEADERS['Content-Security-Policy'] ?? ''}; script-src ${scriptSource}; connect-src 'self'`,
});

/** Puts `PUBLIC_PAGE_HEADERS` on the answers of a route, a redirect included. */
export const PublicPageHeaders = (): MethodDecorator => applyDecorators(...Object.entries(PUBLIC_PAGE_HEADERS).map(([name, value]) => Header(name, value)));
