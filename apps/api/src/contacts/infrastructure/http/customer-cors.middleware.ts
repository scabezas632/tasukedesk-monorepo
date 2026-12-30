import { Inject, Injectable } from '@nestjs/common';
import type { NestMiddleware } from '@nestjs/common';
import { DomainProblemException } from '../../../shared/infrastructure/http/problem-exceptions.js';
import { normalizeOrigin } from '../../../shared/kernel/origin.js';
import type { Option } from '../../../shared/kernel/result.js';
import type { CustomerIdentityLookup, GroupCustomerIdentity, ProductCustomerIdentity } from '../../application/ports/customer-identity.lookup.js';
import { OriginNotAllowedError } from '../../domain/customer-authentication.errors.js';
import { CUSTOMER_IDENTITY_LOOKUP } from '../../contacts.tokens.js';
import { GROUP_KEY_HEADER, PRODUCT_KEY_HEADER } from './widget-key.headers.js';

/** A route the customer's token is accepted on, and the methods it takes (ADR-0044 section 2). No other route ever answers CORS. */
interface CustomerRoute {
  readonly path: RegExp;
  readonly methods: readonly string[];
}

/** The customer routes of ADR-0044: open a ticket, my tickets, read a ticket, write in it, download its files, upload a file, the customer topics or a group's aliases, the customer's form, the academy with the articles the form offers, and the widget's appearance. */
export const CUSTOMER_ROUTES: readonly CustomerRoute[] = [
  { path: /^\/v1\/tickets\/?$/, methods: ['POST'] },
  { path: /^\/v1\/me\/tickets\/?$/, methods: ['GET'] },
  { path: /^\/v1\/me\/topics\/?$/, methods: ['GET'] },
  // ADR-0116 §9: the aliases a group's widget offers, with the topics under each.
  { path: /^\/v1\/me\/aliases\/?$/, methods: ['GET'] },
  // ADR-0118 §10: the custom fields of the customer's form (a group's widget names its alias in the query string).
  { path: /^\/v1\/me\/form\/?$/, methods: ['GET'] },
  // ADR-0173 §4: the bulletins of what the widget shows, and that an incident happens to this customer too.
  { path: /^\/v1\/me\/bulletins\/?$/, methods: ['GET'] },
  { path: /^\/v1\/me\/bulletins\/[^/]+\/affected\/?$/, methods: ['PUT'] },
  // ADR-0170 §2: the academy, a section of it, and its search.
  { path: /^\/v1\/me\/academy(\/sections\/[^/]+)?\/?$/, methods: ['GET'] },
  { path: /^\/v1\/me\/article-search\/?$/, methods: ['POST'] },
  // ADR-0170 §5: a course of it, with the image that was uploaded for it (ADR-0182 §2), and that the customer completed an article.
  { path: /^\/v1\/me\/courses\/[^/]+(\/images\/[^/]+)?\/?$/, methods: ['GET'] },
  { path: /^\/v1\/me\/learning-paths\/[^/]+\/?$/, methods: ['GET'] },
  { path: /^\/v1\/me\/articles\/[^/]+\/completion\/?$/, methods: ['PUT'] },
  // ADR-0170 §6: the exam of an article or of a course, and an attempt at it.
  { path: /^\/v1\/me\/exams\/[^/]+\/?$/, methods: ['GET'] },
  { path: /^\/v1\/me\/exams\/[^/]+\/attempts\/?$/, methods: ['POST'] },
  // ADR-0170 §7: the customer's certificates, one of them, and its name corrected.
  { path: /^\/v1\/me\/certificates\/?$/, methods: ['GET'] },
  { path: /^\/v1\/me\/certificates\/[^/]+(\/(name|public-link))?\/?$/, methods: ['PUT'] },
  // ADR-0170 §10: what the people of the customer's company completed and passed, by person and by content, and one of each.
  { path: /^\/v1\/me\/company-progress\/(people|subjects)(\/[^/]+)?\/?$/, methods: ['GET'] },
  // ADR-0170 §1, §4: the articles offered before a ticket and that they were shown; one of them with its images and where to watch its videos, and that it was read.
  { path: /^\/v1\/me\/article-suggestions(\/shown)?\/?$/, methods: ['POST'] },
  { path: /^\/v1\/me\/articles\/[^/]+(\/(images|videos)\/[^/]+)?\/?$/, methods: ['GET'] },
  { path: /^\/v1\/me\/articles\/[^/]+\/reading\/?$/, methods: ['PUT'] },
  { path: /^\/v1\/tickets\/[^/]+\/?$/, methods: ['GET'] },
  { path: /^\/v1\/tickets\/[^/]+\/messages\/?$/, methods: ['POST'] },
  // A file of the conversation, downloaded by the widget with the customer's token (ADR-0049 §4) and shown inline when it is an image (ADR-0087 §8).
  { path: /^\/v1\/tickets\/[^/]+\/attachments\/[^/]+\/?$/, methods: ['GET'] },
  // A file the customer uploads before the message that carries it (ADR-0111 §1).
  { path: /^\/v1\/me\/attachments\/?$/, methods: ['POST'] },
  // ADR-0162 §3: the limits and types the widget checks before it uploads.
  { path: /^\/v1\/me\/attachments\/rules\/?$/, methods: ['GET'] },
  // The appearance the widget paints before anyone signs in, by its product-key alone (ADR-0107 §18): public, but only to the product's own origins.
  { path: /^\/v1\/widget\/appearance\/?$/, methods: ['GET'] },
];

/** What the widget sends: its token, a JSON body, the key of its product or group (ADR-0116 §2) and the ETag it revalidates (ADR-0107 §18). Nothing else is allowed across origins. */
const ALLOWED_HEADERS = 'authorization, content-type, product-key, group-key, if-none-match';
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

/** ADR-0116 §2: the same, for the group a request of a group's widget names with `group-key`. */
export const RESOLVED_CUSTOMER_GROUP = 'tasukeCustomerGroup';

export interface ResolvedCustomerGroup {
  readonly groupKey: string;
  readonly group: Option<GroupCustomerIdentity>;
}

/** What the middleware reads of a request and writes on a response (Express under Nest), typed here so the context does not depend on Express. */
interface CorsRequest {
  readonly method: string;
  /** The path without the query string. */
  readonly path: string;
  readonly headers: Readonly<Record<string, string | string[] | undefined>>;
  /** The domain of a portal of the academy that it was sent to, if it was one (`customerAddressMiddleware`). */
  readonly academyDomain?: string;
  [RESOLVED_CUSTOMER_PRODUCT]?: ResolvedCustomerProduct;
  [RESOLVED_CUSTOMER_GROUP]?: ResolvedCustomerGroup;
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

/** The name of the host of an origin, or `undefined` for what is no origin. */
function hostNameOf(origin: string | undefined): string | undefined {
  const normalized = normalizeOrigin(origin);
  return normalized === undefined ? undefined : new URL(normalized).hostname;
}

/**
 * CORS of the customer routes, per product (ADR-0044). It only answers the browser; who the customer is stays the guard's (`ContactAuthGuard`).
 *
 * - Every answer of a customer route varies by `Origin`, so no cache serves one product's answer to another's page.
 * - A preflight (`OPTIONS`) cannot name the product (the browser does not send `product-key` on it): it is allowed when ANY active product allows the origin and the
 *   route takes the method asked for, and answered with no CORS header otherwise. It never reaches a controller.
 * - A request with an `Origin` and a `product-key` must come from an origin THAT product allows, or it is refused with 403 `ORIGIN_NOT_ALLOWED` before anything runs.
 *   A request without `Origin` (a server) or without `product-key` (not a customer: an agent or a service, whose guards decide) is left as it is.
 * - ADR-0116 §2: the widget of a product group sends `group-key` instead. The preflight passes when a product OR a group allows the origin; the request must come from an
 *   origin of THE group it names. A request with both keys is left to the guard, with no CORS header: the guard answers its generic 401.
 * - ADR-0176 §4: the page of a portal asks its own domain, so there is nothing to allow: it is left as a request without `Origin` is, and gets no CORS header.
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
        allowed =
          origin !== undefined &&
          asked !== undefined &&
          route.methods.includes(asked) &&
          ((await this.products.isOriginAllowedByAnyProduct(origin)) || (await this.products.isOriginAllowedByAnyGroup(origin)));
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

    if (request.academyDomain !== undefined && hostNameOf(origin) === request.academyDomain) return next();
    const productKey = headerOf(request, PRODUCT_KEY_HEADER.toLowerCase());
    const groupKey = headerOf(request, GROUP_KEY_HEADER.toLowerCase());
    if (origin === undefined || (productKey === undefined && groupKey === undefined) || !route.methods.includes(request.method)) return next();
    if (productKey !== undefined && groupKey !== undefined) return next(); // the guard refuses the two keys together, with its generic 401
    let widget: Option<ProductCustomerIdentity> | Option<GroupCustomerIdentity>;
    try {
      if (groupKey !== undefined) {
        const group = await this.products.findByGroupKey(groupKey);
        request[RESOLVED_CUSTOMER_GROUP] = { groupKey, group };
        widget = group;
      } else {
        const product = await this.products.findByProductKey(productKey as string);
        request[RESOLVED_CUSTOMER_PRODUCT] = { productKey: productKey as string, product };
        widget = product;
      }
    } catch (error) {
      return next(error); // the store failed: a 500 problem, never a request let through nor a 403 that blames the page
    }
    // The same rule as the preflight and the configuration (`normalizeOrigin`): any spelling of an allowed origin is that origin, and `null` or a wildcard is none.
    const normalized = normalizeOrigin(origin);
    const allowed = normalized !== undefined && widget.isSome() && (widget.unwrap().config?.allowedOrigins.includes(normalized) ?? false);
    if (!allowed) return next(new DomainProblemException(new OriginNotAllowedError()));
    response.setHeader('Access-Control-Allow-Origin', origin);
    response.setHeader('Access-Control-Expose-Headers', EXPOSED_HEADERS);
    next();
  }
}
