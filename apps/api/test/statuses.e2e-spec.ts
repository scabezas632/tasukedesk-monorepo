import { statusCatalogSchema, statusCreatedSchema } from '@tasuke/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StatusCatalogRepository } from '../src/products/domain/status-catalog.repository.js';
import { STATUS_CATALOG_REPOSITORY } from '../src/products/products.tokens.js';
import { configurationWorld } from './support/configuration-world.js';
import { LETTERED_PRODUCT, LETTERED_STATUS, storeCatalog, storeProduct } from './support/lettered-ids.js';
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
    it('tells the eight statuses of a product as the schema says, with their category, their sync role and the default NEW one', async () => {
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
        ['Información solicitada', 'OPEN', 'INFORMATION_REQUESTED'],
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

    it('stores a hand-made catalog with ids of its own: they clash with the ids of no other catalog, as the world\'s counter guarantees', async () => {
      await storeProduct(w.app, LETTERED_PRODUCT, 'LTR');
      await storeCatalog(w.app, LETTERED_PRODUCT);
      const lettered = (await catalogOf(LETTERED_PRODUCT)).statuses.map((s) => s.id);
      const others = [...(await catalogOf(w.productA)).statuses, ...(await catalogOf(w.productB)).statuses].map((s) => s.id);
      expect(lettered).toHaveLength(8);
      expect(lettered.filter((id) => others.includes(id))).toEqual([]);
      expect(lettered.filter((id) => id <= others.reduce((max, other) => (other > max ? other : max), ''))).toEqual([]); // the counter goes on from where the world left it: nothing the world made later can meet them
    });

    it('answers 404 PRODUCT_NOT_FOUND to a product admin of a product that has no catalog', async () => {
      await storeProduct(w.app, LETTERED_PRODUCT, 'LTR');
      expect(w.problem(await read(await world.productAdminOf(LETTERED_PRODUCT), LETTERED_PRODUCT).expect(404))).toMatchObject({ code: 'PRODUCT_NOT_FOUND', status: 404 });
    });

    it('lets every member of the product read the catalog, whatever the role (ADR-0038): an AGENT, a SUPERVISOR and the PRODUCT_ADMIN see the same one', async () => {
      const stored = await catalogOf(w.productA);
      for (const who of [w.agent(w.ada), w.agent(w.sam), await world.productAdminOf(w.productA)]) {
        expect((await read(who, w.productA).expect(200)).body).toEqual({ productId: w.productA, defaultNewStatusId: stored.defaultNewStatusId, statuses: stored.statuses });
      }
    });

    it('refuses everybody who holds no role in the product (403), the platform admin without a membership included, before it is known whether the product exists', async () => {
      for (const who of await world.notMembersOfA()) {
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
      expect((await catalogOf(w.productA)).statuses).toHaveLength(8);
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
      expect((await catalogOf(w.productA)).statuses).toHaveLength(8);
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
      expect((await catalogOf(w.productA)).statuses).toHaveLength(8);
    });

    it('is the agents\' alone: a customer token, an API key and no credentials are refused at the door (401)', async () => {
      await add(await w.customer(), w.productA, body()).expect(401);
      await add(w.service(w.serviceKeyA), w.productA, body()).expect(401);
      await w.http.post(`/v1/products/${w.productA}/statuses`).send(body()).expect(401);
    });
  });

  describe('renaming, archiving and the default NEW status (PRODUCT_ADMIN of the product)', () => {
    const rename = (who: Headers, productId: string, statusId: string, body: unknown) => w.as(w.http.put(`/v1/products/${productId}/statuses/${statusId}/name`), who).send(body as object);
    const archive = (who: Headers, productId: string, statusId: string) => w.as(w.http.post(`/v1/products/${productId}/statuses/${statusId}/archive`), who);
    const setDefault = (who: Headers, productId: string, body: unknown) => w.as(w.http.put(`/v1/products/${productId}/default-new-status`), who).send(body as object);
    const statusNamed = async (name: string, productId = w.productA) => (await catalogOf(productId)).statuses.find((s) => s.name === name)?.id as string;
    const addTo = async (admin: Headers, name: string, category: string): Promise<string> => ((await add(admin, w.productA, { name, category }).expect(201)).body as { id: string }).id;

    describe('PUT .../statuses/:statusId/name', () => {
      it('renames a status: 204, only the name changes (its category and sync role never do), audited with the ids and never the name', async () => {
        const admin = await world.agentWith(w.productA, 'PRODUCT_ADMIN');
        const id = await statusNamed('En progreso');
        await rename(admin.headers, w.productA, id, { name: `  ${SECRET_STATUS_NAME}  ` }).expect(204);
        expect((await catalogOf(w.productA)).statuses.find((s) => s.id === id)).toEqual({ id, name: SECRET_STATUS_NAME, category: 'OPEN', archived: false, syncRole: 'REOPEN' });
        await w.dispatcher.drain();
        const entries = (await w.audit.listByAggregate('StatusCatalog', w.productA)).filter((e) => e.eventType === 'products.status-renamed');
        expect(entries.map((e) => [e.facts, e.actor])).toEqual([[{ productId: w.productA, statusId: id }, { type: 'AGENT', id: admin.id }]]);
        logs.expectLive();
        expect(JSON.stringify([entries, logs.lines, await w.connection.collection('outbox').find().toArray()])).not.toContain(SECRET_STATUS_NAME);
      });

      it('writes nothing for the name it already has, and answers 409 STATUS_NAME_TAKEN for the name of another active status', async () => {
        const admin = await world.productAdminOf(w.productA);
        const id = await statusNamed('En progreso');
        const outbox = await w.count('outbox');
        await rename(admin, w.productA, id, { name: 'En progreso' }).expect(204);
        expect(await w.count('outbox')).toBe(outbox);
        expect(w.problem(await rename(admin, w.productA, id, { name: 'cerrado' }).expect(409)).code).toBe('STATUS_NAME_TAKEN');
        expect((await catalogOf(w.productA)).statuses.find((s) => s.id === id)?.name).toBe('En progreso');
      });

      it('answers 409 STATUS_ARCHIVED for an archived status', async () => {
        const admin = await world.productAdminOf(w.productA);
        const id = await addTo(admin, 'Temporal', 'OPEN');
        await archive(admin, w.productA, id).expect(204);
        expect(w.problem(await rename(admin, w.productA, id, { name: 'Otro' }).expect(409)).code).toBe('STATUS_ARCHIVED');
      });

      it('finds the product and the status by any spelling of their ids', async () => {
        await storeProduct(w.app, LETTERED_PRODUCT, 'LTR'); // ids with letters: their upper case is another text for the same id
        await storeCatalog(w.app, LETTERED_PRODUCT, [{ id: LETTERED_STATUS, name: 'Lettered', category: 'OPEN' }]);
        await rename(await world.productAdminOf(LETTERED_PRODUCT), LETTERED_PRODUCT.toUpperCase(), LETTERED_STATUS.toUpperCase(), { name: 'Renamed' }).expect(204);
        expect((await catalogOf(LETTERED_PRODUCT)).statuses.find((s) => s.id === LETTERED_STATUS)?.name).toBe('Renamed');
      });

      it('answers 404 STATUS_NOT_FOUND for a status that does not exist, one of another product and a value that is not an id, without repeating it', async () => {
        const admin = await world.productAdminOf(w.productA);
        const ofB = await statusNamed('Nuevo', w.productB);
        for (const id of [UNKNOWN, ofB, encodeURIComponent('ada@example.test')]) {
          const res = await rename(admin, w.productA, id, { name: 'Otro' }).expect(404);
          expect(w.problem(res).code).toBe('STATUS_NOT_FOUND');
          expect(JSON.stringify(res.body)).not.toContain('ada@example.test');
        }
      });

      it.each([
        ['no name', {}],
        ['a blank name', { name: ' ' }],
        ['a name over 100 characters', { name: 'x'.repeat(101) }],
        ['a category in the body', { name: 'Otro', category: 'OPEN' }],
      ])('refuses %s as a body (422 VALIDATION_FAILED), changing nothing', async (_, bad) => {
        const id = await statusNamed('En progreso');
        expect(w.problem(await rename(await world.productAdminOf(w.productA), w.productA, id, bad).expect(422)).code).toBe('VALIDATION_FAILED');
        expect((await catalogOf(w.productA)).statuses.find((s) => s.id === id)?.name).toBe('En progreso');
      });
    });

    describe('POST .../statuses/:statusId/archive', () => {
      it('archives a status: 204, it stays in the catalog, audited with its id and category; archiving it again writes nothing', async () => {
        const admin = await world.productAdminOf(w.productA);
        const id = await addTo(admin, 'Temporal', 'OPEN');
        await archive(admin, w.productA, id).expect(204);
        expect((await catalogOf(w.productA)).statuses.find((s) => s.id === id)).toMatchObject({ archived: true, name: 'Temporal' });
        expect(((await read(admin, w.productA).expect(200)).body as Catalog).statuses.find((s) => s.id === id)?.archived).toBe(true);
        await w.dispatcher.drain();
        expect((await w.audit.listByAggregate('StatusCatalog', w.productA)).filter((e) => e.eventType === 'products.status-archived').map((e) => e.facts)).toEqual([
          { productId: w.productA, statusId: id, statusCategory: 'OPEN' },
        ]);
        const outbox = await w.count('outbox');
        await archive(admin, w.productA, id).expect(204);
        expect(await w.count('outbox')).toBe(outbox);
      });

      it.each([
        ['the default NEW status', 'Nuevo'],
        ['a status that holds a sync role', 'En progreso'],
        ['the last active status of a category', 'Resuelto'],
      ])('answers 409 STATUS_ARCHIVE_NOT_ALLOWED for %s, changing nothing (ADR-0027)', async (_, name) => {
        const admin = await world.productAdminOf(w.productA);
        expect(w.problem(await archive(admin, w.productA, await statusNamed(name)).expect(409)).code).toBe('STATUS_ARCHIVE_NOT_ALLOWED');
        expect((await catalogOf(w.productA)).statuses.find((s) => s.name === name)?.archived).toBe(false);
      });

      it('answers 409 STATUS_REFERENCED_BY_WORKFLOW for a status the current workflow version points at', async () => {
        const admin = await world.productAdminOf(w.productA);
        await addTo(admin, 'Otra espera', 'WAITING_CUSTOMER'); // so that "Esperando cliente" is not the last of its category: only the workflow keeps it
        const waiting = await statusNamed('Esperando cliente');
        expect(w.problem(await archive(admin, w.productA, waiting).expect(409)).code).toBe('STATUS_REFERENCED_BY_WORKFLOW');
        expect((await catalogOf(w.productA)).statuses.find((s) => s.id === waiting)?.archived).toBe(false);
      });

      it('answers 404 STATUS_NOT_FOUND for a status that does not exist or is not an id, and finds the ids in any spelling', async () => {
        const admin = await world.productAdminOf(w.productA);
        expect(w.problem(await archive(admin, w.productA, UNKNOWN).expect(404)).code).toBe('STATUS_NOT_FOUND');
        expect(w.problem(await archive(admin, w.productA, encodeURIComponent('ada@example.test')).expect(404)).code).toBe('STATUS_NOT_FOUND');
        await storeProduct(w.app, LETTERED_PRODUCT, 'LTR');
        await storeCatalog(w.app, LETTERED_PRODUCT, [{ id: LETTERED_STATUS, name: 'Lettered', category: 'OPEN' }]);
        await archive(await world.productAdminOf(LETTERED_PRODUCT), LETTERED_PRODUCT.toUpperCase(), LETTERED_STATUS.toUpperCase()).expect(204);
        expect((await catalogOf(LETTERED_PRODUCT)).statuses.find((s) => s.id === LETTERED_STATUS)?.archived).toBe(true);
      });
    });

    describe('PUT .../default-new-status', () => {
      it('moves the default to another active NEW status: 204, audited with the old and the new one, and the same one writes nothing', async () => {
        const admin = await world.productAdminOf(w.productA);
        const before = (await catalogOf(w.productA)).defaultNewStatusId;
        const other = await addTo(admin, 'Nuevo 2', 'NEW');
        await setDefault(admin, w.productA, { statusId: other.toUpperCase() }).expect(204);
        expect(((await read(admin, w.productA).expect(200)).body as Catalog).defaultNewStatusId).toBe(other);
        await w.dispatcher.drain();
        expect((await w.audit.listByAggregate('StatusCatalog', w.productA)).filter((e) => e.eventType === 'products.default-new-status-changed').map((e) => e.facts)).toEqual([
          { productId: w.productA, from: before, to: other },
        ]);
        const outbox = await w.count('outbox');
        await setDefault(admin, w.productA, { statusId: other }).expect(204);
        expect(await w.count('outbox')).toBe(outbox);
        // the old default is not refused as the default any more: what keeps it now is the workflow that starts there
        expect(w.problem(await archive(admin, w.productA, before).expect(409)).code).toBe('STATUS_REFERENCED_BY_WORKFLOW');
      });

      it('answers 422 INVALID_STATUS_DATA for a status that is not NEW, 409 STATUS_ARCHIVED for an archived one and 404 STATUS_NOT_FOUND for one that does not exist', async () => {
        const admin = await world.productAdminOf(w.productA);
        expect(w.problem(await setDefault(admin, w.productA, { statusId: await statusNamed('Resuelto') }).expect(422)).code).toBe('INVALID_STATUS_DATA');
        const spare = await addTo(admin, 'Nuevo 3', 'NEW');
        await archive(admin, w.productA, spare).expect(204);
        expect(w.problem(await setDefault(admin, w.productA, { statusId: spare }).expect(409)).code).toBe('STATUS_ARCHIVED');
        expect(w.problem(await setDefault(admin, w.productA, { statusId: UNKNOWN }).expect(404)).code).toBe('STATUS_NOT_FOUND');
      });

      it('refuses the NEW status of another product: 404 STATUS_NOT_FOUND, and the default of the product stays where it was', async () => {
        const admin = await world.productAdminOf(w.productA);
        const before = (await catalogOf(w.productA)).defaultNewStatusId;
        const foreign = (await catalogOf(w.productB)).defaultNewStatusId;
        expect((await catalogOf(w.productB)).statuses.find((s) => s.id === foreign)?.category).toBe('NEW');
        expect((await catalogOf(w.productA)).statuses.some((s) => s.id === foreign)).toBe(false);
        expect(w.problem(await setDefault(admin, w.productA, { statusId: foreign }).expect(404)).code).toBe('STATUS_NOT_FOUND');
        expect((await catalogOf(w.productA)).defaultNewStatusId).toBe(before);
        expect((await catalogOf(w.productB)).defaultNewStatusId).toBe(foreign);
      });

      it.each([
        ['no status', {}],
        ['a status that is not an id', { statusId: 'nuevo' }],
        ['a product in the body', { statusId: UNKNOWN, productId: UNKNOWN }],
      ])('refuses %s as a body (422 VALIDATION_FAILED)', async (_, bad) => {
        expect(w.problem(await setDefault(await world.productAdminOf(w.productA), w.productA, bad).expect(422)).code).toBe('VALIDATION_FAILED');
      });
    });

    it('refuses everybody who is not a PRODUCT_ADMIN of the product (403), the platform admin without a membership included, changing nothing', async () => {
      const id = await statusNamed('En progreso');
      const before = await catalogOf(w.productA);
      for (const who of await world.notAdminsOfA()) {
        expect(w.problem(await rename(who, w.productA, id, { name: 'Otro' }).expect(403)).code).toBe('PRODUCT_ADMINISTRATION_NOT_ALLOWED');
        expect(w.problem(await archive(who, w.productA, id).expect(403)).code).toBe('PRODUCT_ADMINISTRATION_NOT_ALLOWED');
        expect(w.problem(await setDefault(who, w.productA, { statusId: id }).expect(403)).code).toBe('PRODUCT_ADMINISTRATION_NOT_ALLOWED');
        expect((await rename(who, UNKNOWN, id, { name: 'Otro' }).expect(403)).status).toBe(403);
      }
      expect(await catalogOf(w.productA)).toEqual(before);
    });

    it('is the agents\' alone: a customer token, an API key and no credentials are refused at the door (401)', async () => {
      const id = await statusNamed('En progreso');
      await rename(await w.customer(), w.productA, id, { name: 'Otro' }).expect(401);
      await archive(w.service(w.serviceKeyA), w.productA, id).expect(401);
      await w.http.put(`/v1/products/${w.productA}/default-new-status`).send({ statusId: id }).expect(401);
      await w.http.put(`/v1/products/${w.productA}/statuses/${id}/name`).send({ name: 'Otro' }).expect(401);
      await w.http.post(`/v1/products/${w.productA}/statuses/${id}/archive`).expect(401);
    });
  });
});
