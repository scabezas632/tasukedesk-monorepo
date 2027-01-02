import type { Model } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { inTenant, OTHER_TENANT_ID, scoped, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { toBinary } from '../../../../shared/infrastructure/persistence/uuid-binary.js';
import { MongoSentReplyLedger, SENT_REPLY_SEND_UNIQUE_INDEX, SentReplySchema } from '../mongo-sent-reply.ledger.js';
import type { SentReplyDoc } from '../mongo-sent-reply.ledger.js';

const DELIVERY = '00000000-0000-7000-8000-0000000000d1';
const MAILBOX = '00000000-0000-7000-8000-0000000000e9';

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
    await ledger.record(DELIVERY, 1, { providerMessageId: 'snt1', threadId: 't1', messageIdHeader: 'IBU-1.a@acme.example.com' }, MAILBOX);
    await ledger.record(DELIVERY, 1, { providerMessageId: 'snt1', threadId: 't1', messageIdHeader: 'IBU-1.a@acme.example.com' }, MAILBOX);
    expect((await ledger.find(DELIVERY.toUpperCase(), 1)).unwrap()).toEqual({ providerMessageId: 'snt1', threadId: 't1', messageIdHeader: 'IBU-1.a@acme.example.com' });
    expect(await model.countDocuments()).toBe(1);
    await inTenant(OTHER_TENANT_ID, async () => expect((await ledger.find(DELIVERY, 1)).isNone()).toBe(true));
  });

  // ADR-0061 §3: one row per send, so the uncertain retry of a resend never finds the earlier send; §2 looks a bounced send up by the Message-ID Gmail kept.
  it('keeps each send of a reply apart, and indexes the Message-ID the provider kept', async () => {
    const ledger = new MongoSentReplyLedger(scoped(model));
    const resent = '00000000-0000-7000-8000-0000000000d2';
    await ledger.record(resent, 1, { providerMessageId: 'snt1', threadId: 't1', messageIdHeader: 'IBU-2.a@acme.example.com' }, MAILBOX);
    expect((await ledger.find(resent, 2)).isNone()).toBe(true);
    await ledger.record(resent, 2, { providerMessageId: 'snt2', threadId: 't1', messageIdHeader: 'IBU-2.a-2@acme.example.com' }, MAILBOX);
    expect((await ledger.find(resent, 1)).unwrap().providerMessageId).toBe('snt1');
    expect((await ledger.find(resent, 2)).unwrap().providerMessageId).toBe('snt2');
    const indexes = await model.collection.indexes();
    expect(indexes.map((index) => index.key)).toEqual(expect.arrayContaining([{ tenantId: 1, deliveryId: 1, sendNumber: 1 }, { tenantId: 1, messageIdHeader: 1 }]));
    expect(indexes.find((index) => 'sendNumber' in index.key)?.unique).toBe(true);
  });

  it('finds the send whose Message-ID the provider kept, in its organization only (ADR-0061 §2)', async () => {
    const ledger = new MongoSentReplyLedger(scoped(model));
    const replaced = '00000000-0000-7000-8000-0000000000d3';
    await ledger.record(replaced, 2, { providerMessageId: 'snt9', threadId: 't9', messageIdHeader: 'CAF9@mail.gmail.com' }, MAILBOX);
    expect((await ledger.sendOf('CAF9@mail.gmail.com')).unwrap()).toEqual({ deliveryId: replaced, sendNumber: 2 });
    expect((await ledger.sendOf('unknown@mail.gmail.com')).isNone()).toBe(true);
    await inTenant(OTHER_TENANT_ID, async () => expect((await ledger.sendOf('CAF9@mail.gmail.com')).isNone()).toBe(true));
  });

  // Rows written before ADR-0061 §3 numbered the sends are keyed by `_id = deliveryId`, with neither `deliveryId` nor `sendNumber` (replies and notices alike).
  it('builds its indexes over rows written before the sends were numbered, and still finds them as the first send', async () => {
    const legacySchema = SentReplySchema.clone();
    legacySchema.set('collection', 'email_sent_replies_legacy');
    legacySchema.set('autoIndex', false);
    const legacy = db.connection.model<SentReplyDoc>('LegacySentReply', legacySchema);
    const [first, second] = ['00000000-0000-7000-8000-0000000000e1', '00000000-0000-7000-8000-0000000000e2'];
    await legacy.collection.insertMany([
      { _id: toBinary(first), tenantId: toBinary(TEST_TENANT_ID), providerMessageId: 'old1', threadId: 'to1', messageIdHeader: 'CAFOLD1@mail.gmail.com' },
      { _id: toBinary(second), tenantId: toBinary(TEST_TENANT_ID), providerMessageId: 'old2', threadId: 'to2', messageIdHeader: null },
    ] as never[]);

    await legacy.createIndexes();

    const ledger = new MongoSentReplyLedger(scoped(legacy));
    expect((await ledger.find(first, 1)).unwrap()).toEqual({ providerMessageId: 'old1', threadId: 'to1', messageIdHeader: 'CAFOLD1@mail.gmail.com' });
    expect((await ledger.find(first, 2)).isNone()).toBe(true);
    expect((await ledger.sendOf('CAFOLD1@mail.gmail.com')).unwrap()).toEqual({ deliveryId: first, sendNumber: 1 });
    await ledger.record(second, 2, { providerMessageId: 'new2', threadId: 'to2', messageIdHeader: 'IBU-9.b-2@acme.example.com' }, MAILBOX);
    await ledger.record(second, 2, { providerMessageId: 'new2', threadId: 'to2', messageIdHeader: 'IBU-9.b-2@acme.example.com' }, MAILBOX);
    expect((await ledger.find(second, 2)).unwrap().providerMessageId).toBe('new2');
    expect((await ledger.find(second, 1)).unwrap().providerMessageId).toBe('old2');
    expect(await legacy.countDocuments()).toBe(3);
    await inTenant(OTHER_TENANT_ID, async () => expect((await ledger.find(first, 1)).isNone()).toBe(true));
  });

  // ADR-0191 §7: what is needed to move the mails of an erased ticket to the trash, and nothing of them is left afterwards.
  it('says what was sent for some deliveries, with its mailbox when it was written down, and forgets it', async () => {
    const ledger = new MongoSentReplyLedger(scoped(model));
    const [numbered, legacy, kept] = ['00000000-0000-7000-8000-0000000000f1', '00000000-0000-7000-8000-0000000000f2', '00000000-0000-7000-8000-0000000000f3'];
    await ledger.record(numbered, 1, { providerMessageId: 'snt1', threadId: 't1', messageIdHeader: 'a@acme.example.com' }, MAILBOX);
    await ledger.record(kept, 1, { providerMessageId: 'snt3', threadId: 't3', messageIdHeader: 'c@acme.example.com' }, MAILBOX);
    await model.collection.insertOne({ _id: toBinary(legacy), tenantId: toBinary(TEST_TENANT_ID), providerMessageId: 'old', threadId: 'to', messageIdHeader: null } as never);

    expect(await ledger.sentFor([numbered, legacy])).toEqual([
      { deliveryId: numbered, mailboxId: MAILBOX, providerMessageId: 'snt1', threadId: 't1', messageIdHeader: 'a@acme.example.com' },
      { deliveryId: legacy, mailboxId: null, providerMessageId: 'old', threadId: 'to', messageIdHeader: null },
    ]);
    expect(await ledger.deliveriesOf(['a@acme.example.com', 'c@acme.example.com', 'none@acme.example.com'])).toEqual([numbered, kept]);
    await inTenant(OTHER_TENANT_ID, async () => {
      expect(await ledger.sentFor([numbered, legacy])).toEqual([]);
      await ledger.forget([numbered, legacy]);
    });
    await ledger.forget([numbered, legacy]);
    expect(await ledger.sentFor([numbered, legacy, kept])).toEqual([expect.objectContaining({ deliveryId: kept })]);
  });

  // Review R3: a database that built the unique index before it was partial, under its default name, must never block the partial one (IndexOptionsConflict).
  it('builds its partial unique index under its own name beside a non-partial one of the default name', async () => {
    const earlySchema = SentReplySchema.clone();
    earlySchema.set('collection', 'email_sent_replies_early');
    earlySchema.set('autoIndex', false);
    const early = db.connection.model<SentReplyDoc>('EarlySentReply', earlySchema);
    await early.createCollection();
    await early.collection.createIndex({ tenantId: 1, deliveryId: 1, sendNumber: 1 }, { unique: true, name: 'tenantId_1_deliveryId_1_sendNumber_1' });

    await early.createIndexes();

    const index = (await early.collection.indexes()).find((candidate) => candidate.name === SENT_REPLY_SEND_UNIQUE_INDEX);
    expect(index).toMatchObject({ key: { tenantId: 1, deliveryId: 1, sendNumber: 1 }, unique: true, partialFilterExpression: { deliveryId: { $exists: true } } });
    await early.syncIndexes();
    expect((await early.collection.indexes()).map((candidate) => candidate.name)).not.toContain('tenantId_1_deliveryId_1_sendNumber_1');
  });
});
