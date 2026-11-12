import { Inject, Injectable } from '@nestjs/common';
import type { NestMiddleware } from '@nestjs/common';
import { DomainProblemException } from '../../../shared/infrastructure/http/problem-exceptions.js';
import { normalizeOrigin } from '../../../shared/kernel/origin.js';
import type { Option } from '../../../shared/kernel/result.js';
import type { CustomerIdentityLookup, ProductCustomerIdentity } from '../../application/ports/customer-identity.lookup.js';
import { OriginNotAllowedError } from '../../domain/customer-authentication.errors.js';
import { CUSTOMER_IDENTITY_LOOKUP } from '../../contacts.tokens.js';
import { PRODUCT_KEY_HEADER } from './product-key.header.js';

/** A route the customer's token is accepted on, and the methods it takes (ADR-0044 section 2). No other route ever answers CORS. */
interface CustomerRoute {
  readonly path: RegExp;
  readonly methods: readonly string[];
}

/** The customer routes of ADR-0044: open a ticket, my tickets, read a ticket, write in it, download its files, the customer topics, and the widget's appearance. */
export const CUSTOMER_ROUTES: readonly CustomerRoute[] = [
  { path: /^\/v1\/tickets\/?$/, methods: ['POST'] },
  { path: /^\/v1\/me\/tickets\/?$/, methods: ['GET'] },
  { path: /^\/v1\/me\/topics\/?$/, methods: ['GET'] },
  { path: /^\/v1\/tickets\/[^/]+\/?$/, methods: ['GET'] },
  { path: /^\/v1\/tickets\/[^/]+\/messages\/?$/, methods: ['POST'] },
  // A file of the conversation, downloaded by the widget with the customer's token (ADR-0049 §4) and shown inline when it is an image (ADR-0087 §8).
  { path: /^\/v1\/tickets\/[^/]+\/attachments\/[^/]+\/?$/, methods: ['GET'] },
  // The appearance the widget paints before anyone signs in, by its product-key alone (ADR-0107 §18): public, but only to the product's own origins.
  { path: /^\/v1\/widget\/appearance\/?$/, methods: ['GET'] },
];

/** What the widget sends: its token, a JSON body, the key of its product and the ETag it revalidates (ADR-0107 §18). Nothing else is allowed across origins. */
const ALLOWED_HEADERS = 'authorization, content-type, product-key, if-none-match';
/** What a page may read of a customer answer besides the safe-listed headers: the ETag it sends back in `If-None-Match`. */
const EXPOSED_HEADERS = 'ETag';
/** Ten minutes (ADR-0044): a browser asks again at most this often for a route. */
const MAX_AGE_SECONDS = '600';

/**
 * Where the middleware leaves the product it read for a request with a `product-key`, so `ContactAuthGuard` does not read it again (one store read per browser request).
 * The key it was read for travels with it: the guard uses it only for the same key.
 */
export const RESOLVED_CUSTOMER_PRODUCT = 'tasukeCustomerProduct';

export interface ResolvedCustomerProduct {
  readonly productKey: string;
  readonly product: Option<ProductCustomerIdentity>;
}

/** What the middleware reads of a request and writes on a response (Express under Nest), typed here so the context does not depend on Express. */
interface CorsRequest {
  readonly method: string;
  /** The path without the query string. */
  readonly path: string;
  readonly headers: Readonly<Record<string, string | string[] | undefined>>;
  [RESOLVED_CUSTOMER_PRODUCT]?: ResolvedCustomerProduct;
}
interface CorsResponse {
  getHeader(name: string): number | string | string[] | undefined;
  setHeader(name: string, value: string): unknown;
  statusCode: number;
  end(): unknown;
}
type Next = (error?: unknown) => void;

const routeOf = (path: string): CustomerRoute | undefined => CUSTOMER_ROUTES.find((route) => route.path.test(path));
/** Adds `Origin` to the `Vary` header, keeping what another layer put there. */
function varyByOrigin(response: CorsResponse): void {
  const current = response.getHeader('Vary');
  const values = (Array.isArray(current) ? current.join(',') : String(current ?? '')).split(',').map((value) => value.trim()).filter((value) => value !== '');
  if (!values.some((value) => value.toLowerCase() === 'origin' || value === '*')) values.push('Origin');
  response.setHeader('Vary', values.join(', '));
}
const headerOf = (request: CorsRequest, name: string): string | undefined => {
  const value = request.headers[name];
  return typeof value === 'string' ? value : undefined;
};

/**
 * CORS of the customer routes, per product (ADR-0044). It only answers the browser; who the customer is stays the guard's (`ContactAuthGuard`).
 *
 * - Every answer of a customer route varies by `Origin`, so no cache serves one product's answer to another's page.
 * - A preflight (`OPTIONS`) cannot name the product (the browser does not send `product-key` on it): it is allowed when ANY active product allows the origin and the
 *   route takes the method asked for, and answered with no CORS header otherwise. It never reaches a controller.
 * - A request with an `Origin` and a `product-key` must come from an origin THAT product allows, or it is refused with 403 `ORIGIN_NOT_ALLOWED` before anything runs.
 *   A request without `Origin` (a server) or without `product-key` (not a customer: an agent or a service, whose guards decide) is left as it is.
 * - `Access-Control-Allow-Origin` repeats the allowed origin, never `*`; `Access-Control-Allow-Credentials` is never sent (the token travels in a header, not a cookie).
 */
@Injectable()
export class CustomerCorsMiddleware implements NestMiddleware {
  constructor(@Inject(CUSTOMER_IDENTITY_LOOKUP) private readonly products: CustomerIdentityLookup) {}

  async use(request: CorsRequest, response: CorsResponse, next: Next): Promise<void> {
    const route = routeOf(request.path);
    if (route === undefined) return next();
    varyByOrigin(response);
    const origin = headerOf(request, 'origin');

    if (request.method === 'OPTIONS') {
      const asked = headerOf(request, 'access-control-request-method')?.toUpperCase();
      let allowed: boolean;
      try {
        allowed = origin !== undefined && asked !== undefined && route.methods.includes(asked) && (await this.products.isOriginAllowedByAnyProduct(origin));
      } catch (error) {
        return next(error); // the store failed: a 500 problem, never an origin allowed by default
      }
      if (allowed && origin !== undefined) {
        response.setHeader('Access-Control-Allow-Origin', origin);
        response.setHeader('Access-Control-Allow-Methods', route.methods.join(', '));
        response.setHeader('Access-Control-Allow-Headers', ALLOWED_HEADERS);
        response.setHeader('Access-Control-Max-Age', MAX_AGE_SECONDS);
      }
      response.statusCode = 204;
      response.end();
      return;
    }

    const productKey = headerOf(request, PRODUCT_KEY_HEADER.toLowerCase());
    if (origin === undefined || productKey === undefined || !route.methods.includes(request.method)) return next();
    let product: Option<ProductCustomerIdentity>;
    try {
      product = await this.products.findByProductKey(productKey);
    } catch (error) {
      return next(error); // the store failed: a 500 problem, never a request let through nor a 403 that blames the page
    }
    request[RESOLVED_CUSTOMER_PRODUCT] = { productKey, product };
    // The same rule as the preflight and the configuration (`normalizeOrigin`): any spelling of an allowed origin is that origin, and `null` or a wildcard is none.
    const normalized = normalizeOrigin(origin);
    const allowed = normalized !== undefined && product.isSome() && (product.unwrap().config?.allowedOrigins.includes(normalized) ?? false);
    if (!allowed) return next(new DomainProblemException(new OriginNotAllowedError()));
    response.setHeader('Access-Control-Allow-Origin', origin);
    response.setHeader('Access-Control-Expose-Headers', EXPOSED_HEADERS);
    next();
  }
}
