import type { Model } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { documentsRead, openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { inTenant, OTHER_TENANT_ID, scoped, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { toBinary } from '../../../../shared/infrastructure/persistence/uuid-binary.js';
import { EmailConversationSchema } from '../email-conversation.schema.js';
import type { EmailConversationDoc } from '../email-conversation.schema.js';
import { MessageSchema } from '../message.schema.js';
import type { MessageDoc } from '../message.schema.js';
import { MongoTicketMails } from '../mongo-ticket-mails.js';
import { SystemNoticeSchema } from '../mongo-system-notice.log.js';
import type { SystemNoticeDoc } from '../mongo-system-notice.log.js';
import { TicketSchema } from '../ticket.schema.js';
import type { TicketDoc } from '../ticket.schema.js';

const id = (n: string): string => `00000000-0000-7000-8000-0000000000${n}`;
const [ONE, TWO, PRODUCT, MAILBOX, OTHER_MAILBOX] = [id('c1'), id('c2'), id('a1'), id('e1'), id('e2')];
const [RECEIVED, REPLY, IMPORTED, COPIED, SOURCE, NOTE, NOTICE, FOREIGN] = [id('d1'), id('d2'), id('d3'), id('d4'), id('d5'), id('d6'), id('f1'), id('d7')];

/** ADR-0191 §7: what ticketing tells the e-mail context of the mail of a ticket. */
describe('MongoTicketMails', () => {
  let db: TestDatabase;
  let mails: MongoTicketMails;
  let conversations: Model<EmailConversationDoc>;

  beforeAll(async () => {
    db = await openTestDatabase();
    const tickets = db.connection.model<TicketDoc>('Ticket', TicketSchema);
    const messages = db.connection.model<MessageDoc>('Message', MessageSchema);
    const notices = db.connection.model<SystemNoticeDoc>('SystemNotice', SystemNoticeSchema);
    conversations = db.connection.model<EmailConversationDoc>('EmailConversation', EmailConversationSchema);
    await Promise.all([tickets.init(), messages.init(), notices.init(), conversations.init()]);
    mails = new MongoTicketMails({ tickets: scoped(tickets), messages: scoped(messages), conversations: scoped(conversations), notices: scoped(notices) });
    const tenantId = toBinary(TEST_TENANT_ID);
    const message = (_id: string, ticketId: string, minute: number, extra: Record<string, unknown>) => ({ _id: toBinary(_id), tenantId, ticketId: toBinary(ticketId), createdAt: new Date(Date.UTC(2027, 0, 1, 10, minute)), reply: null, pii: { body: 'x' }, ...extra });
    await tickets.collection.insertMany([{ _id: toBinary(ONE), tenantId, productId: toBinary(PRODUCT), number: 'IBU-1' }, { _id: toBinary(TWO), tenantId, productId: null, number: 'TRI-2' }] as never);
    await messages.collection.insertMany([
      message(RECEIVED, ONE, 1, { email: { messageId: 'in@example.org' } }),
      message(REPLY, ONE, 2, { email: { messageId: 'out@example.org' }, reply: { status: 'SENT' } }),
      message(IMPORTED, ONE, 3, { knownMessageIds: ['zendesk@example.org'] }),
      message(COPIED, ONE, 4, { copiedFrom: { ticketId: toBinary(TWO), messageId: toBinary(SOURCE) } }),
      message(NOTE, ONE, 5, {}),
      message(SOURCE, TWO, 1, { email: { messageId: 'source@example.org' } }),
      message(FOREIGN, TWO, 2, { email: { messageId: 'foreign@example.org' } }),
      message('00000000-0000-7000-8000-0000000000ff', TWO, 3, { knownMessageIds: ['old@example.org', 'older@example.org'] }),
    ] as never);
    await notices.collection.insertOne({ _id: toBinary(NOTICE), tenantId, ticketId: toBinary(ONE), kind: 'ACKNOWLEDGEMENT', windowKey: null } as never);
    await conversations.collection.insertMany([
      { _id: toBinary(ONE), tenantId, threads: [{ mailboxId: toBinary(MAILBOX), threadId: 't1' }], pii: { participants: [] } },
      { _id: toBinary(TWO), tenantId, threads: [{ mailboxId: toBinary(MAILBOX), threadId: 't2' }, { mailboxId: toBinary(OTHER_MAILBOX), threadId: 't1' }], pii: { participants: [] } },
    ] as never);
  });
  afterAll(async () => {
    await db.close();
  });

  it('says the threads, the messages from the newest and the notices of each ticket, in its organization only', async () => {
    const found = await mails.of([ONE, id('99')]);
    expect(found).toEqual([
      {
        ticketId: ONE,
        productId: PRODUCT,
        threads: [{ mailboxId: MAILBOX, threadId: 't1' }],
        messages: [
          { id: NOTE, mailId: null, reply: false, mailUnknown: false },
          { id: COPIED, mailId: null, reply: false, mailUnknown: true },
          { id: IMPORTED, mailId: null, reply: false, mailUnknown: true },
          { id: REPLY, mailId: 'out@example.org', reply: true, mailUnknown: false },
          { id: RECEIVED, mailId: 'in@example.org', reply: false, mailUnknown: false },
        ],
        noticeIds: [NOTICE],
      },
    ]);
    expect((await mails.of([TWO]))[0]?.productId).toBeNull();
    expect(await mails.of([])).toEqual([]);
    expect(await inTenant(OTHER_TENANT_ID, () => mails.of([ONE]))).toEqual([]);
  });

  it('reads only the messages that those mails name, received or imported, however many the organization has', async () => {
    const read = (...mailIds: string[]) => documentsRead(db, 'messages', () => mails.mailsOfOtherTickets(mailIds, ONE));
    expect(await read('foreign@example.org', 'old@example.org')).toBe(2);
    expect(await read('nobody@example.org')).toBe(0);
  });

  it('says which threads of a mailbox and which mails are of another ticket', async () => {
    expect(await mails.threadsOfOtherTickets(MAILBOX, ['t1', 't2', 't3'], ONE)).toEqual(['t2']);
    expect(await mails.threadsOfOtherTickets(OTHER_MAILBOX, ['t1'], ONE)).toEqual(['t1']);
    expect(await mails.threadsOfOtherTickets(MAILBOX, [], ONE)).toEqual([]);
    expect(await mails.mailsOfOtherTickets(['in@example.org', 'zendesk@example.org', 'foreign@example.org', 'old@example.org', 'nobody@example.org'], ONE)).toEqual(['foreign@example.org', 'old@example.org']);
    expect(await mails.mailsOfOtherTickets([], ONE)).toEqual([]);
    expect(await inTenant(OTHER_TENANT_ID, () => mails.mailsOfOtherTickets(['foreign@example.org'], ONE))).toEqual([]);
    const indexes = await conversations.collection.indexes();
    expect(indexes.map((index) => index.key)).toContainEqual({ tenantId: 1, 'threads.mailboxId': 1, 'threads.threadId': 1 });
  });
});
