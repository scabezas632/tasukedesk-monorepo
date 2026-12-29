import { knowledgeEventSchemas } from '@tasuke/contracts';
import type { Model } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { FakeKnowledgeCustomers } from '../../../../../test/fakes/fake-knowledge-customers.js';
import { InMemoryArticleReadingStore } from '../../../../../test/fakes/in-memory-article-reading.store.js';
import { InMemoryArticleRepository } from '../../../../../test/fakes/in-memory-article.repository.js';
import { InMemoryExamAttemptStore } from '../../../../../test/fakes/in-memory-exam-attempt.store.js';
import { InMemoryExamRepository } from '../../../../../test/fakes/in-memory-exam.repository.js';
import { InMemoryKnowledgeSettingsRepository } from '../../../../../test/fakes/in-memory-knowledge-settings.repository.js';
import { InMemoryLearningPathRepository } from '../../../../../test/fakes/in-memory-learning-path.repository.js';
import { InMemoryCourseRepository } from '../../../../../test/fakes/in-memory-course.repository.js';
import { InMemoryEventRecorder } from '../../../../../test/in-memory/in-memory-event-recorder.js';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { expectOk } from '../../../../../test/support/result.js';
import { scoped, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { AggregateWriter } from '../../../../shared/infrastructure/persistence/aggregate-writer.js';
import { EventSchemaRegistry } from '../../../../shared/infrastructure/persistence/event-schema-registry.js';
import { MongoTransactionRunner } from '../../../../shared/infrastructure/persistence/mongo-transaction-runner.js';
import { OutboxMapper } from '../../../../shared/infrastructure/persistence/outbox.mapper.js';
import { OutboxSchema } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import type { OutboxDoc } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import type { ActorRef } from '../../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { DEFAULT_PUBLIC_PAGE_APPEARANCE } from '../../../../shared/kernel/public-page-appearance.js';
import { EraseReader } from '../../../application/article-readings.js';
import { CorrectCertificateName, OpenCertificate, ShareCertificate } from '../../../application/customer-certificates.js';
import { KnowledgeAccessPolicy } from '../../../application/knowledge-access.policy.js';
import { Article } from '../../../domain/article.js';
import { Exam } from '../../../domain/exam.js';
import { CryptoCertificateLinks } from '../../crypto-certificate-links.js';
import { CertificateSchema } from '../certificate.schema.js';
import type { CertificateDoc } from '../certificate.schema.js';
import { LearningProgressSchema } from '../learning-progress.schema.js';
import type { LearningProgressDoc } from '../learning-progress.schema.js';
import { MongoCertificateRepository } from '../mongo-certificate.repository.js';
import { MongoLearningProgressStore } from '../mongo-learning-progress.store.js';

const id = (suffix: string): string => `00000000-0000-7000-8000-0000000000${suffix}`;
const [PRODUCT, EDITH, ANA, QUESTION] = [id('aa'), id('e0'), id('e1'), id('c1')];
const ana: ActorRef = { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: ANA, productId: PRODUCT, companyScope: false };
const admin: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: EDITH, tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'PRODUCT_ADMIN' }], teamIds: [] };

/** ADR-0170 §7, §10: the same person in several tabs, and who administers the product, with real transactions. Each case runs many rounds, so that they meet. */
describe('a certificate that is opened several times at once', () => {
  let db: TestDatabase;
  let certificateDocs: Model<CertificateDoc>;
  let progressDocs: Model<LearningProgressDoc>;
  let outbox: Model<OutboxDoc>;
  let certificates: MongoCertificateRepository;
  let progress: MongoLearningProgressStore;
  let open: OpenCertificate;
  let correct: CorrectCertificateName;
  let share: ShareCertificate;
  let erase: EraseReader;
  let articleId: string;
  let name: string;
  const [clock, ids] = [new FakeClock(new Date('2027-01-03T12:00:00.000Z')), new FakeIdGenerator()];
  const contexts = new DefaultDomainContextFactory(clock, ids);

  beforeAll(async () => {
    db = await openTestDatabase();
    certificateDocs = db.connection.model<CertificateDoc>('Certificate', CertificateSchema);
    progressDocs = db.connection.model<LearningProgressDoc>('LearningProgress', LearningProgressSchema);
    outbox = db.connection.model<OutboxDoc>('Outbox', OutboxSchema);
    await Promise.all([certificateDocs.init(), progressDocs.init(), outbox.init()]);
    const schemas = new EventSchemaRegistry();
    for (const [type, schema] of Object.entries(knowledgeEventSchemas)) schemas.register(type, schema);
    certificates = new MongoCertificateRepository(scoped(certificateDocs), new AggregateWriter(new MongoTransactionRunner(db.connection), outbox, new OutboxMapper(schemas)));
    progress = new MongoLearningProgressStore(scoped(progressDocs));
  });
  afterAll(async () => {
    await db.close();
  });

  beforeEach(async () => {
    const [articles, exams, settings] = [new InMemoryArticleRepository(), new InMemoryExamRepository(), new InMemoryKnowledgeSettingsRepository()];
    const ctx = contexts.create({ actor: admin });
    const academy = await settings.of(PRODUCT);
    expectOk(academy.change({ academyName: 'Academia', sharesCertificates: true }, ctx));
    expectOk(await settings.save(academy));
    const article = expectOk(Article.create({ productId: PRODUCT, content: { title: 'Entrar', summary: 's', text: 't', topicIds: [], language: 'es' } }, ctx));
    expectOk(article.publish(ctx));
    expectOk(await articles.save(article));
    const exam = Exam.initial({ kind: 'ARTICLE', id: article.id, productId: PRODUCT });
    const question = { id: QUESTION, kind: 'TRUE_FALSE' as const, text: 'El libro se cierra solo.', options: [], answer: false, reviewArticleId: null };
    expectOk(exam.change({ enabled: true, passMark: 100, attemptsPerDay: 3, shuffled: false, certificate: true, questions: [question] }, ctx));
    expectOk(await exams.save(exam));
    [articleId, name] = [article.id, 'Ana Pérez'];
    const unitOfWork = new MongoTransactionRunner(db.connection);
    const deps = {
      learningPaths: new InMemoryLearningPathRepository(),
      articles, exams, settings, certificates, progress, unitOfWork, contexts,
      courses: new InMemoryCourseRepository(),
      customers: new FakeKnowledgeCustomers({ productIds: [PRODUCT], aliases: [] }),
      people: { namesOf: () => Promise.resolve(new Map([[ANA, { name, company: null }]])) },
      appearances: { appearanceOf: () => Promise.resolve(DEFAULT_PUBLIC_PAGE_APPEARANCE) },
      calendar: { timeZoneOf: () => Promise.resolve('UTC') },
      links: new CryptoCertificateLinks(undefined, undefined),
    };
    [open, correct, share] = [new OpenCertificate(deps), new CorrectCertificateName(deps), new ShareCertificate(deps)];
    const products = { findMany: () => Promise.resolve([{ id: PRODUCT, name: 'Mesa de ayuda', active: true }]) };
    erase = new EraseReader({ certificates, progress, products, unitOfWork, contexts, readings: new InMemoryArticleReadingStore(), attempts: new InMemoryExamAttemptStore(), policy: new KnowledgeAccessPolicy(), events: new InMemoryEventRecorder() });
  });

  /** The person passed the exam, and has not opened the certificate. */
  const earned = async (): Promise<void> => {
    await Promise.all([certificateDocs.deleteMany({}), progressDocs.deleteMany({}), outbox.deleteMany({})]);
    await progress.pass({ id: ids.next(), contactId: ANA, productId: PRODUCT, examId: articleId, number: 1, at: clock.now() });
  };
  const opened = async (): Promise<string> => {
    const result = await open.execute({ actor: ana, certificateId: articleId });
    return result.isErr() ? result.unwrapErr().code : result.unwrap().name;
  };
  const events = async (): Promise<string[]> => (await outbox.find().lean()).map(({ type }) => type.replace('knowledge.certificate-', '')).toSorted();

  it('is issued once, and is the same one in every tab', async () => {
    for (let round = 0; round < 10; round += 1) {
      await earned();
      expect(await Promise.all(Array.from({ length: 8 }, opened))).toEqual(Array<string>(8).fill('Ana Pérez'));
      expect([await certificateDocs.countDocuments(), await events()]).toEqual([1, ['issued']]);
    }
  });

  it('is issued again once, when its name is corrected in every tab', async () => {
    for (let round = 0; round < 10; round += 1) {
      name = 'Ana Pérez';
      await earned();
      await opened();
      name = 'Ana María Pérez';
      const corrected = await Promise.all(Array.from({ length: 3 }, () => correct.execute({ actor: ana, certificateId: articleId })));
      expect(corrected.map((result) => expectOk(result).name)).toEqual(Array<string>(3).fill('Ana María Pérez'));
      expect(await events()).toEqual(['issued', 'reissued']);
    }
  });

  it('has one link, when it is made public in every tab', async () => {
    for (let round = 0; round < 10; round += 1) {
      await earned();
      await opened();
      const turned = await Promise.all(Array.from({ length: 3 }, () => share.execute({ actor: ana, certificateId: articleId, shared: true })));
      const urls = turned.map((result) => expectOk(result).publicLink?.url);
      expect([new Set(urls).size, typeof urls[0]]).toEqual([1, 'string']);
      expect(await events()).toEqual(['issued', 'shared']);
    }
  });

  it('leaves none of somebody who is erased at that moment, whichever comes first', async () => {
    const answers = new Set<string>();
    for (let round = 0; round < 30; round += 1) {
      await earned();
      const [answer, erased] = await Promise.all([opened(), erase.execute({ actor: admin, productId: PRODUCT, contactId: ANA })]);
      expectOk(erased);
      answers.add(answer);
      expect([await certificateDocs.countDocuments(), await progressDocs.countDocuments()]).toEqual([0, 0]);
    }
    for (const answer of answers) expect(['Ana Pérez', 'CERTIFICATE_NOT_FOUND']).toContain(answer);
  });
});
