import { problemDetailsSchema } from '@tasuke/contracts';
import { describe, expect, it } from 'vitest';
import { twoTenantWorld } from './support/two-tenant-world.js';
import type { Tenant } from './support/two-tenant-world.js';

const originOf = (tenant: Tenant): string => `https://app.${tenant.label.toLowerCase()}.example.com`;

/**
 * F4 (ADR-0030, ADR-0044): on a browser request the CORS middleware reads the product of the `product-key` BEFORE any guard, and `ContactAuthGuard` reuses that read. The
 * global directory resolves the key to its tenant and stamps it (write-once) BEFORE the product is read (S5), so the product the guard reuses is always one of the tenant of the
 * request: whichever app serves it, a customer of B is served as B, never sees anything of A, and a page or a key of A never opens anything of B.
 */
describe('customer CORS and authentication across tenants (F4)', () => {
  const world = twoTenantWorld();

  it.each<[string, 'GET' | 'POST', string, object | undefined, number]>([
    ['reads their tickets', 'GET', '/v1/me/tickets', undefined, 200],
    ['opens a ticket', 'POST', '/v1/tickets', { body: 'Hello from a page of B' }, 201],
  ])('a customer of B who %s through the app of A, from an origin B allows, is served in B: nothing of A is read or written', async (_, method, path, body, status) => {
    const { a, b } = world;
    const beforeA = await world.snapshotOf(a.tenantId);
    let req = (method === 'GET' ? a.http.get(path) : a.http.post(path)).set(await b.customer()).set('Origin', originOf(b));
    if (body !== undefined) req = req.send(body);
    const res = await req.expect(status);
    expect(res.headers['access-control-allow-origin']).toBe(originOf(b));
    expect(a.secrets.filter((secret) => JSON.stringify(res.body).includes(secret))).toEqual([]);
    expect(await world.snapshotOf(a.tenantId)).toEqual(beforeA);
  });

  it('a customer of B from an origin only A allows is refused before anything runs (403): the origins are those of the product the key names', async () => {
    const { a, b } = world;
    const [beforeA, beforeB] = [await world.snapshotOf(a.tenantId), await world.snapshotOf(b.tenantId)];
    const res = await a.http.get('/v1/me/tickets').set(await b.customer()).set('Origin', originOf(a)).expect(403);
    expect(problemDetailsSchema.parse(res.body).code).toBe('ORIGIN_NOT_ALLOWED');
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
    expect([await world.snapshotOf(a.tenantId), await world.snapshotOf(b.tenantId)]).toEqual([beforeA, beforeB]);
  });

  it('the token of B’s customer with the product key of A meets the guard of A’s product, which does not take B’s issuer: the generic 401', async () => {
    const { a, b } = world;
    const [beforeA, beforeB] = [await world.snapshotOf(a.tenantId), await world.snapshotOf(b.tenantId)];
    const res = await a.http.get('/v1/me/tickets').set({ ...(await b.customer()), 'product-key': a.productId }).expect(401);
    expect(problemDetailsSchema.parse(res.body).code).toBe('CUSTOMER_AUTHENTICATION_FAILED');
    expect([await world.snapshotOf(a.tenantId), await world.snapshotOf(b.tenantId)]).toEqual([beforeA, beforeB]);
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
   * A preflight names no product, so the global directory answers whether ANY active product allows the origin (ADR-0044, ADR-0030 §3): a yes or a no in CORS headers,
   * never a product, and no tenant-scoped collection is read across tenants. The real request that follows is checked against its own product, above.
   */
  it('a preflight through A from an origin only B allows is answered by the directory, yes or no only, with nothing of B', async () => {
    const { a, b } = world;
    const res = await a.http.options('/v1/me/tickets').set('Origin', originOf(b)).set('Access-Control-Request-Method', 'GET').expect(204);
    expect(res.headers['access-control-allow-origin']).toBe(originOf(b));
    expect(res.text).toBe('');
    expect(b.secrets.filter((secret) => JSON.stringify(res.headers).includes(secret))).toEqual([]);
  });
});
