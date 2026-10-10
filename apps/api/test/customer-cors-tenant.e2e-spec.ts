import { problemDetailsSchema } from '@tasuke/contracts';
import { describe, expect, it } from 'vitest';
import { twoTenantWorld } from './support/two-tenant-world.js';
import type { Tenant } from './support/two-tenant-world.js';

const originOf = (tenant: Tenant): string => `https://app.${tenant.label.toLowerCase()}.example.com`;

/**
 * F4 (ADR-0030, ADR-0044): on a browser request the CORS middleware reads the product of the `product-key` BEFORE any guard, and `ContactAuthGuard` reuses that read. The read
 * happens inside the tenant of the request (the directory stamps it first, write-once), so the product the guard reuses is always one of that tenant: a product of tenant B
 * never authenticates a customer request of tenant A, with or without an `Origin`, and nothing is written for it in either tenant.
 */
describe('customer CORS and authentication across tenants (F4)', () => {
  const world = twoTenantWorld();

  it.each<[string, 'GET' | 'POST', string, object | undefined]>([
    ['reads their tickets', 'GET', '/v1/me/tickets', undefined],
    ['opens a ticket', 'POST', '/v1/tickets', { body: 'Hello from a page of B' }],
  ])('a customer of B who %s through A, from an origin B allows, is refused before anything runs (403) and leaves no trace', async (_, method, path, body) => {
    const { a, b } = world;
    const [beforeA, beforeB] = [await world.snapshotOf(a.tenantId), await world.snapshotOf(b.tenantId)];
    let req = (method === 'GET' ? a.http.get(path) : a.http.post(path)).set(await b.customer()).set('Origin', originOf(b));
    if (body !== undefined) req = req.send(body);
    const res = await req.expect(403);
    expect(problemDetailsSchema.parse(res.body).code).toBe('ORIGIN_NOT_ALLOWED');
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
    expect(b.secrets.filter((secret) => JSON.stringify(res.body).includes(secret))).toEqual([]);
    expect([await world.snapshotOf(a.tenantId), await world.snapshotOf(b.tenantId)]).toEqual([beforeA, beforeB]);
  });

  it('the same customer of B through A without an Origin (a server) meets the guard, which does not find B’s product: the generic 401', async () => {
    const { a, b } = world;
    const before = await world.snapshotOf(a.tenantId);
    const res = await a.http.get('/v1/me/tickets').set(await b.customer()).expect(401);
    expect(problemDetailsSchema.parse(res.body).code).toBe('CUSTOMER_AUTHENTICATION_FAILED');
    expect(await world.snapshotOf(a.tenantId)).toEqual(before);
  });

  it('the very same request through B is served: the product, the token and the origin are B’s own', async () => {
    const { b } = world;
    const res = await b.http.get('/v1/me/tickets').set(await b.customer()).set('Origin', originOf(b)).expect(200);
    expect(res.headers['access-control-allow-origin']).toBe(originOf(b));
  });

  it('a customer of A from A’s origin is served through A: the product the middleware read is the one the guard reuses', async () => {
    const { a } = world;
    const res = await a.http.get('/v1/me/tickets').set(await a.customer()).set('Origin', originOf(a)).expect(200);
    expect(res.headers['access-control-allow-origin']).toBe(originOf(a));
  });

  /**
   * The one read across tenants left until the global directory (S5): a preflight names no product, so it asks whether ANY active product allows the origin. It answers a
   * yes or a no in CORS headers, never a product, and the real request that follows is refused above.
   */
  it('a preflight through A from an origin only B allows is answered yes or no only (cross-tenant until S5), with nothing of B', async () => {
    const { a, b } = world;
    const res = await a.http.options('/v1/me/tickets').set('Origin', originOf(b)).set('Access-Control-Request-Method', 'GET').expect(204);
    expect(res.headers['access-control-allow-origin']).toBe(originOf(b));
    expect(res.text).toBe('');
    expect(b.secrets.filter((secret) => JSON.stringify(res.headers).includes(secret))).toEqual([]);
  });
});
