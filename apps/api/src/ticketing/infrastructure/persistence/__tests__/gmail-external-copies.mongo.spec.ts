import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { inTenant, OTHER_TENANT_ID, scoped, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { toBinary } from '../../../../shared/infrastructure/persistence/uuid-binary.js';
import { EmailConversationSchema } from '../email-conversation.schema.js';
import type { EmailConversationDoc } from '../email-conversation.schema.js';
import { GmailExternalCopies } from '../gmail-external-copies.js';

const [ONE, TWO, THREE] = [1, 2, 3].map((n) => `00000000-0000-7000-8000-0000000000c${n}`) as [string, string, string];

/** ADR-0191 §7: the mail of a ticket that is still in a support mailbox. */
describe('GmailExternalCopies', () => {
  let db: TestDatabase;
  let copies: GmailExternalCopies;

  beforeAll(async () => {
    db = await openTestDatabase();
    const model = db.connection.model<EmailConversationDoc>('EmailConversation', EmailConversationSchema);
    await model.init();
    copies = new GmailExternalCopies(scoped(model), { addressOf: (id) => Promise.resolve(id === THREE ? 'soporte@acme.example.com' : null) });
    const tenantId = toBinary(TEST_TENANT_ID);
    await model.collection.insertMany([
      { _id: toBinary(ONE), tenantId, threads: [{ mailboxId: toBinary(THREE), threadId: 't1' }, { mailboxId: toBinary(TWO), threadId: 't2' }, { mailboxId: toBinary(THREE), threadId: 't4' }], pii: { participants: [] } },
      { _id: toBinary(TWO), tenantId, threads: [], pii: { participants: [] } }, // of a ticket that was split: the mail is of the other one
      { _id: toBinary(THREE), tenantId, threads: [{ mailboxId: toBinary(THREE), threadId: 't3' }], pii: { participants: [] } },
    ] as never);
  });
  afterAll(async () => {
    await db.close();
  });

  it('says each mailbox that has mail of those tickets, once, and none for one that is not there any more', async () => {
    expect(await copies.copiesOf([ONE, TWO])).toEqual([
      { ticketId: ONE, place: 'soporte@acme.example.com', url: null, trace: null },
      { ticketId: ONE, place: null, url: null, trace: null },
    ]);
    expect(await copies.copiesOf([])).toEqual([]);
    expect(await inTenant(OTHER_TENANT_ID, () => copies.copiesOf([ONE, TWO]))).toEqual([]);
  });
});
