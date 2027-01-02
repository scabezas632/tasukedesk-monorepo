import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { inTenant, OTHER_TENANT_ID, scoped, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { toBinary } from '../../../../shared/infrastructure/persistence/uuid-binary.js';
import { SlackChannelBindingSchema } from '../mongo-slack-channel-bindings.js';
import type { SlackChannelBindingDoc } from '../mongo-slack-channel-bindings.js';
import { SlackThreadSchema } from '../mongo-slack-threads.js';
import type { SlackThreadDoc } from '../mongo-slack-threads.js';
import { SlackExternalCopies } from '../slack-external-copies.js';

const [ONE, TWO, THREE] = [1, 2, 3].map((n) => `00000000-0000-7000-8000-0000000000c${n}`) as [string, string, string];

/** ADR-0191 §7: where a ticket was copied in Slack. */
describe('SlackExternalCopies', () => {
  let db: TestDatabase;
  let copies: SlackExternalCopies;

  beforeAll(async () => {
    db = await openTestDatabase();
    const model = db.connection.model<SlackThreadDoc>('SlackThread', SlackThreadSchema);
    await model.init();
    const bindings = db.connection.model<SlackChannelBindingDoc>('SlackChannelBinding', SlackChannelBindingSchema);
    await bindings.init();
    copies = new SlackExternalCopies(scoped(model), scoped(bindings));
    const tenantId = toBinary(TEST_TENANT_ID);
    await bindings.collection.insertOne({ tenantId, key: 'team:1', channelId: 'C1', channelName: 'soporte', external: false, updatedAt: new Date() });
    await model.collection.insertMany([
      { tenantId, ticketId: toBinary(ONE), channelId: 'C1', ts: '1.1' },
      { tenantId, ticketId: toBinary(ONE), channelId: 'C2', ts: '1.2' },
      { tenantId, ticketId: toBinary(TWO), channelId: 'C1', ts: null }, // it was never opened
      { tenantId, ticketId: toBinary(THREE), channelId: 'C1', ts: '1.3' },
    ] as never);
  });
  afterAll(async () => {
    await db.close();
  });

  it('says the channel of each thread of those tickets, by its id when it is not linked any more, and none for a thread that was never opened', async () => {
    expect(await copies.copiesOf([ONE, TWO])).toEqual([
      { ticketId: ONE, place: '#soporte', url: 'https://slack.com/app_redirect?channel=C1', trace: null },
      { ticketId: ONE, place: 'C2', url: 'https://slack.com/app_redirect?channel=C2', trace: null },
    ]);
    expect(await copies.copiesOf([])).toEqual([]);
    expect(await inTenant(OTHER_TENANT_ID, () => copies.copiesOf([ONE, TWO]))).toEqual([]);
  });
});
