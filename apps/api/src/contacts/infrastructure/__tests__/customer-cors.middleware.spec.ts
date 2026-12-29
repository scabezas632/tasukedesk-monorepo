import { describe, expect, it, vi } from 'vitest';
import { DomainProblemException } from '../../../shared/infrastructure/http/problem-exceptions.js';
import { None, Some } from '../../../shared/kernel/result.js';
import type { CustomerIdentityLookup, GroupCustomerIdentity, ProductCustomerIdentity } from '../../application/ports/customer-identity.lookup.js';
import { OriginNotAllowedError } from '../../domain/customer-authentication.errors.js';
import { CUSTOMER_ROUTES, CustomerCorsMiddleware, RESOLVED_CUSTOMER_GROUP, RESOLVED_CUSTOMER_PRODUCT } from '../http/customer-cors.middleware.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const GROUP = '00000000-0000-7000-8000-0000000000ee';
const ALLOWED = 'https://app.acme.example.com';
const PORTAL = 'https://portal.acme.example.com';
const identity: ProductCustomerIdentity = {
  tenantId: TEST_TENANT_ID,
  productId: PRODUCT,
  config: { owner: { productId: PRODUCT }, issuer: 'https://auth.acme.example.com', jwksUri: 'https://auth.acme.example.com/jwks.json', publicKeys: [], algorithms: ['ES256'], allowedOrigins: [ALLOWED] },
};

const groupIdentity: GroupCustomerIdentity = {
  tenantId: TEST_TENANT_ID,
  groupId: GROUP,
  config: { owner: { groupId: GROUP }, issuer: 'https://auth.portal.example.com', jwksUri: 'https://auth.portal.example.com/jwks.json', publicKeys: [], algorithms: ['ES256'], allowedOrigins: [PORTAL] },
};

function lookupOf(overrides: Partial<CustomerIdentityLookup> = {}) {
  const findByProductKey = vi.fn<CustomerIdentityLookup['findByProductKey']>(() => Promise.resolve(Some(identity)));
  // The real directory's rule (products: `isOriginAllowedByAnyProduct` normalizes with the same kernel function); here, one allowed origin.
  const isOriginAllowedByAnyProduct = vi.fn<CustomerIdentityLookup['isOriginAllowedByAnyProduct']>((origin) => Promise.resolve(origin.toLowerCase().replace(/:443$/, '') === ALLOWED));
  // ADR-0116 §2: a group allows its own origins; here, the portal only.
  const findByGroupKey = vi.fn<CustomerIdentityLookup['findByGroupKey']>((key) => Promise.resolve(key === GROUP ? Some(groupIdentity) : None));
  const isOriginAllowedByAnyGroup = vi.fn<CustomerIdentityLookup['isOriginAllowedByAnyGroup']>((origin) => Promise.resolve(origin === PORTAL));
  return { findByProductKey, isOriginAllowedByAnyProduct, findByGroupKey, isOriginAllowedByAnyGroup, ...overrides };
}

function run(lookup: CustomerIdentityLookup, request: { method: string; path: string; headers: Record<string, string> }) {
  const headers: Record<string, string> = {};
  const response = {
    statusCode: 200,
    getHeader: (name: string) => headers[name.toLowerCase()],
    setHeader: (name: string, value: string) => void (headers[name.toLowerCase()] = value),
    end: vi.fn(),
  };
  const next = vi.fn<(error?: unknown) => void>();
  const req: Record<string, unknown> = { ...request };
  return new CustomerCorsMiddleware(lookup).use(req as never, response, next).then(() => ({ headers, response, next, request: req }));
}
const real = (origin: string, productKey = PRODUCT) => ({ method: 'GET', path: '/v1/me/tickets', headers: { origin, 'product-key': productKey } });
const preflight = (origin: string) => ({ method: 'OPTIONS', path: '/v1/me/tickets', headers: { origin, 'access-control-request-method': 'GET' } });

describe('CustomerCorsMiddleware (ADR-0044)', () => {
  // R2: the preflight and the request that follows decide with ONE rule of what an origin is: any spelling of an allowed origin passes both, and the same values fail both.
  it.each(['https://app.acme.example.com', 'HTTPS://App.ACME.example.com', 'https://app.acme.example.com:443'])('lets %s through the preflight and the request alike', async (origin) => {
    const lookup = lookupOf();
    expect((await run(lookup, preflight(origin))).headers['access-control-allow-origin']).toBe(origin);
    const { headers, next } = await run(lookup, real(origin));
    expect(next).toHaveBeenCalledWith();
    expect(headers['access-control-allow-origin']).toBe(origin);
  });

  it.each(['null', 'https://app.acme.example.com/', 'https://*.acme.example.com', 'http://app.acme.example.com'])('refuses %s on the request with 403 ORIGIN_NOT_ALLOWED', async (origin) => {
    const { headers, next } = await run(lookupOf(), real(origin));
    const error = next.mock.calls[0]?.[0];
    expect(error).toBeInstanceOf(DomainProblemException);
    expect((error as DomainProblemException).domainError).toBeInstanceOf(OriginNotAllowedError);
    expect(headers['access-control-allow-origin']).toBeUndefined();
  });

  // ADR-0176 §4: the page of a portal of the academy asks its own domain.
  it('leaves the page of a portal alone at its own domain, and allows it nothing across origins', async () => {
    const own = async (origin: string, academyDomain?: string) => {
      const { headers, next } = await run(lookupOf(), { ...real(origin), path: '/v1/me/article-search', method: 'POST', ...(academyDomain === undefined ? {} : { academyDomain }) });
      expect(headers['access-control-allow-origin']).toBeUndefined();
      return next.mock.calls[0]?.[0] === undefined ? 'next' : 'refused';
    };
    expect(await own('https://academy.example.org', 'academy.example.org')).toBe('next');
    for (const origin of ['https://evil.example', 'https://academy.example.org.evil.example', 'http://academy.example.org', 'null']) expect(await own(origin, 'academy.example.org')).toBe('refused');
    expect(await own('https://academy.example.org')).toBe('refused'); // sent to another address
  });

  it('refuses a request for a product it does not know', async () => {
    const { next } = await run(lookupOf({ findByProductKey: () => Promise.resolve(None) }), real(ALLOWED));
    expect((next.mock.calls[0]?.[0] as DomainProblemException).domainError).toBeInstanceOf(OriginNotAllowedError);
  });

  // R4: a store that fails is the server's failure (a 500 Problem through the filter), never a request let through, a CORS allow or a 403 that blames the page.
  it('hands a failure of the product store to the error handling, letting nothing through and allowing no origin', async () => {
    const outage = new Error('store down');
    const failing = lookupOf({ findByProductKey: () => Promise.reject(outage), isOriginAllowedByAnyProduct: () => Promise.reject(outage) });
    const onRequest = await run(failing, real(ALLOWED));
    expect(onRequest.next).toHaveBeenCalledExactlyOnceWith(outage);
    expect(onRequest.headers['access-control-allow-origin']).toBeUndefined();
    const onPreflight = await run(failing, preflight(ALLOWED));
    expect(onPreflight.next).toHaveBeenCalledExactlyOnceWith(outage);
    expect(onPreflight.headers['access-control-allow-origin']).toBeUndefined();
    expect(onPreflight.response.end).not.toHaveBeenCalled();
  });

  // R4: the product the middleware read is handed to the guard on the request, so a browser request reads the product once.
  it('leaves the product it read on the request, for the guard', async () => {
    const lookup = lookupOf();
    const { request } = await run(lookup, real(ALLOWED));
    const left = request[RESOLVED_CUSTOMER_PRODUCT] as { productKey: string; product: { unwrap(): unknown } };
    expect(left.productKey).toBe(PRODUCT);
    expect(left.product.unwrap()).toEqual(identity);
    expect(lookup.findByProductKey).toHaveBeenCalledTimes(1);
  });

  // ADR-0107 §18: the public read of the widget appearance answers across origins like the customer routes, and its ETag is revalidated by the widget.
  describe('the widget appearance (GET /v1/widget/appearance)', () => {
    const appearance = (origin: string) => ({ method: 'GET', path: '/v1/widget/appearance', headers: { origin, 'product-key': PRODUCT } });

    it('is a customer route: the preflight allows GET from an allowed origin, with if-none-match among the headers', async () => {
      const { headers } = await run(lookupOf(), { method: 'OPTIONS', path: '/v1/widget/appearance', headers: { origin: ALLOWED, 'access-control-request-method': 'GET' } });
      expect(headers['access-control-allow-origin']).toBe(ALLOWED);
      expect(headers['access-control-allow-methods']).toBe('GET');
      expect(headers['access-control-allow-headers']).toBe('authorization, content-type, product-key, group-key, if-none-match');
    });

    it('serves an origin of its product, exposing the ETag to the page and varying by Origin', async () => {
      const { headers, next } = await run(lookupOf(), appearance(ALLOWED));
      expect(next).toHaveBeenCalledWith();
      expect(headers['access-control-allow-origin']).toBe(ALLOWED);
      expect(headers['access-control-expose-headers']).toBe('ETag');
      expect(headers['vary']).toBe('Origin');
    });

    it('refuses an origin its product does not allow, exposing nothing', async () => {
      const { headers, next } = await run(lookupOf(), appearance('https://evil.example.org'));
      expect((next.mock.calls[0]?.[0] as DomainProblemException).domainError).toBeInstanceOf(OriginNotAllowedError);
      expect(headers['access-control-expose-headers']).toBeUndefined();
    });

    it('takes no other method', async () => {
      const { headers } = await run(lookupOf(), { method: 'OPTIONS', path: '/v1/widget/appearance', headers: { origin: ALLOWED, 'access-control-request-method': 'PUT' } });
      expect(headers['access-control-allow-origin']).toBeUndefined();
    });
  });

  // ADR-0162 §3: without CORS the widget never learns the limits of the installation and keeps the default ones.
  it('serves the attachment rules (GET /v1/me/attachments/rules) as a customer route', async () => {
    const { headers } = await run(lookupOf(), { method: 'OPTIONS', path: '/v1/me/attachments/rules', headers: { origin: ALLOWED, 'access-control-request-method': 'GET' } });
    expect(headers['access-control-allow-origin']).toBe(ALLOWED);
    expect(headers['access-control-allow-methods']).toBe('GET');
  });

  // ADR-0111 §1: the widget uploads a customer's file before the message that carries it; without CORS the browser blocks the upload as a network failure.
  describe('a customer upload (POST /v1/me/attachments)', () => {
    it('is a customer route: the preflight allows POST from an allowed origin', async () => {
      const { headers } = await run(lookupOf(), { method: 'OPTIONS', path: '/v1/me/attachments', headers: { origin: ALLOWED, 'access-control-request-method': 'POST' } });
      expect(headers['access-control-allow-origin']).toBe(ALLOWED);
      expect(headers['access-control-allow-methods']).toBe('POST');
    });

    it('serves an origin of its product and refuses any other', async () => {
      const upload = (origin: string) => ({ method: 'POST', path: '/v1/me/attachments', headers: { origin, 'product-key': PRODUCT } });
      const allowed = await run(lookupOf(), upload(ALLOWED));
      expect(allowed.next).toHaveBeenCalledWith();
      expect(allowed.headers['access-control-allow-origin']).toBe(ALLOWED);
      const refused = await run(lookupOf(), upload('https://evil.example.org'));
      expect((refused.next.mock.calls[0]?.[0] as DomainProblemException).domainError).toBeInstanceOf(OriginNotAllowedError);
    });
  });

  it('exposes the ETag on every customer route it serves, so the page can read it', async () => {
    expect((await run(lookupOf(), real(ALLOWED))).headers['access-control-expose-headers']).toBe('ETag');
  });

  // ADR-0116 §2, §9: the widget of a group calls the same customer routes with `group-key`; the preflight cannot name it, so it passes when a product OR a group allows the
  // origin, and the request that follows must come from an origin of THE group it names.
  describe('a group widget (group-key, ADR-0116)', () => {
    const groupRequest = (origin: string, groupKey = GROUP) => ({ method: 'GET', path: '/v1/me/tickets', headers: { origin, 'group-key': groupKey } });

    it('lets a preflight through for an origin only a group allows', async () => {
      const lookup = lookupOf();
      const { headers } = await run(lookup, preflight(PORTAL));
      expect(headers['access-control-allow-origin']).toBe(PORTAL);
      expect(headers['access-control-allow-headers']).toContain('group-key');
      expect((await run(lookup, preflight('https://evil.example.org'))).headers['access-control-allow-origin']).toBeUndefined();
    });

    it('lets a request from an origin of its group through, and leaves the group it read for the guard', async () => {
      const lookup = lookupOf();
      const { headers, next, request } = await run(lookup, groupRequest(PORTAL));
      expect(next).toHaveBeenCalledWith();
      expect(headers['access-control-allow-origin']).toBe(PORTAL);
      expect((request[RESOLVED_CUSTOMER_GROUP] as { groupKey: string; group: { unwrap(): unknown } }).group.unwrap()).toEqual(groupIdentity);
      expect(lookup.findByProductKey).not.toHaveBeenCalled();
    });

    it.each([
      ['an origin only a product allows', ALLOWED, GROUP],
      ['a group it does not know', PORTAL, '00000000-0000-7000-8000-0000000000ef'],
    ])('refuses %s with 403 ORIGIN_NOT_ALLOWED', async (_, origin, groupKey) => {
      const { headers, next } = await run(lookupOf(), groupRequest(origin, groupKey));
      expect((next.mock.calls[0]?.[0] as DomainProblemException).domainError).toBeInstanceOf(OriginNotAllowedError);
      expect(headers['access-control-allow-origin']).toBeUndefined();
    });

    it('leaves a request with both keys to the guard (its generic 401), reading neither and allowing no origin', async () => {
      const lookup = lookupOf();
      const { headers, next } = await run(lookup, { method: 'GET', path: '/v1/me/tickets', headers: { origin: PORTAL, 'group-key': GROUP, 'product-key': PRODUCT } });
      expect(next).toHaveBeenCalledWith();
      expect(headers['access-control-allow-origin']).toBeUndefined();
      expect(lookup.findByGroupKey).not.toHaveBeenCalled();
      expect(lookup.findByProductKey).not.toHaveBeenCalled();
    });

    // R4, as for products: a group store that fails is a 500 through the error handling, never an origin allowed by default nor a 403 that blames the page.
    it('hands a failure of the group origin lookup on the preflight to the error handling, allowing no origin', async () => {
      const outage = new Error('store down');
      const { headers, next, response } = await run(lookupOf({ isOriginAllowedByAnyGroup: () => Promise.reject(outage) }), preflight(PORTAL));
      expect(next).toHaveBeenCalledExactlyOnceWith(outage);
      expect(headers['access-control-allow-origin']).toBeUndefined();
      expect(response.end).not.toHaveBeenCalled();
    });

    it('hands a failure of the group store on the request to the error handling, letting nothing through', async () => {
      const outage = new Error('store down');
      const { headers, next, request } = await run(lookupOf({ findByGroupKey: () => Promise.reject(outage) }), groupRequest(PORTAL));
      expect(next).toHaveBeenCalledExactlyOnceWith(outage);
      expect(headers['access-control-allow-origin']).toBeUndefined();
      expect(request[RESOLVED_CUSTOMER_GROUP]).toBeUndefined();
    });

    it('answers CORS on the customer form (GET /v1/me/form), the alias it names in the query string', () => {
      expect(CUSTOMER_ROUTES.some((route) => route.path.test('/v1/me/form') && route.methods.includes('GET'))).toBe(true);
    });

    it.each([
      ['GET', '/v1/me/academy'],
      ['GET', '/v1/me/academy/sections/s1'],
      ['POST', '/v1/me/article-search'],
      ['GET', '/v1/me/courses/p1'],
      ['GET', '/v1/me/learning-paths/p1'],
      ['PUT', '/v1/me/articles/a1/completion'],
      ['GET', '/v1/me/exams/a1'],
      ['POST', '/v1/me/exams/a1/attempts'],
      ['GET', '/v1/me/certificates'],
      ['PUT', '/v1/me/certificates/a1'],
      ['PUT', '/v1/me/certificates/a1/name'],
      ['PUT', '/v1/me/certificates/a1/public-link'],
    ])('answers CORS on the academy of the customer (%s %s, ADR-0170 §5 to §8), and with no other method', (method, path) => {
      expect(CUSTOMER_ROUTES.filter((route) => route.path.test(path)).map((route) => route.methods)).toEqual([[method]]);
    });

    it.each([['GET', '/v1/me/bulletins'], ['PUT', '/v1/me/bulletins/b1/affected']])('answers CORS on the bulletins of the customer (%s %s, ADR-0173 §4), and with no other method', (method, path) => {
      expect(CUSTOMER_ROUTES.filter((route) => route.path.test(path)).map((route) => route.methods)).toEqual([[method]]);
    });

    it('answers CORS on the aliases of the group (GET /v1/me/aliases)', () => {
      expect(CUSTOMER_ROUTES.some((route) => route.path.test('/v1/me/aliases') && route.methods.includes('GET'))).toBe(true);
    });
  });
});
