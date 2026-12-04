import type { Model } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { expectOk } from '../../../../../test/support/result.js';
import { scoped, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { toBinary } from '../../../../shared/infrastructure/persistence/uuid-binary.js';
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
    expect(doc?.['pii']).toEqual({ participants: ['ana@example.org'], awaitingFirstReply: [] });
    expect(JSON.stringify({ ...doc, pii: undefined })).not.toContain('ana@');
  });

  // ADR-0141 §5: no migration; a document written before the field reads it as empty.
  it('reads a document stored before the awaiting list as an empty list', async () => {
    await model.deleteMany({});
    const ticketId = '00000000-0000-7000-8000-0000000000a8';
    await model.collection.insertOne({ _id: toBinary(ticketId) as never, version: 2, tenantId: toBinary(TEST_TENANT_ID) as never, senderAuthenticated: true, threads: [], pii: { participants: ['ana@example.org'] } });
    const conversation = (await repository.findByTicket(ticketId)).unwrap();
    expect(conversation.participants).toEqual(['ana@example.org']);
    expect(conversation.awaitingFirstReply).toEqual([]);
    expectOk(await repository.save(conversation));
    expect((await model.collection.findOne({}))?.['pii']).toEqual({ participants: ['ana@example.org'], awaitingFirstReply: [] });
  });

  it('keeps the awaiting addresses under pii too, for the anonymizer (ADR-0141 §5)', async () => {
    await model.deleteMany({});
    const conversation = EmailConversation.start({ ticketId: '00000000-0000-7000-8000-0000000000a7', participants: [], senderAuthenticated: true, thread: { mailboxId: '00000000-0000-7000-8000-0000000000e1', threadId: 't' } });
    conversation.changeByAgent({ add: ['vendor@supplier.example.org'], remove: [] });
    expectOk(await repository.save(conversation));
    const doc = await model.collection.findOne({});
    expect(doc?.['pii']).toEqual({ participants: ['vendor@supplier.example.org'], awaitingFirstReply: ['vendor@supplier.example.org'] });
    expect(JSON.stringify({ ...doc, pii: undefined })).not.toContain('vendor@');
  });
});
