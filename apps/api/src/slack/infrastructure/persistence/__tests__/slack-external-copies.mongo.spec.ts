import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { inTenant, OTHER_TENANT_ID, scoped, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { toBinary } from '../../../../shared/infrastructure/persistence/uuid-binary.js';
import { SlackChannelBindingSchema } from '../mongo-slack-channel-bindings.js';
import type { SlackChannelBindingDoc } from '../mongo-slack-channel-bindings.js';
import { MongoSlackThreads, SlackThreadSchema } from '../mongo-slack-threads.js';
import type { SlackThreadDoc } from '../mongo-slack-threads.js';
import { MongoSlackDirectMessages, SlackDirectMessageSchema } from '../mongo-slack-direct-messages.js';
import type { SlackDirectMessageDoc } from '../mongo-slack-direct-messages.js';
import { SlackExternalCopies } from '../slack-external-copies.js';

const [ONE, TWO, THREE, FOUR] = [1, 2, 3, 4].map((n) => `00000000-0000-7000-8000-0000000000c${n}`) as [string, string, string, string];

/** ADR-0191 §7: where a ticket was copied in Slack. */
describe('SlackExternalCopies', () => {
  let db: TestDatabase;
  let copies: SlackExternalCopies;
  let directMessages: MongoSlackDirectMessages;
  let threads: MongoSlackThreads;

  beforeAll(async () => {
    db = await openTestDatabase();
    const model = db.connection.model<SlackThreadDoc>('SlackThread', SlackThreadSchema);
    await model.init();
    const bindings = db.connection.model<SlackChannelBindingDoc>('SlackChannelBinding', SlackChannelBindingSchema);
    await bindings.init();
    const messages = db.connection.model<SlackDirectMessageDoc>('SlackDirectMessage', SlackDirectMessageSchema);
    await messages.init();
    directMessages = new MongoSlackDirectMessages(scoped(messages));
    threads = new MongoSlackThreads(scoped(model));
    copies = new SlackExternalCopies(scoped(model), scoped(bindings), directMessages, { execute: () => Promise.resolve({ kind: 'REMOVED', peopleWrote: false }) });
    await inTenant(TEST_TENANT_ID, async () => {
      await directMessages.record({ ticketId: TWO, channelId: 'D1', ts: '2.1' }, new Date());
      await directMessages.record({ ticketId: TWO, channelId: 'D2', ts: '2.2' }, new Date());
      await directMessages.record({ ticketId: TWO, channelId: 'D2', ts: '2.2' }, new Date()); // redelivered
    });
    const tenantId = toBinary(TEST_TENANT_ID);
    await bindings.collection.insertOne({ tenantId, key: 'team:1', channelId: 'C1', channelName: 'soporte', external: false, updatedAt: new Date() });
    await model.collection.insertMany([
      { tenantId, ticketId: toBinary(ONE), channelId: 'C1', ts: '1.1' },
      { tenantId, ticketId: toBinary(ONE), channelId: 'C2', ts: '1.2' },
      { tenantId, ticketId: toBinary(TWO), channelId: 'C1', ts: null }, // it was never opened
      { tenantId, ticketId: toBinary(THREE), channelId: 'C1', ts: '1.3' },
      { tenantId, ticketId: toBinary(THREE), channelId: 'C2', ts: '1.4', closedAt: new Date(), removedAt: new Date() },
      { tenantId, ticketId: toBinary(FOUR), channelId: 'C1', ts: '1.5' },
      { tenantId, ticketId: toBinary(FOUR), channelId: 'C2', ts: '1.6' },
    ] as never);
  });
  afterAll(async () => {
    await db.close();
  });

  const thread = (ticketId: string, channelId: string, ts: string) => ({ kind: 'THREAD', ticketId, channelId, ts });

  it('says the channel of each thread of those tickets, by its id when it is not linked any more, with what it takes to remove it', async () => {
    expect(await copies.copiesOf([ONE])).toEqual([
      { ticketId: ONE, place: '#soporte', url: 'https://slack.com/app_redirect?channel=C1', trace: thread(ONE, 'C1', '1.1') },
      { ticketId: ONE, place: 'C2', url: 'https://slack.com/app_redirect?channel=C2', trace: thread(ONE, 'C2', '1.2') },
    ]);
    expect(await copies.copiesOf([])).toEqual([]);
    expect(await inTenant(OTHER_TENANT_ID, () => copies.copiesOf([ONE, TWO]))).toEqual([]);
  });

  it('answers one copy for all the direct messages of a ticket, with no place', async () => {
    expect(await copies.copiesOf([TWO])).toEqual([{ ticketId: TWO, place: null, url: null, trace: { kind: 'DIRECT_MESSAGES', ticketId: TWO } }]);
  });

  it('does not find a removed thread, nor the direct messages that were forgotten', async () => {
    expect((await copies.copiesOf([THREE])).map(({ trace }) => trace)).toEqual([thread(THREE, 'C1', '1.3')]);
    await inTenant(TEST_TENANT_ID, async () => {
      for (const ts of ['4.1', '4.2']) await directMessages.record({ ticketId: FOUR, channelId: 'D1', ts }, new Date());
      await threads.removed(FOUR, 'C1', new Date());
      await directMessages.forget({ ticketId: FOUR, channelId: 'D1', ts: '4.1' });
    });
    expect((await copies.copiesOf([FOUR])).map(({ trace }) => trace)).toEqual([thread(FOUR, 'C2', '1.6'), { kind: 'DIRECT_MESSAGES', ticketId: FOUR }]);
    await inTenant(TEST_TENANT_ID, () => directMessages.forget({ ticketId: FOUR, channelId: 'D1', ts: '4.2' }));
    expect(await copies.copiesOf([FOUR])).toHaveLength(1);
  });

  it('of some messages, names them in the threads of the ticket, and answers nothing for none nor for direct messages', async () => {
    expect(await copies.copiesOfTexts([{ ticketId: ONE, messageIds: ['m1'] }, { ticketId: TWO, messageIds: ['m2'] }, { ticketId: THREE, messageIds: [] }])).toEqual([
      { ticketId: ONE, place: '#soporte', url: 'https://slack.com/app_redirect?channel=C1', trace: { ...thread(ONE, 'C1', '1.1'), kind: 'TEXTS', messageIds: ['m1'] } },
      { ticketId: ONE, place: 'C2', url: 'https://slack.com/app_redirect?channel=C2', trace: { ...thread(ONE, 'C2', '1.2'), kind: 'TEXTS', messageIds: ['m1'] } },
    ]);
  });
});
