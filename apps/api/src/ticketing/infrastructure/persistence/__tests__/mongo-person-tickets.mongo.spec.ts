import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { documentsRead, openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { inTenant, OTHER_TENANT_ID, scoped, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { toBinary } from '../../../../shared/infrastructure/persistence/uuid-binary.js';
import { ERASED_PERSON } from '../../../../shared/kernel/erased-person.js';
import { AttachmentSchema } from '../attachment.schema.js';
import type { AttachmentDoc } from '../attachment.schema.js';
import { EmailConversationSchema } from '../email-conversation.schema.js';
import type { EmailConversationDoc } from '../email-conversation.schema.js';
import { MessageSchema } from '../message.schema.js';
import type { MessageDoc } from '../message.schema.js';
import { MongoPersonTickets } from '../mongo-person-tickets.js';
import { TicketDependencySchema } from '../ticket-dependency.schema.js';
import type { TicketDependencyDoc } from '../ticket-dependency.schema.js';
import { TicketSchema } from '../ticket.schema.js';
import type { TicketDoc } from '../ticket.schema.js';

const idOf = (kind: string, n: number): string => `00000000-0000-7000-8000-${kind}${String(n).padStart(12 - kind.length, '0')}`;
const [ANA, EVA, TEAM] = [idOf('c', 1), idOf('c', 2), idOf('c', 3)];

/** ADR-0191 §4: the tickets of a person, the ones that repeat them, and the ones of somebody else where they took part. */
describe('MongoPersonTickets', () => {
  let db: TestDatabase;
  let tickets: MongoPersonTickets;
  let next = 100;

  beforeAll(async () => {
    db = await openTestDatabase();
    const models = {
      tickets: db.connection.model<TicketDoc>('Ticket', TicketSchema),
      messages: db.connection.model<MessageDoc>('Message', MessageSchema),
      attachments: db.connection.model<AttachmentDoc>('Attachment', AttachmentSchema),
      conversations: db.connection.model<EmailConversationDoc>('EmailConversation', EmailConversationSchema),
      dependencies: db.connection.model<TicketDependencyDoc>('TicketDependency', TicketDependencySchema),
    };
    await Promise.all(Object.values(models).map((model) => model.init()));
    tickets = new MongoPersonTickets({
      tickets: scoped(models.tickets),
      messages: scoped(models.messages),
      attachments: scoped(models.attachments),
      conversations: scoped(models.conversations),
      dependencies: scoped(models.dependencies),
    });
  });
  beforeEach(async () => {
    await Promise.all(['tickets', 'messages', 'attachments', 'email_conversations', 'ticket_dependencies'].map((name) => db.connection.collection(name).deleteMany({})));
  });
  afterAll(async () => {
    await db.close();
  });

  const insert = async (collection: string, doc: Record<string, unknown>, tenant = TEST_TENANT_ID): Promise<void> => {
    await db.connection.collection(collection).insertOne({ tenantId: toBinary(tenant), ...doc });
  };
  /** As the store keeps it, in the fields that are read. */
  const ticket = async (n: number, contactId: string, over: Record<string, unknown> = {}, tenant = TEST_TENANT_ID): Promise<string> => {
    const id = idOf('a', n);
    const row = { number: `IBU-${n}`, state: 'PRODUCT', statusCategory: 'CLOSED', contactId: toBinary(contactId), createdAt: new Date(Date.UTC(2027, 0, n)), origin: null, pii: { subject: `Subject ${n}`, excerpt: '' } };
    await insert('tickets', { _id: toBinary(id), ...row, ...over }, tenant);
    return id;
  };
  const from = (kind: string, ticketId: string) => ({ origin: { kind, ticketId: toBinary(ticketId), messageId: kind === 'SPLIT' ? toBinary(idOf('b', 1)) : null } });
  const message = (ticketId: string, author: { readonly type: string; readonly id?: string }, pii: Record<string, unknown> = {}, over: Record<string, unknown> = {}): Promise<void> => {
    next += 1;
    return insert('messages', { _id: toBinary(idOf('b', next)), ticketId: toBinary(ticketId), author: author.id === undefined ? { type: author.type } : { type: author.type, id: toBinary(author.id) }, visibility: 'PUBLIC', createdAt: new Date(Date.UTC(2027, 0, 1, 0, next)), pii: { body: 'Hi', ...pii }, ...over });
  };
  const numbers = (rows: readonly { readonly number: string }[]): string[] => rows.map((row) => row.number);

  it('says which tickets a contact opened, the newest first, and which are still open', async () => {
    await ticket(1, ANA, { pii: { subject: null, excerpt: '' } });
    await ticket(2, ANA, { statusCategory: 'WAITING_CUSTOMER' });
    await ticket(3, ANA, { state: 'PENDING_TRIAGE', statusCategory: null });
    await ticket(4, ANA, { state: 'DISCARDED', statusCategory: null });
    await ticket(5, ANA, { statusCategory: 'SOLVED' });
    await ticket(6, EVA);
    expect(await tickets.openedBy([ANA])).toEqual([
      { id: idOf('a', 5), number: 'IBU-5', subject: 'Subject 5', openedAt: new Date('2027-01-05T00:00:00.000Z'), open: false },
      expect.objectContaining({ number: 'IBU-4', open: false }),
      expect.objectContaining({ number: 'IBU-3', open: true }),
      expect.objectContaining({ number: 'IBU-2', open: true }),
      expect.objectContaining({ number: 'IBU-1', open: false, subject: null }),
    ]);
    expect(await tickets.countOf([ANA, EVA, TEAM])).toEqual(new Map([[ANA, 5], [EVA, 1]]));
    expect(await tickets.openedBy([])).toEqual([]);
  });

  it('follows every ticket that repeats one of theirs, and the ones that repeat those', async () => {
    const first = await ticket(1, ANA);
    const moved = await ticket(2, ANA, from('MOVE', first));
    await ticket(3, ANA, from('SPLIT', moved));
    await ticket(4, ANA, from('FOLLOW_UP', moved));
    const request = await ticket(5, TEAM); // an internal request born from the moved one
    await insert('ticket_dependencies', { _id: toBinary(idOf('d', 1)), originTicketId: toBinary(moved), dependentTicketId: toBinary(request) });
    await ticket(6, TEAM, from('FOLLOW_UP', request)); // whoever asked goes on with the same request
    await ticket(7, EVA, from('INACTIVE_PRODUCT_REPLY', first)); // what somebody else wrote to a product that is off: it repeats nothing
    const own = await ticket(8, EVA);
    await ticket(9, ANA, from('SPLIT', own)); // of hers, from one of Eva's: Eva's stays
    expect(numbers(await tickets.openedBy([ANA])).sort()).toEqual(['IBU-1', 'IBU-2', 'IBU-3', 'IBU-4', 'IBU-5', 'IBU-6', 'IBU-9']);
  });

  it('does not take for theirs the follow-up that another customer opened: it is said apart, with what was made from it', async () => {
    const first = await ticket(1, ANA);
    const ofEva = await ticket(2, EVA, from('FOLLOW_UP', first)); // Eva was in copy and wrote when it was closed
    await ticket(3, EVA, from('SPLIT', ofEva));
    const request = await ticket(4, TEAM);
    await insert('ticket_dependencies', { _id: toBinary(idOf('d', 1)), originTicketId: toBinary(ofEva), dependentTicketId: toBinary(request) });
    await ticket(5, ANA, from('FOLLOW_UP', ofEva)); // and then she wrote again: hers
    await ticket(6, EVA, { ...from('SPLIT', first), erasedAt: new Date('2027-01-20T00:00:00.000Z') });
    await ticket(7, EVA);

    const theirs = await tickets.openedBy([ANA]);
    expect(numbers(theirs)).toEqual(['IBU-5', 'IBU-1']);
    const others = await tickets.continuedByOthers(theirs.map(({ id }) => id));
    expect([...others].sort((a, b) => a.number.localeCompare(b.number))).toEqual([2, 3, 4].map((n) => ({ id: idOf('a', n), number: `IBU-${n}` })));
    expect(numbers(await tickets.openedBy([EVA])).sort()).toEqual(['IBU-2', 'IBU-3', 'IBU-4', 'IBU-7']); // and hers stay when it is Eva who is erased
    expect(await tickets.continuedByOthers([])).toEqual([]);
    expect(await inTenant(OTHER_TENANT_ID, () => tickets.continuedByOthers([first]))).toEqual([]);
  });

  it('leaves out the ones that were already erased, and never takes for theirs what nobody can tell whose it was', async () => {
    const kept = await ticket(1, ANA);
    const erased = await ticket(2, ERASED_PERSON.id, { ...from('SPLIT', kept), erasedAt: new Date('2027-01-20T00:00:00.000Z') });
    await ticket(3, ANA, from('FOLLOW_UP', erased)); // hers by who opened it
    const request = await ticket(4, TEAM); // of an erased copy, which may have been of somebody else
    await insert('ticket_dependencies', { _id: toBinary(idOf('d', 1)), originTicketId: toBinary(erased), dependentTicketId: toBinary(request) });
    const theirs = await tickets.openedBy([ANA]);
    expect(numbers(theirs)).toEqual(['IBU-3', 'IBU-1']);
    expect(await tickets.continuedByOthers(theirs.map(({ id }) => id))).toEqual([{ id: request, number: 'IBU-4' }]); // it is cleaned of her, and what names her there is listed
  });

  it('says which ones they opened themselves, the newest first: no internal request, nor a copy that is of another customer', async () => {
    const first = await ticket(1, ANA);
    await ticket(2, EVA, from('FOLLOW_UP', first));
    await ticket(3, ANA, { source: 'INTERNAL' });
    await ticket(4, ANA, { erasedAt: new Date() });
    await ticket(5, TEAM);
    await ticket(6, ANA, {}, OTHER_TENANT_ID);
    expect(numbers(await tickets.ownedBy([ANA, TEAM]))).toEqual(['IBU-5', 'IBU-1']);
    expect(await tickets.ownedBy([])).toEqual([]);
  });

  it('tells the tickets of somebody else where they wrote, as they know them: never one they were only in copy of, nor an internal request', async () => {
    const [theirs, wrote, copied, request, erased] = [await ticket(1, ANA), await ticket(2, EVA), await ticket(3, EVA), await ticket(4, EVA, { source: 'INTERNAL' }), await ticket(5, EVA, { erasedAt: new Date() })];
    for (const id of [theirs, wrote, wrote, request, erased]) await message(id, { type: 'CONTACT', id: ANA });
    await message(copied, { type: 'AGENT', id: TEAM }, { copyAdd: ['ana@example.test'] });
    expect(await tickets.wroteIn([ANA])).toEqual([{ id: wrote, number: 'IBU-2' }]);
    expect(await tickets.wroteIn([])).toEqual([]);
    expect(await inTenant(OTHER_TENANT_ID, () => tickets.wroteIn([ANA]))).toEqual([]);
  });

  it('tells the internal requests born from each ticket, and the ones born from those', async () => {
    const internal = { source: 'INTERNAL' };
    const [first, second, asked, nested, split, moved, erased] = [await ticket(1, ANA), await ticket(2, ANA), await ticket(3, TEAM, internal), await ticket(4, TEAM, internal), await ticket(5, TEAM, { ...internal, origin: { kind: 'SPLIT', ticketId: toBinary(idOf('a', 4)) } }), await ticket(6, ANA, { origin: { kind: 'MOVE', ticketId: toBinary(idOf('a', 1)) } }), await ticket(7, TEAM, { ...internal, erasedAt: new Date() })];
    for (const [n, [from, to]] of ([[first, asked], [asked, nested], [second, erased]] as const).entries()) await insert('ticket_dependencies', { _id: toBinary(idOf('d', n + 1)), originTicketId: toBinary(from), dependentTicketId: toBinary(to) });
    expect(await tickets.requestsFrom([first, second, moved])).toEqual(new Map([[first, [asked, nested, split]]])); // the moved one is another ticket of theirs
    expect(await tickets.requestsFrom([])).toEqual(new Map());
  });

  it('tells once an internal request that is tied to its ticket in two ways', async () => {
    const first = await ticket(1, ANA);
    const both = await ticket(2, TEAM, { source: 'INTERNAL', origin: { kind: 'SPLIT', ticketId: toBinary(first) } });
    await insert('ticket_dependencies', { _id: toBinary(idOf('d', 1)), originTicketId: toBinary(first), dependentTicketId: toBinary(both) });
    expect(await tickets.requestsFrom([first])).toEqual(new Map([[first, [both]]]));
  });

  it('finds the tickets of somebody else where they wrote, or where an address of theirs is or was in copy', async () => {
    const [theirs, wrote, participant, waiting, added, removed, delivered, quiet] = [await ticket(1, ANA), await ticket(2, EVA), await ticket(3, EVA), await ticket(4, EVA), await ticket(5, EVA), await ticket(6, EVA), await ticket(7, EVA), await ticket(8, EVA)];
    await message(theirs, { type: 'CONTACT', id: ANA });
    await message(wrote, { type: 'CONTACT', id: ANA });
    await message(wrote, { type: 'CONTACT', id: ANA }); // twice in the same one
    await insert('email_conversations', { _id: toBinary(participant), pii: { participants: ['eva@example.test', 'ana@example.test'] } });
    await insert('email_conversations', { _id: toBinary(waiting), pii: { participants: [], awaitingFirstReply: ['ana@example.test'] } });
    await message(added, { type: 'AGENT', id: TEAM }, { copyAdd: ['ana@example.test'] });
    await message(removed, { type: 'AGENT', id: TEAM }, { copyRemove: ['ana@example.test'] });
    await message(delivered, { type: 'AGENT', id: TEAM }, { deliveredCc: ['ana@example.test'] });
    await message(quiet, { type: 'AGENT', id: ANA }); // an id that is not of a contact, and an author without one
    await message(quiet, { type: 'IMPORTED' }, { authorName: 'Ana' });
    await insert('email_conversations', { _id: toBinary(quiet), pii: { participants: ['ana.other@example.test'] } });

    const found = await tickets.takenPartIn({ contactIds: [ANA], addresses: ['ana@example.test'] }, [theirs]);
    expect([...found].sort((a, b) => a.number.localeCompare(b.number))).toEqual([2, 3, 4, 5, 6, 7].map((n) => ({ id: idOf('a', n), number: `IBU-${n}` })));
    expect(numbers(await tickets.takenPartIn({ contactIds: [ANA], addresses: [] }, [theirs, wrote]))).toEqual([]);
    expect(await tickets.takenPartIn({ contactIds: [], addresses: [] }, [])).toEqual([]);
  });

  it('says who of some people has a ticket: theirs, or of somebody else where they wrote or were in copy', async () => {
    const people = [1, 2, 3, 4, 5, 6, 7].map((n) => ({ contactId: idOf('c', 10 + n), address: `p${n}@example.test` }));
    const [opened, erased, wrote, copied, inThread] = people as [(typeof people)[0], (typeof people)[0], (typeof people)[0], (typeof people)[0], (typeof people)[0]];
    await ticket(1, opened.contactId);
    await ticket(2, ERASED_PERSON.id, { erasedAt: new Date() }); // it was of `erased`
    const other = await ticket(3, EVA);
    await message(other, { type: 'CONTACT', id: wrote.contactId });
    await message(other, { type: 'AGENT', id: TEAM }, { copyAdd: [copied.address, 'else@example.test'], copyRemove: [] });
    await message(other, { type: 'AGENT', id: people[5]!.contactId }); // the id of an agent is nobody's contact
    await insert('email_conversations', { _id: toBinary(other), pii: { participants: [inThread.address], awaitingFirstReply: [] } });
    expect([...(await tickets.whoHasTickets(people))].sort()).toEqual([opened, wrote, copied, inThread].map(({ contactId }) => contactId));
    expect(await tickets.whoHasTickets([erased, people[6]!])).toEqual([]);
    expect(await tickets.whoHasTickets([])).toEqual([]);
    expect(await inTenant(OTHER_TENANT_ID, () => tickets.whoHasTickets(people))).toEqual([]);
  });

  it('walks no message to find that everybody has a ticket of their own', async () => {
    await message(await ticket(1, ANA), { type: 'CONTACT', id: ANA });
    await expect(documentsRead(db, 'messages', () => tickets.whoHasTickets([{ contactId: ANA, address: 'ana@example.test' }]))).rejects.toThrow('Nothing was asked of messages');
  });

  it('lists what others wrote that names the person, the newest first, with what is around', async () => {
    const [one, other] = [await ticket(1, EVA), await ticket(2, EVA)];
    await message(one, { type: 'AGENT', id: TEAM }, { body: 'Ana called' });
    await message(one, { type: 'CONTACT', id: EVA }, { body: 'Ana sits next to me' });
    await message(one, { type: 'CONTACT', id: ANA }, { body: 'I am Ana' }); // hers: it is erased anyway
    await message(one, { type: 'IMPORTED' }, { body: 'Ana, from Zendesk' });
    await message(one, { type: 'AGENT', id: TEAM }, { body: 'Nobody here' });
    await message(other, { type: 'AGENT', id: TEAM }, { body: 'Ana again' });
    const find = (text: string): string | undefined => (text.includes('Ana') ? `<${text}>` : undefined);
    const found = await tickets.mentionsIn([one], [ANA], find);
    expect(found.map(({ around }) => around)).toEqual(['<Ana, from Zendesk>', '<Ana sits next to me>', '<Ana called>']);
    expect(found[2]).toEqual({ textId: expect.any(String), kind: 'MESSAGE', ticketId: one, ticketNumber: 'IBU-1', writtenAt: expect.any(Date), around: '<Ana called>' });
    expect(await tickets.mentionsIn([], [ANA], find)).toEqual([]);
    expect(await inTenant(OTHER_TENANT_ID, () => tickets.mentionsIn([one], [ANA], find))).toEqual([]);
  });

  it('lists the subject that names them, by its ticket, as it is or as it was written first; and the author of an imported message', async () => {
    const [now, before, neither] = [await ticket(1, EVA, { pii: { subject: 'About Ana', originalSubject: 'Help', excerpt: '' } }), await ticket(2, EVA, { pii: { subject: 'Invoice', originalSubject: 'Ana again', excerpt: '' } }), await ticket(3, EVA)];
    await message(neither, { type: 'AGENT', id: TEAM }, { body: 'Ana called' }, { visibility: 'INTERNAL', createdAt: new Date('2027-01-20T00:00:00.000Z') });
    await message(neither, { type: 'IMPORTED' }, { body: 'I have the same problem', authorName: 'Ana' }, { createdAt: new Date('2027-01-21T00:00:00.000Z') });
    const found = await tickets.mentionsIn([now, before, neither], [ANA], (text) => (text.includes('Ana') ? text : undefined));
    expect(found.map(({ kind, ticketNumber, around }) => [kind, ticketNumber, around])).toEqual([['MESSAGE', 'IBU-3', 'Ana'], ['NOTE', 'IBU-3', 'Ana called'], ['SUBJECT', 'IBU-2', 'Ana again'], ['SUBJECT', 'IBU-1', 'About Ana']]);
    expect(found[3]).toMatchObject({ textId: now, ticketId: now, writtenAt: new Date('2027-01-01T00:00:00.000Z') });
  });

  it('counts what the tickets hold: every message, whoever wrote it, and the files that are still there', async () => {
    const [one, other] = [await ticket(1, ANA), await ticket(2, EVA)];
    await message(one, { type: 'CONTACT', id: ANA });
    await message(one, { type: 'AGENT', id: TEAM });
    await message(other, { type: 'CONTACT', id: EVA });
    for (const [n, state] of ['LINKED', 'LINKED', 'EXPIRED', 'PENDING'].entries()) await insert('attachments', { _id: toBinary(idOf('f', n)), ticketId: toBinary(one), state, uploadedAt: new Date() });
    expect(await tickets.contentOf([one])).toEqual({ messages: 2, files: 2 });
    expect(await tickets.contentOf([])).toEqual({ messages: 0, files: 0 });
  });

  it('says what would bring them back: the ids of the import, and each e-mail of theirs', async () => {
    const [hers, native, ofEva] = [await ticket(1, ANA, { externalId: 'zendesk:7', importedFrom: 'ZENDESK' }), await ticket(2, ANA, { externalId: 'chosen by the product' }), await ticket(3, EVA, { externalId: 'zendesk:8', importedFrom: 'ZENDESK' })];
    await message(hers, { type: 'CONTACT', id: ANA }, {}, { email: { messageId: 'm1' } });
    await message(hers, { type: 'AGENT', id: TEAM }, {}, { email: { messageId: 'm2' }, knownMessageIds: ['m3', 'm4'] });
    await message(native, { type: 'CONTACT', id: ANA });
    await message(ofEva, { type: 'CONTACT', id: EVA }, {}, { email: { messageId: 'of Eva' } });
    await message(ofEva, { type: 'CONTACT', id: ANA }, {}, { email: { messageId: 'm5' } });
    const { imports, mails } = await tickets.tracesOf({ contactIds: [ANA], erased: [hers, native], inCopy: [ofEva] });
    expect([imports, [...mails].sort()]).toEqual([['zendesk:7'], ['m1', 'm2', 'm3', 'm4', 'm5']]);
    expect(await tickets.tracesOf({ contactIds: [], erased: [], inCopy: [ofEva] })).toEqual({ imports: [], mails: [] });
    await inTenant(OTHER_TENANT_ID, async () => expect(await tickets.tracesOf({ contactIds: [ANA], erased: [hers], inCopy: [ofEva] })).toEqual({ imports: [], mails: [] }));
  });

  it('says which messages go in a ticket of somebody else: theirs and the chosen ones, and whether that is what describes it', async () => {
    const [wrote, opened, chosen, renamed, only] = [await ticket(1, EVA), await ticket(2, EVA), await ticket(3, EVA), await ticket(4, EVA), await ticket(5, EVA)];
    const at = (day: number) => ({ createdAt: new Date(Date.UTC(2027, 0, day)) });
    const written = (ticketId: string, by: string, over: Record<string, unknown>) => message(ticketId, { type: 'CONTACT', id: by }, {}, { _id: toBinary(over['id'] as string), ...at(over['day'] as number), ...(over['more'] as object) });
    const [evaFirst, anaThen, note, anaFirst, evaThen, evaChosen] = Array.from({ length: 6 }, (_, n) => idOf('e', n)) as [string, string, string, string, string, string];
    await written(wrote, EVA, { id: evaFirst, day: 2 });
    await written(wrote, ANA, { id: anaThen, day: 3 });
    await message(wrote, { type: 'AGENT', id: TEAM }, {}, { _id: toBinary(note), visibility: 'INTERNAL', ...at(1) }); // before the first one the customer sees
    await written(opened, ANA, { id: anaFirst, day: 2 }); // split from one of hers
    await written(opened, EVA, { id: evaThen, day: 3 });
    await written(chosen, EVA, { id: evaChosen, day: 2 });
    const found = await tickets.textsToErase([wrote, opened, chosen, renamed, only], [ANA], [note, evaChosen, renamed]);
    expect([...found].map(([id, { messageIds, describes }]) => [id, [...messageIds].sort(), describes])).toEqual([
      [wrote, [anaThen, note].sort(), false],
      [opened, [anaFirst], true],
      [chosen, [evaChosen], true],
      [renamed, [], true],
      [only, [], false],
    ]);
    expect(await tickets.textsToErase([], [ANA], [])).toEqual(new Map());
    await inTenant(OTHER_TENANT_ID, async () => expect([...(await tickets.textsToErase([opened], [ANA], [])).values()]).toEqual([{ messageIds: [], describes: false }]));
  });

  it('says every address in copy of some tickets, once', async () => {
    const [one, other] = [await ticket(1, EVA), await ticket(2, EVA)];
    await message(one, { type: 'AGENT', id: TEAM }, { copyAdd: ['a@x.test'], copyRemove: ['b@x.test'], deliveredCc: ['a@x.test', 'c@x.test'] });
    await insert('email_conversations', { _id: toBinary(one), pii: { participants: ['c@x.test', 'd@x.test'], awaitingFirstReply: ['e@x.test'] } });
    await insert('email_conversations', { _id: toBinary(other), pii: { participants: ['z@x.test'] } });
    expect([...(await tickets.addressesIn([one]))].sort()).toEqual(['a@x.test', 'b@x.test', 'c@x.test', 'd@x.test', 'e@x.test']);
    expect(await tickets.addressesIn([])).toEqual([]);
  });

  it('never reads another tenant (ADR-0030)', async () => {
    const mine = await ticket(1, ANA);
    await message(mine, { type: 'CONTACT', id: ANA });
    await insert('email_conversations', { _id: toBinary(mine), pii: { participants: ['ana@example.test'] } });
    await inTenant(OTHER_TENANT_ID, async () => {
      expect(await tickets.openedBy([ANA])).toEqual([]);
      expect(await tickets.countOf([ANA])).toEqual(new Map());
      expect(await tickets.takenPartIn({ contactIds: [ANA], addresses: ['ana@example.test'] }, [])).toEqual([]);
      expect(await tickets.contentOf([mine])).toEqual({ messages: 0, files: 0 });
    });
  });

  it('reads only the tickets of the person and their copies, however many there are', async () => {
    const first = await ticket(1, ANA);
    for (let n = 2; n < 60; n += 1) await ticket(n, EVA, n === 2 ? from('MOVE', first) : {});
    expect(await documentsRead(db, 'tickets', () => tickets.openedBy([ANA]))).toBeLessThanOrEqual(3);
  });
});
