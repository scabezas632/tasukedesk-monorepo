import { statusCatalogSchema, statusCreatedSchema } from '@tasuke/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StatusCatalogRepository } from '../src/products/domain/status-catalog.repository.js';
import { STATUS_CATALOG_REPOSITORY } from '../src/products/products.tokens.js';
import { configurationWorld } from './support/configuration-world.js';
import { LETTERED_PRODUCT, storeCatalog, storeProduct } from './support/lettered-ids.js';
import { captureLogs } from './support/log-capture.js';
import { UNKNOWN } from './support/ticketing-world.js';
import type { Headers } from './support/ticketing-world.js';

const SECRET_STATUS_NAME = 'Secret status name';

/**
 * The statuses of a product through the real app (ADR-0002, ADR-0017, ADR-0027): who reads and changes them. The guard only authenticates; the use case authorizes (golden
 * rule 9): the PRODUCT_ADMIN of the product, and nobody else, the platform admin without a membership included (the mark does not run a product).
 */
describe('statuses through the app: /v1/products/:productId/statuses', () => {
  const world = configurationWorld();
  const { w } = world;
  const logs = captureLogs();

  beforeEach(() => {
    logs.start();
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const read = (who: Headers, productId: string) => w.as(w.http.get(`/v1/products/${productId}/statuses`), who);
  const add = (who: Headers, productId: string, body: unknown) => w.as(w.http.post(`/v1/products/${productId}/statuses`), who).send(body as object);
  const catalogOf = async (productId: string) => (await w.app.get<StatusCatalogRepository>(STATUS_CATALOG_REPOSITORY).findByProduct(productId)).unwrap().toSnapshot();
  type Catalog = { productId: string; defaultNewStatusId: string; statuses: Array<{ id: string; name: string; category: string; archived: boolean; syncRole: string | null }> };

  describe('reading the statuses (PRODUCT_ADMIN of the product)', () => {
    it('tells the seven statuses of a product as the schema says, with their category, their sync role and the default NEW one', async () => {
      const res = await read(await world.productAdminOf(w.productA), w.productA).expect(200);
      expect(statusCatalogSchema.parse(res.body)).toEqual(res.body);
      const catalog = res.body as Catalog;
      const stored = await catalogOf(w.productA);
      expect(catalog).toEqual({ productId: w.productA, defaultNewStatusId: stored.defaultNewStatusId, statuses: stored.statuses });
      expect(catalog.statuses.map((s) => [s.name, s.category, s.syncRole])).toEqual([
        ['Nuevo', 'NEW', null],
        ['En progreso', 'OPEN', 'REOPEN'],
        ['Pendiente de comunicar', 'OPEN', 'PENDING_COMMUNICATION'],
        ['Esperando cliente', 'WAITING_CUSTOMER', null],
        ['En revisión interna', 'ON_HOLD', 'INTERNAL_REVIEW'],
        ['Resuelto', 'SOLVED', null],
        ['Cerrado', 'CLOSED', null],
      ]);
      expect(catalog.statuses.find((s) => s.id === catalog.defaultNewStatusId)?.category).toBe('NEW');
      expect(JSON.stringify(res.body)).not.toContain('version');
    });

    it('tells only the statuses of that product', async () => {
      const a = (await read(await world.productAdminOf(w.productA), w.productA).expect(200)).body as Catalog;
      const b = (await read(await world.productAdminOf(w.productB), w.productB).expect(200)).body as Catalog;
      expect(b.productId).toBe(w.productB);
      expect(b.statuses.map((s) => s.id).filter((id) => a.statuses.some((s) => s.id === id))).toEqual([]);
    });

    it('finds the product by any spelling of its id', async () => {
      await storeProduct(w.app, LETTERED_PRODUCT, 'LTR'); // an id with letters: its upper case is another text for the same id
      await storeCatalog(w.app, LETTERED_PRODUCT);
      const res = await read(await world.productAdminOf(LETTERED_PRODUCT), LETTERED_PRODUCT.toUpperCase()).expect(200);
      expect((res.body as Catalog).productId).toBe(LETTERED_PRODUCT);
    });

    it('answers 404 PRODUCT_NOT_FOUND to a product admin of a product that has no catalog', async () => {
      await storeProduct(w.app, LETTERED_PRODUCT, 'LTR');
      expect(w.problem(await read(await world.productAdminOf(LETTERED_PRODUCT), LETTERED_PRODUCT).expect(404))).toMatchObject({ code: 'PRODUCT_NOT_FOUND', status: 404 });
    });

    it('refuses everybody who is not a PRODUCT_ADMIN of the product (403), the platform admin without a membership included, before it is known whether the product exists', async () => {
      for (const who of await world.notAdminsOfA()) {
        expect(w.problem(await read(who, w.productA).expect(403)).code).toBe('PRODUCT_ADMINISTRATION_NOT_ALLOWED');
        expect((await read(who, UNKNOWN).expect(403)).status).toBe(403);
      }
    });

    it('is the agents\' alone: a customer token, an API key and no credentials are refused at the door (401)', async () => {
      await read(await w.customer(), w.productA).expect(401);
      await read(w.service(w.serviceKeyA), w.productA).expect(401);
      await w.http.get(`/v1/products/${w.productA}/statuses`).expect(401);
    });
  });

  describe('adding a status (PRODUCT_ADMIN of the product)', () => {
    const body = (overrides: Record<string, unknown> = {}) => ({ name: 'Esperando proveedor', category: 'WAITING_CUSTOMER', ...overrides });

    it('adds a status to a fixed category: 201 with its id; it is active, holds no sync role and is not the default', async () => {
      const admin = await world.productAdminOf(w.productA);
      const res = await add(admin, w.productA, body()).expect(201);
      expect(statusCreatedSchema.parse(res.body)).toEqual(res.body);
      const { id } = res.body as { id: string };
      const stored = await catalogOf(w.productA);
      expect(stored.statuses.at(-1)).toEqual({ id, name: 'Esperando proveedor', category: 'WAITING_CUSTOMER', archived: false, syncRole: null });
      expect(stored.defaultNewStatusId).not.toBe(id);
      expect((((await read(admin, w.productA).expect(200)).body as Catalog).statuses).at(-1)?.id).toBe(id);
    });

    it('trims the name as the domain keeps it, and audits the addition with the ids and the category, never the name', async () => {
      const admin = await world.agentWith(w.productA, 'PRODUCT_ADMIN');
      const { id } = (await add(admin.headers, w.productA, body({ name: `  ${SECRET_STATUS_NAME}  ` })).expect(201)).body as { id: string };
      expect((await catalogOf(w.productA)).statuses.at(-1)?.name).toBe(SECRET_STATUS_NAME);
      await w.dispatcher.drain();
      const entries = (await w.audit.listByAggregate('StatusCatalog', w.productA)).filter((e) => e.facts['statusId'] === id);
      expect(entries.map((e) => [e.eventType, e.facts, e.actor])).toEqual([
        ['products.status-added', { productId: w.productA, statusId: id, statusCategory: 'WAITING_CUSTOMER' }, { type: 'AGENT', id: admin.id }],
      ]);
      logs.expectLive();
      expect(JSON.stringify([entries, logs.lines, await w.connection.collection('outbox').find().toArray()])).not.toContain(SECRET_STATUS_NAME);
    });

    it('finds the product by any spelling of its id', async () => {
      await storeProduct(w.app, LETTERED_PRODUCT, 'LTR');
      await storeCatalog(w.app, LETTERED_PRODUCT);
      const { id } = (await add(await world.productAdminOf(LETTERED_PRODUCT), LETTERED_PRODUCT.toUpperCase(), body()).expect(201)).body as { id: string };
      expect((await catalogOf(LETTERED_PRODUCT)).statuses.at(-1)?.id).toBe(id);
    });

    it('answers 409 STATUS_NAME_TAKEN for the name of an active status in any letter case, writing nothing', async () => {
      const admin = await world.productAdminOf(w.productA);
      const outbox = await w.count('outbox');
      expect(w.problem(await add(admin, w.productA, body({ name: 'resuelto', category: 'SOLVED' })).expect(409))).toMatchObject({ code: 'STATUS_NAME_TAKEN', status: 409 });
      expect((await catalogOf(w.productA)).statuses).toHaveLength(7);
      expect(await w.count('outbox')).toBe(outbox);
    });

    it.each([
      ['no name', { name: undefined }],
      ['a blank name', { name: '   ' }],
      ['a name over 100 characters', { name: 'x'.repeat(101) }],
      ['a category outside the fixed set', { category: 'PENDING_TRIAGE' }],
      ['no category', { category: undefined }],
      ['a sync role in the body', { syncRole: 'REOPEN' }],
      ['an archived flag in the body', { archived: true }],
      ['a product in the body', { productId: UNKNOWN }],
    ])('refuses %s as a body (422 VALIDATION_FAILED), writing nothing', async (_, overrides) => {
      const admin = await world.productAdminOf(w.productA);
      expect(w.problem(await add(admin, w.productA, body(overrides)).expect(422)).code).toBe('VALIDATION_FAILED');
      expect((await catalogOf(w.productA)).statuses).toHaveLength(7);
    });

    it('answers 404 PRODUCT_NOT_FOUND to a product admin of a product that has no catalog', async () => {
      await storeProduct(w.app, LETTERED_PRODUCT, 'LTR');
      expect(w.problem(await add(await world.productAdminOf(LETTERED_PRODUCT), LETTERED_PRODUCT, body()).expect(404)).code).toBe('PRODUCT_NOT_FOUND');
    });

    it('refuses everybody who is not a PRODUCT_ADMIN of the product (403), the platform admin without a membership included, writing nothing', async () => {
      for (const who of await world.notAdminsOfA()) {
        expect(w.problem(await add(who, w.productA, body()).expect(403)).code).toBe('PRODUCT_ADMINISTRATION_NOT_ALLOWED');
        expect((await add(who, UNKNOWN, body()).expect(403)).status).toBe(403);
      }
      expect((await catalogOf(w.productA)).statuses).toHaveLength(7);
    });

    it('is the agents\' alone: a customer token, an API key and no credentials are refused at the door (401)', async () => {
      await add(await w.customer(), w.productA, body()).expect(401);
      await add(w.service(w.serviceKeyA), w.productA, body()).expect(401);
      await w.http.post(`/v1/products/${w.productA}/statuses`).send(body()).expect(401);
    });
  });
});
