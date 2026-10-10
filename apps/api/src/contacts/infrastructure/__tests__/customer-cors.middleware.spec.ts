import { describe, expect, it, vi } from 'vitest';
import { DomainProblemException } from '../../../shared/infrastructure/http/problem-exceptions.js';
import { None, Some } from '../../../shared/kernel/result.js';
import type { CustomerIdentityLookup, ProductCustomerIdentity } from '../../application/ports/customer-identity.lookup.js';
import { OriginNotAllowedError } from '../../domain/customer-authentication.errors.js';
import { CustomerCorsMiddleware, RESOLVED_CUSTOMER_PRODUCT } from '../http/customer-cors.middleware.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const ALLOWED = 'https://app.acme.example.com';
const identity: ProductCustomerIdentity = {
  tenantId: TEST_TENANT_ID,
  productId: PRODUCT,
  config: { productId: PRODUCT, issuer: 'https://auth.acme.example.com', jwksUri: 'https://auth.acme.example.com/jwks.json', publicKeys: [], algorithms: ['ES256'], allowedOrigins: [ALLOWED] },
};

function lookupOf(overrides: Partial<CustomerIdentityLookup> = {}) {
  const findByProductKey = vi.fn<CustomerIdentityLookup['findByProductKey']>(() => Promise.resolve(Some(identity)));
  // The real directory's rule (products: `isOriginAllowedByAnyProduct` normalizes with the same kernel function); here, one allowed origin.
  const isOriginAllowedByAnyProduct = vi.fn<CustomerIdentityLookup['isOriginAllowedByAnyProduct']>((origin) => Promise.resolve(origin.toLowerCase().replace(/:443$/, '') === ALLOWED));
  return { findByProductKey, isOriginAllowedByAnyProduct, ...overrides };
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
});
