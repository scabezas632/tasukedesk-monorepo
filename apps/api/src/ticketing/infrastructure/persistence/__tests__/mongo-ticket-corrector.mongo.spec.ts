import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { OTHER_TENANT_ID, scoped, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { toBinary } from '../../../../shared/infrastructure/persistence/uuid-binary.js';
import { EmailConversationSchema } from '../email-conversation.schema.js';
import type { EmailConversationDoc } from '../email-conversation.schema.js';
import { MongoTicketCorrector } from '../mongo-ticket-corrector.js';
import { TicketSchema } from '../ticket.schema.js';
import type { TicketDoc } from '../ticket.schema.js';

const idOf = (n: number): string => `00000000-0000-7000-8000-a${String(n).padStart(11, '0')}`;
const [ANA, EVA] = ['019a0000-0000-7000-8000-0000000000c1', '019a0000-0000-7000-8000-0000000000c3'];
const [WRONG, OLDER, RIGHT] = ['ana@exmaple.test', 'ana@older.test', 'ana@example.test'];
const SOME_DAY = new Date('2027-01-09T12:00:00.000Z');

/** ADR-0191 §5: the copy of the name and the address that each ticket keeps. */
describe('MongoTicketCorrector', () => {
  let db: TestDatabase;
  let corrector: MongoTicketCorrector;

  beforeAll(async () => {
    db = await openTestDatabase();
    const tickets = db.connection.model<TicketDoc>('Ticket', TicketSchema);
    const conversations = db.connection.model<EmailConversationDoc>('EmailConversation', EmailConversationSchema);
    await Promise.all([tickets.init(), conversations.init()]);
    corrector = new MongoTicketCorrector(scoped(tickets), scoped(conversations));
  });
  beforeEach(async () => {
    for (const name of ['tickets', 'email_conversations']) await db.connection.collection(name).deleteMany({});
  });
  afterAll(async () => {
    await db.close();
  });

  const ticket = async (n: number, over: Record<string, unknown> = {}, tenant = TEST_TENANT_ID): Promise<string> => {
    const row: Record<string, unknown> = { tenantId: toBinary(tenant), _id: toBinary(idOf(n)), number: `IBU-${n}`, contactId: toBinary(ANA), contact: { companyId: null, pii: { displayName: 'Ana Roja', email: WRONG } }, state: 'PRODUCT', statusCategory: 'OPEN', erasedAt: null, version: 3 };
    await db.connection.collection('tickets').insertOne({ ...row, ...over });
    return idOf(n);
  };
  const thread = async (ticketId: string, participants: readonly string[], awaitingFirstReply?: readonly string[], tenant = TEST_TENANT_ID) => {
    const pii = { participants, ...(awaitingFirstReply === undefined ? {} : { awaitingFirstReply }) };
    await db.connection.collection('email_conversations').insertOne({ _id: toBinary(ticketId) as never, tenantId: toBinary(tenant), version: 1, senderAuthenticated: true, threads: [], pii });
  };
  const copies = async (...ids: readonly string[]): Promise<unknown[]> =>
    Promise.all(ids.map(async (id) => {
      const doc = await db.connection.collection<Pick<TicketDoc, '_id' | 'contact' | 'version'>>('tickets').findOne({ _id: toBinary(id) });
      return [doc?.contact.pii.displayName, doc?.contact.pii.email, doc?.version];
    }));
  const threads = async (...ids: readonly string[]): Promise<unknown[]> =>
    Promise.all(ids.map(async (id) => {
      const doc = await db.connection.collection<EmailConversationDoc>('email_conversations').findOne({ _id: toBinary(id) });
      return [doc?.pii.participants, doc?.pii.awaitingFirstReply, doc?.version];
    }));

  it('corrects every copy of the contact, in closed and frozen tickets too, and raises the version so that whoever had read one before loses', async () => {
    const ids = [await ticket(1), await ticket(2, { statusCategory: 'CLOSED' }), await ticket(3, { frozenAt: SOME_DAY }), await ticket(4, { contact: { companyId: null, pii: { displayName: 'A. Rojas', email: OLDER } } })];
    expect(await corrector.correct(ANA, { displayName: 'Ana Rojas', email: { from: WRONG, to: RIGHT } })).toEqual({ tickets: 4, changed: ['NAME', 'EMAIL'] });
    expect(await copies(...ids)).toEqual(ids.map(() => ['Ana Rojas', RIGHT, 4]));
    expect(await corrector.correct(ANA, { displayName: 'Ana Rojas', email: { from: RIGHT, to: RIGHT } })).toEqual({ tickets: 0, changed: [] }); // again: nothing
    expect(await copies(...ids)).toEqual(ids.map(() => ['Ana Rojas', RIGHT, 4]));
  });

  it('changes only what is given, and never an erased ticket, of somebody else or of another organization', async () => {
    const erased = { erasedAt: SOME_DAY, contact: { companyId: null, pii: { displayName: '', email: '' } } };
    const ids = [await ticket(1), await ticket(2, erased), await ticket(3, { contactId: toBinary(EVA) }), await ticket(4, {}, OTHER_TENANT_ID)];
    expect(await corrector.correct(ANA, { displayName: 'Ana Rojas' })).toEqual({ tickets: 1, changed: ['NAME'] });
    expect(await copies(...ids)).toEqual([['Ana Rojas', WRONG, 4], ['', '', 3], ['Ana Roja', WRONG, 3], ['Ana Roja', WRONG, 3]]);
  });

  it('says only what was different in some ticket, although more is given', async () => {
    await ticket(1, { contact: { companyId: null, pii: { displayName: 'Ana Rojas', email: OLDER } } });
    await ticket(2, { contactId: toBinary(EVA) });
    expect(await corrector.correct(ANA, { displayName: 'Ana Rojas', email: { from: RIGHT, to: RIGHT } })).toEqual({ tickets: 1, changed: ['EMAIL'] });
  });

  it('takes the old addresses out of the threads of their tickets, where they are who is answered and not in copy', async () => {
    const ids = [await ticket(1), await ticket(2, { contact: { companyId: null, pii: { displayName: 'Ana', email: OLDER } } }), await ticket(3)];
    await thread(ids[0]!, [WRONG, 'luis@example.test'], [WRONG]);
    await thread(ids[1]!, [OLDER, 'luis@example.test']);
    await thread(ids[2]!, ['luis@example.test']);
    await corrector.correct(ANA, { email: { from: WRONG, to: RIGHT } });
    expect(await threads(...ids)).toEqual([[['luis@example.test'], [], 2], [['luis@example.test'], undefined, 2], [['luis@example.test'], undefined, 1]]);
  });

  it('leaves an older address in copy of somebody else: it may be of another person by now', async () => {
    await ticket(1, { contact: { companyId: null, pii: { displayName: 'Ana', email: OLDER } } });
    const other = await ticket(2, { contactId: toBinary(EVA) });
    await thread(other, [OLDER, WRONG]);
    await corrector.correct(ANA, { email: { from: WRONG, to: RIGHT } });
    expect(await threads(other)).toEqual([[[OLDER, RIGHT], undefined, 2]]);
  });

  it('puts the right one where they are in copy of somebody else, once', async () => {
    const ids = [await ticket(1, { contactId: toBinary(EVA) }), await ticket(2, { contactId: toBinary(EVA) }), await ticket(3, { contactId: toBinary(EVA) }, OTHER_TENANT_ID)];
    await thread(ids[0]!, ['luis@example.test', WRONG], [WRONG]);
    await thread(ids[1]!, [WRONG, RIGHT]);
    await thread(ids[2]!, [WRONG], undefined, OTHER_TENANT_ID);
    await corrector.correct(ANA, { email: { from: WRONG, to: RIGHT } });
    expect(await threads(...ids)).toEqual([[['luis@example.test', RIGHT], [RIGHT], 2], [[RIGHT], undefined, 2], [[WRONG], undefined, 1]]);
  });
});
