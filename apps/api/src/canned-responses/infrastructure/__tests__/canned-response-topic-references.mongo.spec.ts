import { cannedResponsesEventSchemas } from '@tasuke/contracts';
import type { Model } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { openTestDatabase } from '../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../test/support/mongo.js';
import { expectOk } from '../../../../test/support/result.js';
import { contextOfCurrentTenant, inTenant, OTHER_TENANT_ID, scoped, TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { AggregateWriter } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import { EventSchemaRegistry } from '../../../shared/infrastructure/persistence/event-schema-registry.js';
import { MongoTransactionRunner } from '../../../shared/infrastructure/persistence/mongo-transaction-runner.js';
import { OutboxMapper } from '../../../shared/infrastructure/persistence/outbox.mapper.js';
import { OutboxSchema } from '../../../shared/infrastructure/persistence/outbox.schema.js';
import type { OutboxDoc } from '../../../shared/infrastructure/persistence/outbox.schema.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { CannedResponse } from '../../domain/canned-response.js';
import type { CannedResponseOwner } from '../../domain/canned-response.js';
import { CannedResponseTopicReferences } from '../canned-response-topic-references.js';
import { CannedResponseSchema } from '../persistence/canned-response.schema.js';
import type { CannedResponseDoc } from '../persistence/canned-response.schema.js';
import { MongoCannedResponseRepository } from '../persistence/mongo-canned-response.repository.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000ab';
const TEAM = '00000000-0000-7000-8000-0000000000b1';
const ADA = '00000000-0000-7000-8000-0000000000e1';
const OTHER_AGENT = '00000000-0000-7000-8000-0000000000e2';
const TOPIC = '00000000-0000-7000-8000-0000000000c1';
const OTHER_TOPIC = '00000000-0000-7000-8000-0000000000c2';
const contexts = new DefaultDomainContextFactory(new FakeClock(new Date('2026-11-16T12:00:00.000Z')), new FakeIdGenerator());
const ctx = () =>
  contextOfCurrentTenant(contexts.create({ actor: { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADA, tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'PRODUCT_ADMIN' }], teamIds: [TEAM] } }));

/** ADR-0114 §2: the quick replies that name a topic, for the usages, and their cleanup when the topic is deleted. */
describe('CannedResponseTopicReferences (what DeleteTopic and GetTopicUsages ask of quick replies)', () => {
  let db: TestDatabase;
  let docs: Model<CannedResponseDoc>;
  let outbox: Model<OutboxDoc>;
  let repository: MongoCannedResponseRepository;
  let references: CannedResponseTopicReferences;

  beforeAll(async () => {
    db = await openTestDatabase();
    docs = db.connection.model<CannedResponseDoc>('CannedResponse', CannedResponseSchema);
    outbox = db.connection.model<OutboxDoc>('Outbox', OutboxSchema);
    await Promise.all([docs.init(), outbox.init()]);
    const schemas = new EventSchemaRegistry();
    for (const [type, schema] of Object.entries(cannedResponsesEventSchemas)) schemas.register(type, schema);
    repository = new MongoCannedResponseRepository(scoped(docs), new AggregateWriter(new MongoTransactionRunner(db.connection), outbox, new OutboxMapper(schemas)));
    references = new CannedResponseTopicReferences(scoped(docs), repository);
  });
  beforeEach(async () => {
    await Promise.all([docs.deleteMany({}), outbox.deleteMany({})]);
  });
  afterAll(async () => {
    await db.close();
  });

  const reply = async (title: string, topicIds: string[], owner: CannedResponseOwner = { scope: 'PRODUCT' }, productId = PRODUCT, archived = false): Promise<string> => {
    const created = expectOk(CannedResponse.create({ productId, owner, usage: 'ANY', title, shortcut: null, topicIds, text: 'Hola' }, ctx()));
    if (archived) created.archive(ctx());
    expectOk(await repository.save(created));
    return created.id;
  };
  const topicsOf = async (id: string): Promise<string[]> => (await repository.findById(id)).unwrap().topicIds;

  it('lists the shared replies of the product that name the topic, archived ones included, with their title and scope, and only counts the personal ones', async () => {
    const product = await reply('Reembolso', [TOPIC, OTHER_TOPIC]);
    const team = await reply('Equipo', [TOPIC], { scope: 'TEAM', teamId: TEAM }, PRODUCT, true);
    await reply('Mía', [TOPIC], { scope: 'PERSONAL', agentId: ADA }, PRODUCT, true);
    await reply('De otro agente', [TOPIC], { scope: 'PERSONAL', agentId: OTHER_AGENT });
    await reply('Mía sin el tema', [OTHER_TOPIC], { scope: 'PERSONAL', agentId: ADA });
    await reply('Otra', [OTHER_TOPIC]);
    await reply('Otro producto', [TOPIC], { scope: 'PRODUCT' }, OTHER_PRODUCT);
    const listed = await references.listNaming(PRODUCT, TOPIC.toUpperCase());
    expect([...listed].sort((a, b) => a.title.localeCompare(b.title))).toEqual([
      { id: team, title: 'Equipo', scope: 'TEAM' },
      { id: product, title: 'Reembolso', scope: 'PRODUCT' },
    ]);
    expect(await references.countPersonalNaming(PRODUCT, TOPIC.toUpperCase())).toBe(2);
    expect(await references.listNaming(PRODUCT, 'billing')).toEqual([]);
    expect(await references.countPersonalNaming(PRODUCT, 'billing')).toBe(0);
    expect(await inTenant(OTHER_TENANT_ID, () => references.listNaming(PRODUCT, TOPIC))).toEqual([]);
    expect(await inTenant(OTHER_TENANT_ID, () => references.countPersonalNaming(PRODUCT, TOPIC))).toBe(0);
  });

  it('removes the topic from every reply of the product that names it, with one update event each, and leaves the others alone', async () => {
    const both = await reply('Reembolso', [TOPIC, OTHER_TOPIC]);
    const archived = await reply('Archivada', [TOPIC], { scope: 'PRODUCT' }, PRODUCT, true);
    const other = await reply('Otra', [OTHER_TOPIC]);
    const foreign = await reply('Otro producto', [TOPIC], { scope: 'PRODUCT' }, OTHER_PRODUCT);
    await outbox.deleteMany({});
    expectOk(await references.forget(PRODUCT, TOPIC, ctx()));
    expect(await topicsOf(both)).toEqual([OTHER_TOPIC]);
    expect(await topicsOf(archived)).toEqual([]);
    expect(await topicsOf(other)).toEqual([OTHER_TOPIC]);
    expect(await topicsOf(foreign)).toEqual([TOPIC]);
    const written = await outbox.find().lean();
    expect(written.map((row) => row.type)).toEqual(['canned-responses.canned-response-updated', 'canned-responses.canned-response-updated']);
    expect(written.map((row) => (row.payload as { cannedResponseId: string }).cannedResponseId).sort()).toEqual([archived, both].sort());
  });
});
