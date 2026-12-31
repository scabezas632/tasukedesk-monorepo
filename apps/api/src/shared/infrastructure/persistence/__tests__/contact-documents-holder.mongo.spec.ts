import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { OTHER_TENANT_ID, scoped, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { knowledgePersonalDataHolder } from '../../../../knowledge/infrastructure/persistence/knowledge-personal-data-holder.js';
import { ArticleReadingSchema } from '../../../../knowledge/infrastructure/persistence/article-reading.schema.js';
import { CertificateSchema } from '../../../../knowledge/infrastructure/persistence/certificate.schema.js';
import { ExamAttemptSchema } from '../../../../knowledge/infrastructure/persistence/exam-attempt.schema.js';
import { LearningProgressSchema } from '../../../../knowledge/infrastructure/persistence/learning-progress.schema.js';
import { CustomerSubscriptionSchema } from '../../../../notifications/infrastructure/persistence/customer-subscription.schema.js';
import { notificationsPersonalDataHolder } from '../../../../notifications/infrastructure/persistence/notifications-personal-data-holder.js';
import { toBinary } from '../uuid-binary.js';

const idOf = (n: number): string => `00000000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const [ANA, ANA_AT_WORK, EVA] = [idOf(1), idOf(2), idOf(3)];

/** ADR-0191 §4: what exists only for the person is deleted, in the academy and in the notices of the agents. */
describe('the holders of whole documents', () => {
  let db: TestDatabase;
  let next = 100;
  beforeAll(async () => {
    db = await openTestDatabase();
  });
  afterAll(async () => {
    await db.close();
  });

  const insert = async (collection: string, doc: Record<string, unknown>, tenant = TEST_TENANT_ID): Promise<void> => {
    next += 1;
    await db.connection.collection(collection).insertOne({ _id: toBinary(idOf(next)) as never, tenantId: toBinary(tenant), ...doc });
  };
  const count = (collection: string): Promise<number> => db.connection.collection(collection).countDocuments();

  it('forgets what they did in the academy, of each of their contacts', async () => {
    const holder = knowledgePersonalDataHolder({
      readings: scoped(db.connection.model('ArticleReading', ArticleReadingSchema)),
      attempts: scoped(db.connection.model('ExamAttempt', ExamAttemptSchema)),
      progress: scoped(db.connection.model('LearningProgress', LearningProgressSchema)),
      certificates: scoped(db.connection.model('Certificate', CertificateSchema)),
    });
    const collections = ['article_readings', 'exam_attempts', 'learning_progress', 'certificates'];
    for (const collection of collections) {
      for (const contact of [ANA, ANA_AT_WORK, EVA]) await insert(collection, { contactId: toBinary(contact), n: next });
      await insert(collection, { contactId: toBinary(ANA) }, OTHER_TENANT_ID);
    }
    expect(holder.context).toBe('knowledge');
    expect(await holder.remaining({ contactIds: [ANA, ANA_AT_WORK] })).toBe(8);
    await holder.erase({ contactIds: [ANA, ANA_AT_WORK] });
    expect(await holder.remaining({ contactIds: [ANA, ANA_AT_WORK] })).toBe(0);
    expect(await Promise.all(collections.map(count))).toEqual([2, 2, 2, 2]); // Eva's and the other organization's
    await holder.erase({ contactIds: [] });
    expect(await Promise.all(collections.map(count))).toEqual([2, 2, 2, 2]);
  });

  it('ends the subscriptions to the contact, and not those to a company', async () => {
    const holder = notificationsPersonalDataHolder(scoped(db.connection.model('CustomerSubscription', CustomerSubscriptionSchema)));
    await insert('customer_subscriptions', { agentId: toBinary(idOf(9)), target: 'CONTACT', targetId: toBinary(ANA) });
    await insert('customer_subscriptions', { agentId: toBinary(idOf(9)), target: 'CONTACT', targetId: toBinary(EVA) });
    await insert('customer_subscriptions', { agentId: toBinary(idOf(9)), target: 'COMPANY', targetId: toBinary(ANA) });
    expect(await holder.remaining({ contactIds: [ANA] })).toBe(1);
    await holder.erase({ contactIds: [ANA] });
    expect([holder.context, await holder.remaining({ contactIds: [ANA] }), await count('customer_subscriptions')]).toEqual(['notifications', 0, 2]);
  });
});
