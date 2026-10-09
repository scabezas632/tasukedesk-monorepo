import { topicCreatedSchema, topicListSchema } from '@tasuke/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fromBinary, toBinary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
import type { Binary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
import { configurationWorld } from './support/configuration-world.js';
import { LETTERED_PRODUCT, LETTERED_TOPIC, storeProduct, storeTopic } from './support/lettered-ids.js';
import { captureLogs } from './support/log-capture.js';
import { UNKNOWN } from './support/ticketing-world.js';
import type { Headers } from './support/ticketing-world.js';

const SECRET_TOPIC_NAME = 'Secret topic name';

/**
 * The topics of a product through the real app (ADR-0017, ADR-0020): who reads and changes them. The guard only authenticates; the use case authorizes (golden rule 9): the
 * PRODUCT_ADMIN of the product, and nobody else, the platform admin without a membership included (the mark does not run a product).
 */
describe('topics through the app: /v1/products/:productId/topics and /v1/topics/:topicId', () => {
  const world = configurationWorld();
  const { w } = world;
  const logs = captureLogs();

  beforeEach(() => {
    logs.start();
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const add = (who: Headers, productId: string, body: unknown) => w.as(w.http.post(`/v1/products/${productId}/topics`), who).send(body as object);
  const list = (who: Headers, productId: string, query = '') => w.as(w.http.get(`/v1/products/${productId}/topics${query}`), who);
  const rename = (who: Headers, topicId: string, body: unknown) => w.as(w.http.put(`/v1/topics/${topicId}/name`), who).send(body as object);
  const archive = (who: Headers, topicId: string) => w.as(w.http.post(`/v1/topics/${topicId}/archive`), who);
  /** A stored topic as its tree has it (ADR-0042: one document per product), with the product of the tree. */
  const storedTopic = async (id: string): Promise<Record<string, unknown> | undefined> => {
    const tree = await w.connection.collection('topic_trees').findOne({ 'topics.id': toBinary(id) });
    const topic = (tree?.['topics'] as Array<{ id: Binary }> | undefined)?.find((t) => fromBinary(t.id) === id.toLowerCase());
    return tree === null || topic === undefined ? undefined : { productId: tree._id, ...topic };
  };
  /** How many topics are stored, in every tree. */
  const topicCount = async (): Promise<number> => (await w.connection.collection('topic_trees').find().toArray()).reduce((n, tree) => n + (tree['topics'] as unknown[]).length, 0);
  /** The audit of one topic: its entries in the trail of the tree of its product. */
  const auditOf = async (topicId: string, productId = w.productA) => (await w.audit.listByAggregate('TopicTree', productId)).filter((e) => e.facts['topicId'] === topicId);
  const create = async (admin: Headers, name: string, productId = w.productA): Promise<string> => ((await add(admin, productId, { name }).expect(201)).body as { id: string }).id;
  type Page = { items: Array<{ id: string; productId: string; parentTopicId: string | null; depth: number; name: string; archived: boolean }>; nextCursor: string | null };

  describe('adding a topic (PRODUCT_ADMIN of the product)', () => {
    it('adds a root topic to the tree of the product: 201 with its id, active', async () => {
      const res = await add(await world.productAdminOf(w.productA), w.productA, { name: 'Facturación' }).expect(201);
      expect(topicCreatedSchema.parse(res.body)).toEqual(res.body);
      expect(await storedTopic((res.body as { id: string }).id)).toMatchObject({ productId: toBinary(w.productA), name: 'Facturación', archived: false });
    });

    it('trims the name as the domain keeps it, and audits the addition with the ids, never the name', async () => {
      const admin = await world.agentWith(w.productA, 'PRODUCT_ADMIN');
      const id = await create(admin.headers, `  ${SECRET_TOPIC_NAME}  `);
      expect(await storedTopic(id)).toMatchObject({ name: SECRET_TOPIC_NAME });
      await w.dispatcher.drain();
      const entries = await auditOf(id);
      expect(entries.map((e) => [e.eventType, e.facts, e.actor])).toEqual([['products.topic-added', { productId: w.productA, topicId: id, parentTopicId: null }, { type: 'AGENT', id: admin.id }]]);
      logs.expectLive();
      expect(JSON.stringify([entries, logs.lines, await w.connection.collection('outbox').find().toArray()])).not.toContain(SECRET_TOPIC_NAME);
    });

    it('finds the product by any spelling of its id', async () => {
      await storeProduct(w.app, LETTERED_PRODUCT, 'LTR'); // an id with letters: its upper case is another text for the same id
      const id = await create(await world.productAdminOf(LETTERED_PRODUCT), 'Facturación', LETTERED_PRODUCT.toUpperCase());
      expect(await storedTopic(id)).toMatchObject({ productId: toBinary(LETTERED_PRODUCT) });
    });

    it('answers 409 TOPIC_NAME_TAKEN for the name of an active sibling in any letter case, writing nothing; an archived topic frees its name', async () => {
      const admin = await world.productAdminOf(w.productA);
      const first = await create(admin, 'Facturación');
      const topics = await topicCount();
      expect(w.problem(await add(admin, w.productA, { name: 'FACTURACIÓN' }).expect(409))).toMatchObject({ code: 'TOPIC_NAME_TAKEN', status: 409 });
      expect(await topicCount()).toBe(topics);
      await archive(admin, first).expect(204);
      await add(admin, w.productA, { name: 'Facturación' }).expect(201);
    });

    it('lets two products have a topic of the same name', async () => {
      await create(await world.productAdminOf(w.productA), 'Facturación');
      await create(await world.productAdminOf(w.productB), 'Facturación', w.productB);
    });

    it.each([
      ['no name', {}],
      ['a blank name', { name: '   ' }],
      ['a name over 100 characters', { name: 'x'.repeat(101) }],
      ['an archived flag in the body', { name: 'Acceso', archived: true }],
      ['a product in the body', { name: 'Acceso', productId: UNKNOWN }],
    ])('refuses %s as a body (422 VALIDATION_FAILED), writing nothing', async (_, body) => {
      const topics = await topicCount();
      expect(w.problem(await add(await world.productAdminOf(w.productA), w.productA, body).expect(422)).code).toBe('VALIDATION_FAILED');
      expect(await topicCount()).toBe(topics);
    });

    it('refuses everybody who is not a PRODUCT_ADMIN of the product (403), the platform admin without a membership included, before it is known whether the product exists, writing nothing', async () => {
      const topics = await topicCount();
      for (const who of await world.notAdminsOfA()) {
        expect(w.problem(await add(who, w.productA, { name: 'Acceso' }).expect(403)).code).toBe('PRODUCT_ADMINISTRATION_NOT_ALLOWED');
        expect((await add(who, UNKNOWN, { name: 'Acceso' }).expect(403)).status).toBe(403);
      }
      expect(await topicCount()).toBe(topics);
    });

    it('is the agents\' alone: a customer token, an API key and no credentials are refused at the door (401)', async () => {
      await add(await w.customer(), w.productA, { name: 'Acceso' }).expect(401);
      await add(w.service(w.serviceKeyA), w.productA, { name: 'Acceso' }).expect(401);
      await w.http.post(`/v1/products/${w.productA}/topics`).send({ name: 'Acceso' }).expect(401);
    });
  });

  describe('listing the topics of a product (PRODUCT_ADMIN of the product)', () => {
    it('lists the topics newest first as the schema says, archived ones included and flagged', async () => {
      const admin = await world.productAdminOf(w.productA);
      const [a, b] = [await create(admin, 'Facturación'), await create(admin, 'Acceso')];
      await archive(admin, a).expect(204);
      const res = await list(admin, w.productA).expect(200);
      expect(topicListSchema.parse(res.body)).toEqual(res.body);
      expect(res.body).toEqual({
        items: [
          { id: b, productId: w.productA, parentTopicId: null, depth: 1, name: 'Acceso', archived: false },
          { id: a, productId: w.productA, parentTopicId: null, depth: 1, name: 'Facturación', archived: true },
        ],
        nextCursor: null,
      });
    });

    it('lists only the topics of that product, and an empty page for a product that has none', async () => {
      await create(await world.productAdminOf(w.productA), 'Facturación');
      await create(await world.productAdminOf(w.productB), 'Acceso', w.productB);
      expect(((await list(await world.productAdminOf(w.productA), w.productA).expect(200)).body as Page).items.map((t) => t.name)).toEqual(['Facturación']);
      expect(((await list(await world.productAdminOf(w.productEmpty), w.productEmpty).expect(200)).body as Page).items).toEqual([]);
    });

    it('pages by cursor: each topic once, in order, and no cursor after the last page', async () => {
      const admin = await world.productAdminOf(w.productA);
      for (const name of ['A', 'B', 'C']) await create(admin, name);
      const first = (await list(admin, w.productA, '?limit=2').expect(200)).body as Page;
      expect(first.items.map((t) => t.name)).toEqual(['C', 'B']);
      const second = (await list(admin, w.productA, `?limit=2&cursor=${encodeURIComponent(first.nextCursor as string)}`).expect(200)).body as Page;
      expect(second.items.map((t) => t.name)).toEqual(['A']);
      expect(second.nextCursor).toBeNull();
    });

    it.each([
      ['a limit of zero', '?limit=0'],
      ['a limit over 100', '?limit=101'],
      ['a parameter nobody declared', '?productId=x'],
    ])('refuses %s with a 422 VALIDATION_FAILED', async (_, query) => {
      expect(w.problem(await list(await world.productAdminOf(w.productA), w.productA, query).expect(422))).toMatchObject({ status: 422, code: 'VALIDATION_FAILED' });
    });

    it('refuses a cursor the API did not make with a 422 INVALID_LIST_QUERY, without repeating it', async () => {
      const res = await list(await world.productAdminOf(w.productA), w.productA, '?cursor=not-a-cursor').expect(422);
      expect(w.problem(res)).toMatchObject({ code: 'INVALID_LIST_QUERY', detail: 'Invalid list query: cursor' });
      expect(JSON.stringify(res.body)).not.toContain('not-a-cursor');
    });

    it('finds the product by any spelling of its id', async () => {
      await storeProduct(w.app, LETTERED_PRODUCT, 'LTR');
      await storeTopic(w.app, LETTERED_TOPIC, LETTERED_PRODUCT, 'Lettered');
      expect(((await list(await world.productAdminOf(LETTERED_PRODUCT), LETTERED_PRODUCT.toUpperCase()).expect(200)).body as Page).items.map((t) => t.id)).toEqual([LETTERED_TOPIC]);
    });

    it('refuses everybody who holds no role in the product (403), the platform admin without a membership included, before it is known whether the product exists', async () => {
      for (const who of await world.notMembersOfA()) {
        expect(w.problem(await list(who, w.productA).expect(403)).code).toBe('PRODUCT_ADMINISTRATION_NOT_ALLOWED');
        expect((await list(who, UNKNOWN).expect(403)).status).toBe(403);
      }
    });

    it('is the agents\' alone: a customer token, an API key and no credentials are refused at the door (401)', async () => {
      await list(await w.customer(), w.productA).expect(401);
      await list(w.service(w.serviceKeyA), w.productA).expect(401);
      await w.http.get(`/v1/products/${w.productA}/topics`).expect(401);
    });
  });

  describe('renaming a topic (PRODUCT_ADMIN of the product of the topic)', () => {
    it('renames a topic: 204, tickets keep the same id; audited with the ids and never the name; the same name writes nothing', async () => {
      const admin = await world.agentWith(w.productA, 'PRODUCT_ADMIN');
      const id = await create(admin.headers, 'Facturación');
      await rename(admin.headers, id, { name: `  ${SECRET_TOPIC_NAME}  ` }).expect(204);
      expect(await storedTopic(id)).toMatchObject({ name: SECRET_TOPIC_NAME });
      const outbox = await w.count('outbox');
      await rename(admin.headers, id, { name: SECRET_TOPIC_NAME }).expect(204);
      expect(await w.count('outbox')).toBe(outbox);
      await w.dispatcher.drain();
      const entries = (await auditOf(id)).filter((e) => e.eventType === 'products.topic-renamed');
      expect(entries.map((e) => [e.facts, e.actor])).toEqual([[{ productId: w.productA, topicId: id }, { type: 'AGENT', id: admin.id }]]);
      logs.expectLive();
      expect(JSON.stringify([entries, logs.lines, await w.connection.collection('outbox').find().toArray()])).not.toContain(SECRET_TOPIC_NAME);
    });

    it('answers 409 TOPIC_NAME_TAKEN for the name of an active sibling, and 409 TOPIC_ARCHIVED for an archived topic', async () => {
      const admin = await world.productAdminOf(w.productA);
      const [a, b] = [await create(admin, 'Facturación'), await create(admin, 'Acceso')];
      expect(w.problem(await rename(admin, b, { name: 'facturación' }).expect(409)).code).toBe('TOPIC_NAME_TAKEN');
      expect((await storedTopic(b))?.['name']).toBe('Acceso');
      await archive(admin, a).expect(204);
      expect(w.problem(await rename(admin, a, { name: 'Otro' }).expect(409)).code).toBe('TOPIC_ARCHIVED');
    });

    it('finds the topic by any spelling of its id', async () => {
      await storeProduct(w.app, LETTERED_PRODUCT, 'LTR');
      await storeTopic(w.app, LETTERED_TOPIC, LETTERED_PRODUCT, 'Lettered');
      await rename(await world.productAdminOf(LETTERED_PRODUCT), LETTERED_TOPIC.toUpperCase(), { name: 'Renamed' }).expect(204);
      expect((await storedTopic(LETTERED_TOPIC))?.['name']).toBe('Renamed');
    });

    it('answers 404 TOPIC_NOT_FOUND for a topic that does not exist or is not an id, without repeating it', async () => {
      const admin = await world.productAdminOf(w.productA);
      expect(w.problem(await rename(admin, UNKNOWN, { name: 'Otro' }).expect(404))).toMatchObject({ code: 'TOPIC_NOT_FOUND', status: 404 });
      const res = await rename(admin, encodeURIComponent('ada@example.test'), { name: 'Otro' }).expect(404);
      expect(w.problem(res).code).toBe('TOPIC_NOT_FOUND');
      expect(JSON.stringify(res.body)).not.toContain('ada@example.test');
    });

    it.each([
      ['no name', {}],
      ['a blank name', { name: ' ' }],
      ['a name over 100 characters', { name: 'x'.repeat(101) }],
      ['an archived flag in the body', { name: 'Otro', archived: true }],
    ])('refuses %s as a body (422 VALIDATION_FAILED), changing nothing', async (_, body) => {
      const admin = await world.productAdminOf(w.productA);
      const id = await create(admin, 'Facturación');
      expect(w.problem(await rename(admin, id, body).expect(422)).code).toBe('VALIDATION_FAILED');
      expect((await storedTopic(id))?.['name']).toBe('Facturación');
    });
  });

  describe('archiving a topic (PRODUCT_ADMIN of the product of the topic)', () => {
    it('archives a topic: 204, it stays in the list, audited with the ids; archiving it again writes nothing', async () => {
      const admin = await world.productAdminOf(w.productA);
      const id = await create(admin, 'Facturación');
      await archive(admin, id).expect(204);
      expect(await storedTopic(id)).toMatchObject({ archived: true, name: 'Facturación' });
      expect(((await list(admin, w.productA).expect(200)).body as Page).items[0]).toMatchObject({ id, archived: true });
      await w.dispatcher.drain();
      expect((await auditOf(id)).filter((e) => e.eventType === 'products.topic-archived').map((e) => e.facts)).toEqual([{ productId: w.productA, topicId: id }]);
      const outbox = await w.count('outbox');
      await archive(admin, id).expect(204);
      expect(await w.count('outbox')).toBe(outbox);
    });

    it('answers 404 TOPIC_NOT_FOUND for a topic that does not exist or is not an id, and finds the topic by any spelling of its id', async () => {
      const admin = await world.productAdminOf(w.productA);
      expect(w.problem(await archive(admin, UNKNOWN).expect(404)).code).toBe('TOPIC_NOT_FOUND');
      expect(w.problem(await archive(admin, encodeURIComponent('ada@example.test')).expect(404)).code).toBe('TOPIC_NOT_FOUND');
      await storeProduct(w.app, LETTERED_PRODUCT, 'LTR');
      await storeTopic(w.app, LETTERED_TOPIC, LETTERED_PRODUCT, 'Lettered');
      await archive(await world.productAdminOf(LETTERED_PRODUCT), LETTERED_TOPIC.toUpperCase()).expect(204);
      expect((await storedTopic(LETTERED_TOPIC))?.['archived']).toBe(true);
    });
  });

  describe('the topics of another product and the credentials', () => {
    it('refuses everybody who is not a PRODUCT_ADMIN of the product of the topic (403), the platform admin without a membership included, changing nothing', async () => {
      const id = await create(await world.productAdminOf(w.productA), 'Facturación');
      for (const who of await world.notAdminsOfA()) {
        expect(w.problem(await rename(who, id, { name: 'Otro' }).expect(403)).code).toBe('PRODUCT_ADMINISTRATION_NOT_ALLOWED');
        expect(w.problem(await archive(who, id).expect(403)).code).toBe('PRODUCT_ADMINISTRATION_NOT_ALLOWED');
      }
      expect(await storedTopic(id)).toMatchObject({ name: 'Facturación', archived: false });
    });

    it('is the agents\' alone: a customer token, an API key and no credentials are refused at the door (401)', async () => {
      const id = await create(await world.productAdminOf(w.productA), 'Facturación');
      await rename(await w.customer(), id, { name: 'Otro' }).expect(401);
      await archive(w.service(w.serviceKeyA), id).expect(401);
      await w.http.put(`/v1/topics/${id}/name`).send({ name: 'Otro' }).expect(401);
      await w.http.post(`/v1/topics/${id}/archive`).expect(401);
    });
  });
});
