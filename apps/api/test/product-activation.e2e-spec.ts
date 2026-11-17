import { describe, expect, it } from 'vitest';
import { configurationWorld } from './support/configuration-world.js';
import { SECRET_BODY, UNKNOWN } from './support/ticketing-world.js';
import type { Headers } from './support/ticketing-world.js';

/**
 * ADR-0115 §4: a product with tickets cannot be deleted; the tenant admin deactivates it instead. Through the real app: who may, that it is idempotent, and that an
 * inactive product opens no tickets and authenticates no customers until it is reactivated, with the configuration it had.
 */
describe('deactivating and reactivating a product through the app: /v1/products/:productId/(de|re)activate', () => {
  const world = configurationWorld();
  const { w } = world;
  const owner = (): Headers => world.owner;

  const deactivate = (who: Headers, id = w.productA) => w.as(w.http.post(`/v1/products/${id}/deactivate`), who);
  const reactivate = (who: Headers, id = w.productA) => w.as(w.http.post(`/v1/products/${id}/reactivate`), who);
  const openAsCustomer = async () => w.as(w.http.post('/v1/tickets'), await w.customer()).send({ body: SECRET_BODY });
  const openAsService = () => w.as(w.http.post('/v1/tickets'), w.service(w.serviceKeyA)).send({ body: SECRET_BODY, requester: { email: 'jane@acme.example.com', displayName: 'Jane' } });
  const appearance = () => w.http.get('/v1/widget/appearance').set('product-key', w.productA);
  const readActive = async (): Promise<boolean> => ((await w.as(w.http.get(`/v1/products/${w.productA}`), owner()).expect(200)).body as { active: boolean }).active;

  it('refuses the PRODUCT_ADMIN of the product with 403 PRODUCT_ADMINISTRATION_NOT_ALLOWED, changing nothing', async () => {
    const productAdmin = await world.productAdminOf(w.productA);
    expect(w.problem(await deactivate(productAdmin).expect(403))).toMatchObject({ code: 'PRODUCT_ADMINISTRATION_NOT_ALLOWED' });
    expect(w.problem(await reactivate(productAdmin).expect(403))).toMatchObject({ code: 'PRODUCT_ADMINISTRATION_NOT_ALLOWED' });
    expect(await readActive()).toBe(true);
  });

  it('answers 404 PRODUCT_NOT_FOUND for a product that does not exist', async () => {
    expect(w.problem(await deactivate(owner(), UNKNOWN).expect(404))).toMatchObject({ code: 'PRODUCT_NOT_FOUND' });
    expect(w.problem(await reactivate(owner(), UNKNOWN).expect(404))).toMatchObject({ code: 'PRODUCT_NOT_FOUND' });
  });

  it('deactivates and reactivates idempotently with 204, the product saying whether it is active, each change audited once with the id only', async () => {
    await deactivate(owner()).expect(204);
    await deactivate(owner()).expect(204);
    expect(await readActive()).toBe(false);
    await reactivate(owner()).expect(204);
    await reactivate(owner()).expect(204);
    expect(await readActive()).toBe(true);
    await w.dispatcher.drain();
    const entries = (await w.audit.listByAggregate('Product', w.productA)).filter((e) => e.eventType.startsWith('products.product-') && e.eventType.endsWith('activated'));
    expect(entries.map((e) => [e.eventType, e.facts, e.actor])).toEqual([
      ['products.product-deactivated', { productId: w.productA }, { type: 'AGENT', id: w.root }],
      ['products.product-reactivated', { productId: w.productA }, { type: 'AGENT', id: w.root }],
    ]);
  });

  it('opens no tickets and authenticates no customers while inactive, and works again once reactivated', async () => {
    await openAsCustomer().then((res) => expect(res.status).toBe(201));
    await appearance().expect(200);
    const tickets = await w.count('tickets');

    await deactivate(owner()).expect(204);
    expect((await openAsCustomer()).status).toBe(401); // the customer's token no longer authenticates: the widget stops
    expect(w.problem(await openAsService().expect(409))).toMatchObject({ code: 'PRODUCT_NOT_ACCEPTING_TICKETS' });
    expect((await appearance()).status).toBe(404); // no active product for that key: the widget's appearance is not served
    expect(await w.count('tickets')).toBe(tickets);

    await reactivate(owner()).expect(204);
    expect((await openAsCustomer()).status).toBe(201);
    await openAsService().expect(201);
    await appearance().expect(200);
  });
});
