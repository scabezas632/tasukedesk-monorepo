import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ProductDataErasers } from '../src/products/application/ports/product-data-eraser.js';
import { PRODUCT_DATA_ERASERS } from '../src/products/products.tokens.js';
import { fromBinary, toBinary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
import type { Binary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
import { configurationWorld } from './support/configuration-world.js';
import { SECRET_BODY, UNKNOWN } from './support/ticketing-world.js';
import type { Headers } from './support/ticketing-world.js';

interface Usages {
  readonly productId: string;
  readonly active: boolean;
  readonly tickets: { readonly count: number; readonly capped: boolean };
  readonly escalations: { readonly count: number; readonly capped: boolean };
  readonly toDelete: Record<string, number>;
  readonly agentsLosingRole: ReadonlyArray<{ readonly id: string; readonly name: string }>;
}

/**
 * ADR-0115 §3: the tenant admin deletes a product no ticket relates, with everything that exists only for it, through the real app: who may, what blocks it, what
 * the usages say, and that nothing of another product goes with it.
 */
describe('deleting a product through the app: DELETE /v1/products/:productId and GET /v1/products/:productId/usages', () => {
  const world = configurationWorld();
  const { w } = world;
  const owner = (): Headers => world.owner;

  const remove = (who: Headers, id = w.productA) => w.as(w.http.delete(`/v1/products/${id}`), who);
  const deactivate = (id = w.productA) => w.as(w.http.post(`/v1/products/${id}/deactivate`), owner()).expect(204);
  const usagesOf = (who: Headers, id = w.productA) => w.as(w.http.get(`/v1/products/${id}/usages`), who);
  const openAsService = (key: string) => w.as(w.http.post('/v1/tickets'), w.service(key)).send({ body: SECRET_BODY, requester: { email: 'jane@acme.example.com', displayName: 'Jane' } });
  const ofProduct = (collection: string, productId = w.productA) => w.count(collection, { productId: toBinary(productId) });
  const productsOfAgent = async (agentId: string): Promise<string[]> =>
    (((await w.connection.collection('agents').findOne({ _id: toBinary(agentId) }))?.['memberships'] ?? []) as Array<{ productId: Binary }>).map((m) => fromBinary(m.productId));

  afterEach(() => {
    vi.restoreAllMocks(); // the eraser that fails is added for one case only
  });

  it('refuses the PRODUCT_ADMIN of the product with 403 PRODUCT_ADMINISTRATION_NOT_ALLOWED, deleting nothing', async () => {
    const productAdmin = await world.productAdminOf(w.productA);
    expect(w.problem(await remove(productAdmin).expect(403))).toMatchObject({ code: 'PRODUCT_ADMINISTRATION_NOT_ALLOWED' });
    expect(w.problem(await usagesOf(productAdmin).expect(403))).toMatchObject({ code: 'PRODUCT_ADMINISTRATION_NOT_ALLOWED' });
    await w.as(w.http.get(`/v1/products/${w.productA}`), owner()).expect(200);
  });

  it('answers 404 PRODUCT_NOT_FOUND for a product that does not exist', async () => {
    expect(w.problem(await remove(owner(), UNKNOWN).expect(404))).toMatchObject({ code: 'PRODUCT_NOT_FOUND' });
    expect(w.problem(await usagesOf(owner(), UNKNOWN).expect(404))).toMatchObject({ code: 'PRODUCT_NOT_FOUND' });
  });

  it('refuses with 409 PRODUCT_ACTIVE a product not deactivated first, the usages saying so, and keeps everything', async () => {
    expect(((await usagesOf(owner()).expect(200)).body as Usages).active).toBe(true);
    expect(w.problem(await remove(owner()).expect(409))).toMatchObject({ code: 'PRODUCT_ACTIVE' });
    await w.as(w.http.get(`/v1/products/${w.productA}`), owner()).expect(200);
    expect(await ofProduct('teams')).toBe(2);
    expect(await productsOfAgent(w.ada)).toEqual([w.productA]);
  });

  it('refuses with 409 PRODUCT_HAS_TICKETS a deactivated product some ticket has, the usages saying so, and keeps everything', async () => {
    await openAsService(w.serviceKeyA).expect(201);
    await deactivate();
    const usages = (await usagesOf(owner()).expect(200)).body as Usages;
    expect(usages.tickets).toEqual({ count: 1, capped: false });
    expect(w.problem(await remove(owner()).expect(409))).toMatchObject({ code: 'PRODUCT_HAS_TICKETS' });
    await w.as(w.http.get(`/v1/products/${w.productA}`), owner()).expect(200);
    expect(await ofProduct('teams')).toBe(2);
    expect(await productsOfAgent(w.ada)).toEqual([w.productA]);
  });

  it('deletes a product with configuration but no ticket: its data and its agents roles go, another product and the audit trail stay', async () => {
    await w.dispatcher.drain(); // the example and notice rules a new product gets (ADR-0085 §8-9), and its first dashboard (ADR-0192 §7)
    const rulesOfB = await ofProduct('automation_rules', w.productB);
    await deactivate();
    const usages = (await usagesOf(owner()).expect(200)).body as Usages;
    expect(usages).toMatchObject({ productId: w.productA, active: false, tickets: { count: 0, capped: false }, escalations: { count: 0, capped: false } });
    expect(usages.toDelete).toMatchObject({ teams: 2, apiKeys: 2, contacts: 0, mailboxes: 0 });
    expect(usages.toDelete['statuses']).toBeGreaterThan(0);
    expect(usages.toDelete['automationRules']).toBeGreaterThan(0);
    expect(usages.toDelete['reportDashboards']).toBe(1); // the dashboard «General» of a new product (ADR-0192 §7)
    expect(usages.agentsLosingRole.map((agent) => agent.name).sort()).toEqual(['Ada Lovelace', 'Grace Hopper', 'Sam Supervisor']);
    expect(JSON.stringify(usages)).not.toContain('@'); // counts and names only: no address

    await remove(owner()).expect(204);

    expect(w.problem(await w.as(w.http.get(`/v1/products/${w.productA}`), owner()).expect(404))).toMatchObject({ code: 'PRODUCT_NOT_FOUND' });
    for (const collection of ['teams', 'workflows', 'api_keys', 'automation_rules', 'report_dashboards']) expect(await ofProduct(collection)).toBe(0);
    for (const collection of ['status_catalogs', 'topic_trees', 'products', 'report_dashboard_seeds']) expect(await w.count(collection, { _id: toBinary(w.productA) })).toBe(0);
    expect(await productsOfAgent(w.ada)).toEqual([]); // the agent stays, without its role
    expect(await productsOfAgent(w.bob)).toEqual([w.productB]);
    expect((await openAsService(w.serviceKeyA)).status).toBe(401); // its keys authenticate no more
    await openAsService(w.serviceKeyB).expect(201);
    expect(await ofProduct('teams', w.productB)).toBe(1);
    expect(await ofProduct('automation_rules', w.productB)).toBe(rulesOfB);

    await w.dispatcher.drain();
    const entries = await w.audit.listByAggregate('Product', w.productA);
    expect(entries.filter((e) => e.eventType === 'products.product-deleted').map((e) => [e.facts, e.actor])).toEqual([[{ productId: w.productA }, { type: 'AGENT', id: w.root }]]);
    expect(entries.some((e) => e.eventType === 'products.product-created')).toBe(true); // what happened before stays
  });

  it('erases all or nothing: when one context fails after the others erased their data, the product and all of it stay', async () => {
    await w.dispatcher.drain();
    await deactivate();
    const byProduct = ['teams', 'workflows', 'api_keys', 'automation_rules'];
    const byId = ['status_catalogs', 'products'];
    const left = () => Promise.all([...byProduct.map((c) => ofProduct(c)), ...byId.map((c) => w.count(c, { _id: toBinary(w.productA) }))]);
    const before = await left();
    const erasers = w.app.get<ProductDataErasers>(PRODUCT_DATA_ERASERS);
    const registered = erasers.all();
    const failing = { name: 'failing', count: () => Promise.resolve({}), erase: () => Promise.reject(new Error('the store went away')) };
    vi.spyOn(erasers, 'all').mockReturnValue([...registered, failing]); // the last one fails: every other context already erased its data

    await remove(owner()).expect(500);

    await w.as(w.http.get(`/v1/products/${w.productA}`), owner()).expect(200);
    expect(before.every((count) => count > 0)).toBe(true); // every kind was there to erase
    expect(await left()).toEqual(before);
    expect(await productsOfAgent(w.ada)).toEqual([w.productA]);
  });
});
