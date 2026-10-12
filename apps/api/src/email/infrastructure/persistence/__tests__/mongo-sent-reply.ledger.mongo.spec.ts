import type { Model } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { inTenant, OTHER_TENANT_ID, scoped } from '../../../../../test/support/tenant.js';
import { MongoSentReplyLedger, SentReplySchema } from '../mongo-sent-reply.ledger.js';
import type { SentReplyDoc } from '../mongo-sent-reply.ledger.js';

const DELIVERY = '00000000-0000-7000-8000-0000000000d1';

describe('MongoSentReplyLedger (ADR-0048 §9: what a send left, by delivery)', () => {
  let db: TestDatabase;
  let model: Model<SentReplyDoc>;
  beforeAll(async () => {
    db = await openTestDatabase();
    model = db.connection.model<SentReplyDoc>('SentReply', SentReplySchema);
    await model.init();
  });
  afterAll(async () => {
    await db.close();
  });

  it('records a send once per delivery and finds it, in its organization only', async () => {
    const ledger = new MongoSentReplyLedger(scoped(model));
    expect((await ledger.find(DELIVERY)).isNone()).toBe(true);
    await ledger.record(DELIVERY, { providerMessageId: 'snt1', threadId: 't1', messageIdHeader: 'IBU-1.a@acme.example.com' });
    await ledger.record(DELIVERY, { providerMessageId: 'snt1', threadId: 't1', messageIdHeader: 'IBU-1.a@acme.example.com' });
    expect((await ledger.find(DELIVERY.toUpperCase())).unwrap()).toEqual({ providerMessageId: 'snt1', threadId: 't1', messageIdHeader: 'IBU-1.a@acme.example.com' });
    expect(await model.countDocuments()).toBe(1);
    await inTenant(OTHER_TENANT_ID, async () => expect((await ledger.find(DELIVERY)).isNone()).toBe(true));
  });
});
