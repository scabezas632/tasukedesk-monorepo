import type { Model } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { expectOk } from '../../../../../test/support/result.js';
import { scoped } from '../../../../../test/support/tenant.js';
import { EmailConversation } from '../../../domain/email-conversation.js';
import { EmailConversationSchema } from '../email-conversation.schema.js';
import type { EmailConversationDoc } from '../email-conversation.schema.js';
import { MongoEmailConversationRepository } from '../mongo-email-conversation.repository.js';
import { emailConversationRepositoryContract } from './email-conversation.repository.contract.js';

describe('MongoEmailConversationRepository', () => {
  let db: TestDatabase;
  let model: Model<EmailConversationDoc>;
  let repository: MongoEmailConversationRepository;
  beforeAll(async () => {
    db = await openTestDatabase();
    model = db.connection.model<EmailConversationDoc>('EmailConversation', EmailConversationSchema);
    await model.init();
    repository = new MongoEmailConversationRepository(scoped(model));
  });
  afterAll(async () => {
    await db.close();
  });

  emailConversationRepositoryContract(() => Promise.resolve({ repository, reset: async () => { await model.deleteMany({}); } }));

  it('keeps the addresses under pii, for the anonymizer (ADR-0021)', async () => {
    await model.deleteMany({});
    expectOk(await repository.save(EmailConversation.start({ ticketId: '00000000-0000-7000-8000-0000000000a9', participants: ['ana@example.org'], senderAuthenticated: true, thread: { mailboxId: '00000000-0000-7000-8000-0000000000e1', threadId: 't' } })));
    const doc = await model.collection.findOne({});
    expect(doc?.['pii']).toEqual({ participants: ['ana@example.org'] });
    expect(JSON.stringify({ ...doc, pii: undefined })).not.toContain('ana@');
  });
});
