import { publicPageLocaleOf } from '../../kernel/public-page-locale.js';
import { DEFAULT_PUBLIC_PAGE_APPEARANCE } from '../../kernel/public-page-appearance.js';
import type { CustomerLanguage } from '../../kernel/reply-settings.js';
import { escapeHtml } from './escape-html.js';
import { PUBLIC_PAGE_HEADERS } from './public-page-headers.js';
import { renderPublicPage } from './public-page.js';

/** The pages of the address for the customers: that of a certificate (ADR-0170 §7) and that of the status of a system (ADR-0173 §8). */
const PAGE = /^\/v1\/public\/(?:certificates|status)\//;
const LOGO = /^\/v1\/widget\/logos\//;
/** What answers there: those pages, and the logo they show. */
const PUBLIC = [PAGE, LOGO];
/** What a domain for the status pages has besides the logo: itself, and one ending. */
const ENDING = /^\/([a-z0-9-]*)\/?$/i;

const COPY: Readonly<Record<CustomerLanguage, { readonly title: string; readonly next: string }>> = {
  es: { title: 'Esta página no existe', next: 'Revisa que la dirección esté completa.' },
  en: { title: 'This page does not exist', next: 'Check that the address is complete.' },
};

export interface InstallationAddresses {
  /** `CUSTOMER_PUBLIC_URL`; `undefined` when the installation has no address for its customers. */
  readonly customers: string | undefined;
  /** `API_PUBLIC_URL`, or `PUBLIC_URL` in its place. */
  readonly api: string | undefined;
  /** The names of the domains in `STATUS_PUBLIC_URLS`. */
  readonly status: readonly string[];
}

/** What the middleware reads of Express's request and writes on it. */
export interface AddressedRequest {
  readonly method: string;
  readonly path: string;
  url: string;
  /** The host it was sent to, maybe with its port; the one a trusted proxy forwards, when there is one (`trust proxy`). */
  readonly host: string | undefined;
  readonly headers: { readonly 'accept-language'?: string | undefined };
  /** The domain for the status pages it was sent to, if it was one of them: only this middleware says so. */
  statusDomain?: string;
}
interface PageSink {
  statusCode: number;
  setHeader(name: string, value: string): unknown;
  end(body?: string): unknown;
}

/** A host as it is compared: with no case, nor port, which a proxy may leave out, nor the dot that ends a whole name. Each one of these addresses is another name (`parseCustomerPublicUrlEnv`, `parseStatusPublicUrlsEnv`). */
const hostOf = (host: string): string => host.toLowerCase().replace(/:\d+$/, '').replace(/\.$/, '');

/**
 * ADR-0170 §8: the address for the customers serves the public pages and nothing else, so what is public is in another origin than the session of the team. A link that was shared with the address
 * of the installation, before there was one for the customers, leads there. Any other host is left as it was: a proxy may write its own, and a probe asks by the address of the machine.
 * ADR-0173 §8: a domain for the status pages serves them at short addresses, `/` and `/<ending>`, which become the route of the API here, and not even a certificate besides.
 * Registered before the routes (`configureApp`).
 */
export function customerAddressMiddleware({ customers, api, status }: InstallationAddresses) {
  const [customersHost, apiHost] = [customers, api].map((url) => (url === undefined ? undefined : hostOf(new URL(url).host)));
  const statusHosts = new Set(status);
  return (request: AddressedRequest, response: PageSink, next: () => void): void => {
    if (request.host === undefined) return next();
    const host = hostOf(request.host);
    if (statusHosts.has(host)) {
      const ending = ENDING.exec(request.path)?.[1];
      if (ending === undefined) return LOGO.test(request.path) ? next() : notFound(request, response);
      request.statusDomain = host;
      request.url = `/v1/public/status${ending === '' ? '' : `/${ending}`}`;
      return next();
    }
    if (customers === undefined) return next();
    if (host === customersHost) return PUBLIC.some((pattern) => pattern.test(request.path)) ? next() : notFound(request, response);
    if (host !== apiHost || !PAGE.test(request.path)) return next();
    answer(response, 301, { Location: `${customers}${request.path}` });
  };
}

function notFound(request: AddressedRequest, response: PageSink): void {
  const locale = publicPageLocaleOf(request.headers['accept-language']);
  const { title, next } = COPY[locale];
  const page = renderPublicPage({ locale, title, productName: '', appearance: DEFAULT_PUBLIC_PAGE_APPEARANCE }, `<h1>${escapeHtml(title)}</h1><p class="message">${escapeHtml(next)}</p>`);
  answer(response, 404, { 'Content-Type': 'text/html; charset=utf-8' }, page);
}

function answer(response: PageSink, status: number, headers: Readonly<Record<string, string>>, body?: string): void {
  for (const [name, value] of Object.entries({ ...PUBLIC_PAGE_HEADERS, ...headers })) response.setHeader(name, value);
  response.statusCode = status;
  response.end(body);
}
