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

  it('records a send once per delivery and send, and finds it, in its organization only', async () => {
    const ledger = new MongoSentReplyLedger(scoped(model));
    expect((await ledger.find(DELIVERY, 1)).isNone()).toBe(true);
    await ledger.record(DELIVERY, 1, { providerMessageId: 'snt1', threadId: 't1', messageIdHeader: 'IBU-1.a@acme.example.com' });
    await ledger.record(DELIVERY, 1, { providerMessageId: 'snt1', threadId: 't1', messageIdHeader: 'IBU-1.a@acme.example.com' });
    expect((await ledger.find(DELIVERY.toUpperCase(), 1)).unwrap()).toEqual({ providerMessageId: 'snt1', threadId: 't1', messageIdHeader: 'IBU-1.a@acme.example.com' });
    expect(await model.countDocuments()).toBe(1);
    await inTenant(OTHER_TENANT_ID, async () => expect((await ledger.find(DELIVERY, 1)).isNone()).toBe(true));
  });

  // ADR-0061 §3: one row per send, so the uncertain retry of a resend never finds the earlier send; §2 looks a bounced send up by the Message-ID Gmail kept.
  it('keeps each send of a reply apart, and indexes the Message-ID the provider kept', async () => {
    const ledger = new MongoSentReplyLedger(scoped(model));
    const resent = '00000000-0000-7000-8000-0000000000d2';
    await ledger.record(resent, 1, { providerMessageId: 'snt1', threadId: 't1', messageIdHeader: 'IBU-2.a@acme.example.com' });
    expect((await ledger.find(resent, 2)).isNone()).toBe(true);
    await ledger.record(resent, 2, { providerMessageId: 'snt2', threadId: 't1', messageIdHeader: 'IBU-2.a-2@acme.example.com' });
    expect((await ledger.find(resent, 1)).unwrap().providerMessageId).toBe('snt1');
    expect((await ledger.find(resent, 2)).unwrap().providerMessageId).toBe('snt2');
    const indexes = await model.collection.indexes();
    expect(indexes.map((index) => index.key)).toEqual(expect.arrayContaining([{ tenantId: 1, deliveryId: 1, sendNumber: 1 }, { tenantId: 1, messageIdHeader: 1 }]));
    expect(indexes.find((index) => 'sendNumber' in index.key)?.unique).toBe(true);
  });

  it('finds the send whose Message-ID the provider kept, in its organization only (ADR-0061 §2)', async () => {
    const ledger = new MongoSentReplyLedger(scoped(model));
    const replaced = '00000000-0000-7000-8000-0000000000d3';
    await ledger.record(replaced, 2, { providerMessageId: 'snt9', threadId: 't9', messageIdHeader: 'CAF9@mail.gmail.com' });
    expect((await ledger.sendOf('CAF9@mail.gmail.com')).unwrap()).toEqual({ deliveryId: replaced, sendNumber: 2 });
    expect((await ledger.sendOf('unknown@mail.gmail.com')).isNone()).toBe(true);
    await inTenant(OTHER_TENANT_ID, async () => expect((await ledger.sendOf('CAF9@mail.gmail.com')).isNone()).toBe(true));
  });
});
