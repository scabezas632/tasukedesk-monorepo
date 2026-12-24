import { topicCreatedSchema, topicListSchema, topicUsagesSchema } from '@tasuke/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fromBinary, toBinary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
import type { Binary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
import { configurationWorld } from './support/configuration-world.js';
import { LETTERED_PRODUCT, LETTERED_TOPIC, storeProduct, storeTopic } from './support/lettered-ids.js';
import { captureLogs } from './support/log-capture.js';
import { CreateCannedResponse } from '../src/canned-responses/application/canned-response-administration.js';
import { ConfigureSatisfactionSurvey } from '../src/products/application/satisfaction-survey-settings.js';
import { SatisfactionScale } from '../src/shared/kernel/satisfaction-scale.js';
import { expectOk } from './support/result.js';
import { adminOf, UNKNOWN } from './support/ticketing-world.js';
import type { Headers } from './support/ticketing-world.js';
import { TEST_TENANT_ID } from './support/tenant.js';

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
  const restore = (who: Headers, topicId: string) => w.as(w.http.post(`/v1/topics/${topicId}/restore`), who);
  const move = (who: Headers, topicId: string, body: unknown) => w.as(w.http.put(`/v1/topics/${topicId}/parent`), who).send(body as object);
  const remove = (who: Headers, topicId: string) => w.as(w.http.delete(`/v1/topics/${topicId}`), who);
  const usages = (who: Headers, topicId: string) => w.as(w.http.get(`/v1/topics/${topicId}/usages`), who);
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
  const create = async (admin: Headers, name: string, productId = w.productA, parentTopicId?: string): Promise<string> =>
    ((await add(admin, productId, parentTopicId === undefined ? { name } : { name, parentTopicId }).expect(201)).body as { id: string }).id;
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

    // Review R3: the topics of a product are one document, so concurrent adds meet on its version; the loser loads the tree again instead of answering 409. Two racers: with
    // three attempts each, one loser always has attempts to spare (as many racers as attempts could lose every attempt and answer 409 by design).
    it('lets two concurrent adds of different names on one product both succeed', async () => {
      const admin = await world.productAdminOf(w.productA);
      await create(admin, 'Existente');
      const answers = await Promise.all(['Pagos', 'Acceso'].map((name) => add(admin, w.productA, { name })));
      expect(answers.map((res) => res.status)).toEqual([201, 201]);
      expect(await topicCount()).toBe(3);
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

    // Review R3: a stored tree that is not a tree is corruption: a 500, logged, naming no topic; never rows shown as roots.
    it('answers 500 for a stored tree that is not a tree, and neither the answer nor the log names a topic', async () => {
      const [a, b] = ['00000000-0000-7000-8000-00000000e00a', '00000000-0000-7000-8000-00000000e00b'];
      await w.connection.collection('topic_trees').insertOne({
        _id: toBinary(w.productA) as never,
        tenantId: toBinary(TEST_TENANT_ID), // stored in the tenant of the requests
        version: 1,
        topics: [
          { id: toBinary(a), parentTopicId: toBinary(b), name: SECRET_TOPIC_NAME, archived: false },
          { id: toBinary(b), parentTopicId: toBinary(a), name: SECRET_TOPIC_NAME, archived: false },
        ],
      });
      const res = await list(await world.productAdminOf(w.productA), w.productA).expect(500);
      expect(w.problem(res).detail).toBe('An unexpected error occurred');
      logs.expectLive();
      expect(logs.lines.some((line) => line.includes('request_failed status=500') && line.includes('topic-page'))).toBe(true); // logged with the place it failed (the stack), never its message
      expect(JSON.stringify([res.body, logs.lines])).not.toContain(SECRET_TOPIC_NAME);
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

  describe('the tree of topics (ADR-0042: up to three levels, any node a ticket\'s topic)', () => {
    it('adds a child under a topic: the list says its parent and its depth, and the audit says its parent by id', async () => {
      const admin = await world.agentWith(w.productA, 'PRODUCT_ADMIN');
      const mobile = await create(admin.headers, 'Aplicación Mobile');
      const login = await create(admin.headers, SECRET_TOPIC_NAME, w.productA, mobile);
      const android = await create(admin.headers, 'Android', w.productA, login.toUpperCase());
      const res = await list(admin.headers, w.productA).expect(200);
      expect(topicListSchema.parse(res.body)).toEqual(res.body);
      expect((res.body as Page).items.map((t) => [t.id, t.parentTopicId, t.depth])).toEqual([[android, login, 3], [login, mobile, 2], [mobile, null, 1]]);
      await w.dispatcher.drain();
      expect((await auditOf(login)).map((e) => e.facts)).toEqual([{ productId: w.productA, topicId: login, parentTopicId: mobile }]);
      expect(JSON.stringify(await w.connection.collection('outbox').find().toArray())).not.toContain(SECRET_TOPIC_NAME);
    });

    it('lets two parents each have a child with the same name, and refuses the name twice under one parent', async () => {
      const admin = await world.productAdminOf(w.productA);
      const [mobile, web] = [await create(admin, 'Aplicación Mobile'), await create(admin, 'Portal Web')];
      await create(admin, 'Acceso', w.productA, mobile);
      await create(admin, 'Acceso', w.productA, web);
      expect(w.problem(await add(admin, w.productA, { name: 'ACCESO', parentTopicId: web }).expect(409)).code).toBe('TOPIC_NAME_TAKEN');
    });

    it('answers 422 TOPIC_DEPTH_EXCEEDED for a fourth level and 422 TOPIC_PARENT_NOT_AVAILABLE for a parent that is not an active topic of the product, writing nothing', async () => {
      const admin = await world.productAdminOf(w.productA);
      const a = await create(admin, 'A');
      const c = await create(admin, 'C', w.productA, await create(admin, 'B', w.productA, a));
      const old = await create(admin, 'Viejo');
      await archive(admin, old).expect(204);
      const foreign = await create(await world.productAdminOf(w.productB), 'Ajeno', w.productB);
      const topics = await topicCount();
      expect(w.problem(await add(admin, w.productA, { name: 'D', parentTopicId: c }).expect(422))).toMatchObject({ code: 'TOPIC_DEPTH_EXCEEDED', status: 422 });
      for (const parentTopicId of [UNKNOWN, old, foreign]) {
        expect(w.problem(await add(admin, w.productA, { name: 'Hijo', parentTopicId }).expect(422)).code).toBe('TOPIC_PARENT_NOT_AVAILABLE');
      }
      expect(w.problem(await add(admin, w.productA, { name: 'Hijo', parentTopicId: 'Aplicación Mobile' }).expect(422)).code).toBe('VALIDATION_FAILED');
      expect(await topicCount()).toBe(topics);
    });

    it('moves a topic with its subtree: 204, ids and depths follow, audited with both parents; the same parent writes nothing', async () => {
      const admin = await world.productAdminOf(w.productA);
      const [mobile, web] = [await create(admin, 'Aplicación Mobile'), await create(admin, 'Portal Web')];
      const login = await create(admin, 'Problema de Login', w.productA, mobile);
      const android = await create(admin, 'Android', w.productA, login);
      await move(admin, login, { parentTopicId: web }).expect(204);
      const depths = ((await list(admin, w.productA).expect(200)).body as Page).items.map((t) => [t.id, t.parentTopicId, t.depth]);
      expect(depths).toEqual(expect.arrayContaining([[login, web, 2], [android, login, 3]]));
      await w.dispatcher.drain();
      expect((await auditOf(login)).filter((e) => e.eventType === 'products.topic-moved').map((e) => e.facts)).toEqual([
        { productId: w.productA, topicId: login, fromParentTopicId: mobile, toParentTopicId: web },
      ]);
      const outbox = await w.count('outbox');
      await move(admin, login, { parentTopicId: web }).expect(204);
      expect(await w.count('outbox')).toBe(outbox);
      await move(admin, login.toUpperCase(), { parentTopicId: null }).expect(204);
      expect((await storedTopic(login))?.['parentTopicId']).toBeNull();
    });

    it('refuses a move that makes a cycle (422 TOPIC_MOVE_CYCLE), goes deeper than three levels (422 TOPIC_DEPTH_EXCEEDED) or has no parent in the body (422 VALIDATION_FAILED)', async () => {
      const admin = await world.productAdminOf(w.productA);
      const mobile = await create(admin, 'Aplicación Mobile');
      const login = await create(admin, 'Problema de Login', w.productA, mobile);
      await create(admin, 'Android', w.productA, login);
      const help = await create(admin, 'Ayuda', w.productA, await create(admin, 'Portal Web'));
      expect(w.problem(await move(admin, mobile, { parentTopicId: login }).expect(422)).code).toBe('TOPIC_MOVE_CYCLE');
      expect(w.problem(await move(admin, login, { parentTopicId: help }).expect(422)).code).toBe('TOPIC_DEPTH_EXCEEDED');
      expect(w.problem(await move(admin, login, {}).expect(422)).code).toBe('VALIDATION_FAILED');
      expect(w.problem(await move(admin, UNKNOWN, { parentTopicId: null }).expect(404)).code).toBe('TOPIC_NOT_FOUND');
      const old = await create(admin, 'Viejo', w.productA, mobile);
      await archive(admin, old).expect(204);
      expect(w.problem(await move(admin, old, { parentTopicId: null }).expect(409)).code).toBe('TOPIC_ARCHIVED'); // an archived topic is restored first
      expect((await storedTopic(login))?.['parentTopicId']).toEqual(toBinary(mobile));
    });

    it('refuses to archive a topic with active children (409 TOPIC_HAS_ACTIVE_CHILDREN), and restores only under an active parent (409 TOPIC_PARENT_ARCHIVED)', async () => {
      const admin = await world.productAdminOf(w.productA);
      const mobile = await create(admin, 'Aplicación Mobile');
      const login = await create(admin, 'Problema de Login', w.productA, mobile);
      expect(w.problem(await archive(admin, mobile).expect(409))).toMatchObject({ code: 'TOPIC_HAS_ACTIVE_CHILDREN', status: 409 });
      await archive(admin, login).expect(204);
      await archive(admin, mobile).expect(204);
      expect(w.problem(await restore(admin, login).expect(409)).code).toBe('TOPIC_PARENT_ARCHIVED');
      await restore(admin, mobile).expect(204);
      await restore(admin, login).expect(204);
      expect(await storedTopic(login)).toMatchObject({ archived: false });
      await w.dispatcher.drain();
      expect((await auditOf(login)).filter((e) => e.eventType === 'products.topic-restored').map((e) => e.facts)).toEqual([{ productId: w.productA, topicId: login }]);
      const outbox = await w.count('outbox');
      await restore(admin, login).expect(204);
      expect(await w.count('outbox')).toBe(outbox);
    });

    it('answers 409 TOPIC_NAME_TAKEN when an active sibling took the name of an archived topic, and 404 for an unknown one', async () => {
      const admin = await world.productAdminOf(w.productA);
      const old = await create(admin, 'Acceso');
      await archive(admin, old).expect(204);
      await create(admin, 'acceso');
      expect(w.problem(await restore(admin, old).expect(409)).code).toBe('TOPIC_NAME_TAKEN');
      expect(w.problem(await restore(admin, UNKNOWN).expect(404)).code).toBe('TOPIC_NOT_FOUND');
    });
  });

  describe('deleting a topic no ticket has (ADR-0115 §2)', () => {
    const SECRET_REPLY_TITLE = 'Secret reply title';
    const SECRET_RULE_NAME = 'Secret rule name';
    const SECRET_PERSONAL_TITLE = 'Secret personal reply title';
    const replyNaming = async (topicIds: string[]): Promise<string> =>
      expectOk(await w.app.get(CreateCannedResponse).execute({ actor: adminOf(w.productA), productId: w.productA, scope: 'PRODUCT', usage: 'ANY', title: SECRET_REPLY_TITLE, shortcut: null, topicIds, text: 'Hola' })).cannedResponseId;
    /** A personal quick reply of another agent (ADA): ADR-0080 lets nobody but its owner see it, not even the PRODUCT_ADMIN. */
    const personalReplyNaming = async (topicIds: string[]): Promise<string> =>
      ((await w.as(w.http.post('/v1/canned-responses'), w.agent(w.ada)).send({ productId: w.productA, scope: 'PERSONAL', usage: 'ANY', title: SECRET_PERSONAL_TITLE, topicIds, text: 'Hola' }).expect(201)).body as { id: string }).id;
    const ruleNaming = async (admin: Headers, topicId: string): Promise<string> =>
      ((await w.as(w.http.post(`/v1/products/${w.productA}/automation-rules`), admin).send({
        name: SECRET_RULE_NAME,
        trigger: { type: 'EVENT', event: 'TICKET_CREATED' },
        conditions: { all: [{ field: 'TOPIC', operator: 'IS', value: topicId }], any: [] },
        actions: [{ type: 'SET_TOPIC', topicId }, { type: 'SET_PRIORITY', priority: 'HIGH' }],
        stopProcessing: false,
        enabled: true,
      }).expect(201)).body as { id: string }).id;
    const excludeFromSurvey = async (excludedTopicIds: string[]): Promise<void> => {
      expectOk(await w.app.get(ConfigureSatisfactionSurvey).execute({
        actor: adminOf(w.productA), productId: w.productA, enabled: false, delayHours: 24, frequencyCapDays: 7, scale: SatisfactionScale.THUMBS, lowRatingReasons: [], lowRatingBellEnabled: true, template: null, excludedTopicIds,
      }));
    };
    const openTicketWith = async (topicId: string): Promise<void> => {
      await w.as(w.http.post('/v1/tickets'), w.service(w.serviceKeyA)).send({ body: 'My invoice is wrong', requester: { email: 'jane@acme.example.test' }, topicId }).expect(201);
    };

    it('lists where the topic is used, then deletes it (204) and cleans the quick replies, the rules (paused) and the survey in one go, audited with ids only', async () => {
      const admin = await world.agentWith(w.productA, 'PRODUCT_ADMIN');
      const parent = await create(admin.headers, 'Aplicación Mobile');
      const topic = await create(admin.headers, SECRET_TOPIC_NAME, w.productA, parent);
      const kept = await create(admin.headers, 'Portal Web');
      const reply = await replyNaming([topic, kept]);
      const personal = await personalReplyNaming([topic, kept]);
      const rule = await ruleNaming(admin.headers, topic);
      await excludeFromSurvey([topic, kept]);
      const res = await usages(admin.headers, topic.toUpperCase()).expect(200);
      expect(topicUsagesSchema.parse(res.body)).toEqual(res.body);
      expect(res.body).toEqual({
        topicId: topic,
        productId: w.productA,
        tickets: { count: 0, capped: false },
        children: [],
        cannedResponses: [{ id: reply, title: SECRET_REPLY_TITLE, scope: 'PRODUCT' }],
        personalCannedResponses: 1,
        articles: 0,
        automationRules: [{ id: rule, name: SECRET_RULE_NAME, enabled: true, byCondition: true, byAction: true }],
        excludedFromSatisfactionSurvey: true,
        groupAliases: [], // ADR-0116 §10: no group points at it (product-groups.e2e-spec.ts deletes one that does)
      });
      expect(JSON.stringify(res.body)).not.toMatch(new RegExp(`${SECRET_PERSONAL_TITLE}|${personal}|${w.ada}`));

      await remove(admin.headers, topic).expect(204);
      expect(await storedTopic(topic)).toBeUndefined();
      expect(await storedTopic(parent)).toMatchObject({ archived: false });
      const storedReply = await w.connection.collection('canned_responses').findOne({ _id: toBinary(reply) });
      expect((storedReply?.['topicIds'] as Binary[]).map((id) => fromBinary(id))).toEqual([kept]);
      const storedPersonal = await w.connection.collection('canned_responses').findOne({ _id: toBinary(personal) });
      expect((storedPersonal?.['topicIds'] as Binary[]).map((id) => fromBinary(id))).toEqual([kept]);
      const storedRule = (await w.as(w.http.get(`/v1/products/${w.productA}/automation-rules/${rule}`), admin.headers).expect(200)).body as Record<string, unknown>;
      expect(storedRule).toMatchObject({ enabled: false, conditions: { all: [], any: [] }, actions: [{ type: 'SET_PRIORITY', priority: 'HIGH' }] });
      const survey = (await w.as(w.http.get(`/v1/products/${w.productA}/satisfaction-survey`), admin.headers).expect(200)).body as { excludedTopicIds: string[] };
      expect(survey.excludedTopicIds).toEqual([kept]);
      expect(w.problem(await usages(admin.headers, topic).expect(404)).code).toBe('TOPIC_NOT_FOUND');

      await w.dispatcher.drain();
      const deleted = (await auditOf(topic)).filter((e) => e.eventType === 'products.topic-deleted');
      expect(deleted.map((e) => [e.facts, e.actor])).toEqual([[{ productId: w.productA, topicId: topic, parentTopicId: parent }, { type: 'AGENT', id: admin.id }]]);
      logs.expectLive();
      expect(JSON.stringify([logs.lines, await w.connection.collection('outbox').find().toArray()])).not.toMatch(new RegExp(`${SECRET_TOPIC_NAME}|${SECRET_REPLY_TITLE}|${SECRET_RULE_NAME}`));
    });

    it('deletes an archived topic too', async () => {
      const admin = await world.productAdminOf(w.productA);
      const topic = await create(admin, 'Facturación');
      await archive(admin, topic).expect(204);
      await remove(admin, topic).expect(204);
      expect(await storedTopic(topic)).toBeUndefined();
    });

    it('answers 409 TOPIC_HAS_TICKETS while any ticket has it, archived or not, writing nothing; the usages count the tickets', async () => {
      const admin = await world.productAdminOf(w.productA);
      const topic = await create(admin, 'Facturación');
      await openTicketWith(topic);
      await openTicketWith(topic);
      expect(((await usages(admin, topic).expect(200)).body as { tickets: unknown }).tickets).toEqual({ count: 2, capped: false });
      const outbox = await w.count('outbox');
      expect(w.problem(await remove(admin, topic).expect(409))).toMatchObject({ code: 'TOPIC_HAS_TICKETS', status: 409 });
      await archive(admin, topic).expect(204);
      expect(w.problem(await remove(admin, topic).expect(409)).code).toBe('TOPIC_HAS_TICKETS');
      expect(await storedTopic(topic)).toMatchObject({ archived: true });
      expect(await w.count('outbox')).toBe(outbox + 1); // the archive only
    });

    it('answers 409 TOPIC_HAS_CHILDREN for a topic with children, archived ones included; the usages list them', async () => {
      const admin = await world.productAdminOf(w.productA);
      const parent = await create(admin, 'Aplicación Mobile');
      const child = await create(admin, 'Problema de Login', w.productA, parent);
      await archive(admin, child).expect(204);
      expect(((await usages(admin, parent).expect(200)).body as { children: unknown }).children).toEqual([{ id: child, name: 'Problema de Login', archived: true }]);
      expect(w.problem(await remove(admin, parent).expect(409)).code).toBe('TOPIC_HAS_CHILDREN');
      expect(await storedTopic(parent)).toBeDefined();
    });

    it('answers 404 TOPIC_NOT_FOUND for a topic that does not exist or is not an id, on both routes', async () => {
      const admin = await world.productAdminOf(w.productA);
      expect(w.problem(await remove(admin, UNKNOWN).expect(404)).code).toBe('TOPIC_NOT_FOUND');
      expect(w.problem(await remove(admin, 'facturacion').expect(404)).code).toBe('TOPIC_NOT_FOUND');
      expect(w.problem(await usages(admin, UNKNOWN).expect(404)).code).toBe('TOPIC_NOT_FOUND');
    });

    it('refuses everybody who is not a PRODUCT_ADMIN of the product of the topic (403), and anybody without an agent token (401)', async () => {
      const topic = await create(await world.productAdminOf(w.productA), 'Facturación');
      for (const who of await world.notAdminsOfA()) {
        expect(w.problem(await remove(who, topic).expect(403)).code).toBe('PRODUCT_ADMINISTRATION_NOT_ALLOWED');
        expect(w.problem(await usages(who, topic).expect(403)).code).toBe('PRODUCT_ADMINISTRATION_NOT_ALLOWED');
      }
      await remove(w.service(w.serviceKeyA), topic).expect(401);
      await w.http.delete(`/v1/topics/${topic}`).expect(401);
      await w.http.get(`/v1/topics/${topic}/usages`).expect(401);
      expect(await storedTopic(topic)).toBeDefined();
    });
  });

  describe('the topics of another product and the credentials', () => {
    it('refuses everybody who is not a PRODUCT_ADMIN of the product of the topic (403), the platform admin without a membership included, changing nothing', async () => {
      const id = await create(await world.productAdminOf(w.productA), 'Facturación');
      for (const who of await world.notAdminsOfA()) {
        expect(w.problem(await rename(who, id, { name: 'Otro' }).expect(403)).code).toBe('PRODUCT_ADMINISTRATION_NOT_ALLOWED');
        expect(w.problem(await archive(who, id).expect(403)).code).toBe('PRODUCT_ADMINISTRATION_NOT_ALLOWED');
        expect(w.problem(await move(who, id, { parentTopicId: null }).expect(403)).code).toBe('PRODUCT_ADMINISTRATION_NOT_ALLOWED');
        expect(w.problem(await restore(who, id).expect(403)).code).toBe('PRODUCT_ADMINISTRATION_NOT_ALLOWED');
      }
      expect(await storedTopic(id)).toMatchObject({ name: 'Facturación', archived: false });
    });

    it('is the agents\' alone: a customer token, an API key and no credentials are refused at the door (401)', async () => {
      const id = await create(await world.productAdminOf(w.productA), 'Facturación');
      await rename(await w.customer(), id, { name: 'Otro' }).expect(401);
      await archive(w.service(w.serviceKeyA), id).expect(401);
      await w.http.put(`/v1/topics/${id}/name`).send({ name: 'Otro' }).expect(401);
      await w.http.post(`/v1/topics/${id}/archive`).expect(401);
      await w.http.post(`/v1/topics/${id}/restore`).expect(401);
      await w.http.put(`/v1/topics/${id}/parent`).send({ parentTopicId: null }).expect(401);
    });
  });
});
