import { knowledgeEventSchemas } from '@tasuke/contracts';
import type { Model } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { expectOk } from '../../../../../test/support/result.js';
import { contextOfCurrentTenant, scoped, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { AggregateWriter } from '../../../../shared/infrastructure/persistence/aggregate-writer.js';
import { EventSchemaRegistry } from '../../../../shared/infrastructure/persistence/event-schema-registry.js';
import { MongoTransactionRunner } from '../../../../shared/infrastructure/persistence/mongo-transaction-runner.js';
import { OutboxMapper } from '../../../../shared/infrastructure/persistence/outbox.mapper.js';
import { OutboxSchema } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import type { OutboxDoc } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { Article } from '../../../domain/article.js';
import { ArticleTopicReferences } from '../../article-topic-references.js';
import { ArticleEditorSchema, ArticleSchema, ArticleVersionSchema } from '../article.schema.js';
import type { ArticleDoc, ArticleEditorDoc, ArticleVersionDoc } from '../article.schema.js';
import { MongoArticleEditingStore } from '../mongo-article-editing.store.js';
import { MongoArticleRepository, MongoArticleVersionRepository } from '../mongo-article.repository.js';
import { articleStoreContract } from './article.repository.contract.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const TOPIC = '00000000-0000-7000-8000-0000000000c1';
const OTHER_TOPIC = '00000000-0000-7000-8000-0000000000c2';
const contexts = new DefaultDomainContextFactory(new FakeClock(new Date('2026-12-24T12:00:00.000Z')), new FakeIdGenerator());
const ctx = () => contextOfCurrentTenant(contexts.create({ actor: { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-0000000000e1', tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'PRODUCT_ADMIN' }], teamIds: [] } }));

describe('the Mongo stores of the articles', () => {
  let db: TestDatabase;
  let docs: Model<ArticleDoc>;
  let versionDocs: Model<ArticleVersionDoc>;
  let editorDocs: Model<ArticleEditorDoc>;
  let outbox: Model<OutboxDoc>;
  let articles: MongoArticleRepository;

  beforeAll(async () => {
    db = await openTestDatabase();
    docs = db.connection.model<ArticleDoc>('Article', ArticleSchema);
    versionDocs = db.connection.model<ArticleVersionDoc>('ArticleVersion', ArticleVersionSchema);
    editorDocs = db.connection.model<ArticleEditorDoc>('ArticleEditor', ArticleEditorSchema);
    outbox = db.connection.model<OutboxDoc>('Outbox', OutboxSchema);
    await Promise.all([docs.init(), versionDocs.init(), editorDocs.init(), outbox.init()]);
    const schemas = new EventSchemaRegistry();
    for (const [type, schema] of Object.entries(knowledgeEventSchemas)) schemas.register(type, schema); // the real contracts
    articles = new MongoArticleRepository(scoped(docs), new AggregateWriter(new MongoTransactionRunner(db.connection), outbox, new OutboxMapper(schemas)));
  });
  afterAll(async () => {
    await db.close();
  });
  const reset = async (): Promise<void> => {
    await Promise.all([docs.deleteMany({}), versionDocs.deleteMany({}), editorDocs.deleteMany({}), outbox.deleteMany({})]);
  };
  const events = async () => (await outbox.find().sort({ occurredAt: 1, _id: 1 }).lean()).map((row) => ({ type: row.type, payload: row.payload }));

  articleStoreContract(() => Promise.resolve({ articles, versions: new MongoArticleVersionRepository(scoped(versionDocs)), editing: new MongoArticleEditingStore(scoped(editorDocs)), reset, events }));

  it('reads an article of before there were translations: it has none, and what changed last is all of it (ADR-0172 §9)', async () => {
    await reset();
    const article = expectOk(Article.create({ productId: PRODUCT, content: { title: 'Uno', summary: 'S', text: 'T', topicIds: [TOPIC], language: 'es' } }, ctx()));
    expectOk(await articles.save(article));
    await docs.updateOne({}, { $unset: { translations: 1, changedIn: 1 }, $set: { version: 4 } });
    const before = (await articles.findById(article.id)).unwrap();
    expect(before.toSnapshot()).toMatchObject({ version: 4, translations: [], changedIn: 4 });
    expect([before.changedSince(3), before.changedSince(4), before.changedSince(3, 'en')]).toEqual([true, false, false]);
    expect((await articles.listByProduct(PRODUCT))[0]?.translations).toEqual([]);
    expectOk(before.publish(ctx()));
    expectOk(before.saveTranslation('en', { title: 'One', summary: 'S', text: 'T' }, ctx()));
    expectOk(await articles.save(before));
    expect((await articles.findById(article.id)).unwrap().toSnapshot()).toMatchObject({ version: 5, changedIn: 5, translations: [{ language: 'en', changedIn: 5 }] });
  });

  it('reads an article of before it could have a video: it has none, nor subtitles nor sound (ADR-0179 §8)', async () => {
    await reset();
    const article = expectOk(Article.create({ productId: PRODUCT, content: { title: 'Uno', summary: 'S', text: 'T', topicIds: [TOPIC], language: 'es' } }, ctx()));
    expectOk(article.publish(ctx()));
    expectOk(await articles.save(article));
    await docs.updateOne({}, { $unset: { 'published.content.video': 1, 'published.content.captionsId': 1, 'published.content.audioId': 1 } });
    expect((await articles.findById(article.id)).unwrap().toSnapshot()).toEqual({ ...article.toSnapshot(), version: 1 });
    expect(await articles.listPublished(PRODUCT)).toMatchObject([{ id: article.id, video: null }]);
  });

  it('forgets who is editing by itself', async () => {
    expect((await editorDocs.collection.indexes()).find((index) => index.key['until'] === 1)).toMatchObject({ expireAfterSeconds: 0 });
  });

  describe('a topic that is deleted (ADR-0115 §2)', () => {
    beforeEach(reset);

    it('is counted, and leaves the articles that name it, each with its event', async () => {
      const stored = async (topicIds: string[]): Promise<string> => {
        const article = expectOk(Article.create({ productId: PRODUCT, content: { title: 'Uno', summary: 'S', text: 'T', topicIds, language: 'es' } }, ctx()));
        expectOk(article.publish(ctx()));
        expectOk(await articles.save(article));
        return article.id;
      };
      const [both, one] = [await stored([TOPIC, OTHER_TOPIC]), await stored([TOPIC])];
      await stored([OTHER_TOPIC]);
      const references = new ArticleTopicReferences(articles);
      expect(await references.countNaming(PRODUCT, TOPIC)).toBe(2);
      expectOk(await references.forget(PRODUCT, TOPIC, ctx()));
      expect(await references.countNaming(PRODUCT, TOPIC)).toBe(0);
      expect((await articles.findById(both)).unwrap().toSnapshot()).toMatchObject({ status: 'PUBLISHED', lastNumber: 1, published: { content: { topicIds: [OTHER_TOPIC] } } });
      expect((await articles.findById(one)).unwrap().topicIds).toEqual([]);
      expect((await events()).filter((event) => event.type === 'knowledge.article-updated')).toHaveLength(2);
    });
  });
});
