import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { InMemoryAttachmentStore } from '../../../../../test/in-memory/in-memory-attachment.store.js';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { inTenant, OTHER_TENANT_ID, scoped, TEST_TENANT_ID, testTenants } from '../../../../../test/support/tenant.js';
import type { DisclosedTicket } from '../../../../privacy/application/ports/person-data.js';
import type { PersonMarks } from '../../../../privacy/domain/erasure-plan.js';
import { toBinary } from '../../../../shared/infrastructure/persistence/uuid-binary.js';
import { None, Some } from '../../../../shared/kernel/result.js';
import type { CustomFieldForm } from '../../../domain/ticket-custom-fields.js';
import { AttachmentSchema } from '../attachment.schema.js';
import type { AttachmentDoc } from '../attachment.schema.js';
import { EmailConversationSchema } from '../email-conversation.schema.js';
import type { EmailConversationDoc } from '../email-conversation.schema.js';
import { MessageSchema } from '../message.schema.js';
import type { MessageDoc } from '../message.schema.js';
import { MongoAttachmentRepository } from '../mongo-attachment.repository.js';
import { MongoMessageRepository } from '../mongo-message.repository.js';
import { MongoPersonConversations } from '../mongo-person-conversations.js';
import { MongoTicketRepository } from '../mongo-ticket.repository.js';
import { TicketSchema } from '../ticket.schema.js';
import type { TicketDoc } from '../ticket.schema.js';

const idOf = (kind: string, n: number): string => `00000000-0000-7000-8000-${kind}${String(n).padStart(12 - kind.length, '0')}`;
const [ANA, EVA, AGENT, PRODUCT, TOPIC] = [idOf('c', 1), idOf('c', 2), idOf('c', 3), idOf('c', 4), idOf('c', 5)];
const [SEEN, HIDDEN, FILES] = [idOf('f', 1), idOf('f', 2), idOf('f', 3)];
const MARKS: PersonMarks = { contactIds: [ANA], addresses: ['ana@person.test', 'ana.old@person.test'] };

const entry = (fieldId: string, label: string, visibleToCustomer: boolean) => ({ fieldId, key: label.toLowerCase(), type: 'TEXT', fill: 'MANUAL', rule: 'OPTIONAL', visibleToCustomer, definition: { label, help: null, type: 'TEXT', options: [] } });
const FORM = { fields: [entry(SEEN, 'Order', true), entry(HIDDEN, 'Margin', false), { ...entry(FILES, 'Proofs', true), type: 'FILE' }] } as unknown as CustomFieldForm;
const CONTACTS: Record<string, { displayName: string; email: string }> = { [ANA]: { displayName: 'Ana Person', email: 'ana@person.test' }, [EVA]: { displayName: 'Eva Other', email: 'eva@other.test' } };

/** ADR-0191 §3: what a person wrote to the help desk, and nothing the team kept among themselves (golden rule 2). */
describe('MongoPersonConversations', () => {
  let db: TestDatabase;
  let conversations: MongoPersonConversations;
  const store = new InMemoryAttachmentStore();
  let next = 100;

  beforeAll(async () => {
    db = await openTestDatabase();
    const tickets = db.connection.model<TicketDoc>('Ticket', TicketSchema);
    const messages = db.connection.model<MessageDoc>('Message', MessageSchema);
    const attachments = db.connection.model<AttachmentDoc>('Attachment', AttachmentSchema);
    const threads = db.connection.model<EmailConversationDoc>('EmailConversation', EmailConversationSchema);
    const named = (name: string) => ({ toSnapshot: () => ({ name, topics: [{ id: TOPIC, name }] }) });
    conversations = new MongoPersonConversations({
      tickets: scoped(tickets),
      messages: scoped(messages),
      conversations: scoped(threads),
      ticketRepository: new MongoTicketRepository(scoped(tickets), undefined as never),
      messageRepository: new MongoMessageRepository(scoped(messages), undefined as never),
      attachments: new MongoAttachmentRepository(scoped(attachments)),
      store,
      tenants: testTenants,
      forms: { formOf: () => Promise.resolve(FORM) },
      products: { findById: (id) => Promise.resolve(id === PRODUCT ? (Some(named('Shop')) as never) : None) },
      topics: { findByProduct: () => Promise.resolve(Some(named('Billing')) as never) },
      contacts: { snapshotOf: (id) => Promise.resolve(CONTACTS[id] === undefined ? None : Some({ ...CONTACTS[id], companyId: null })) },
      participants: { namesOf: (addresses) => Promise.resolve(new Map(Object.entries({ 'pedro@other.test': 'Pedro Soto', 'ana.old@person.test': 'Ana Before', 'agent@desk.test': 'Grace Agent' }).filter(([address]) => addresses.includes(address)))) },
      agents: { activeAgentByEmail: (address) => Promise.resolve(address === 'agent@desk.test' ? (Some({}) as never) : None) },
    });
  });
  beforeEach(async () => {
    await Promise.all(['tickets', 'messages', 'attachments', 'email_conversations'].map((name) => db.connection.collection(name).deleteMany({})));
  });
  afterAll(async () => {
    await db.close();
  });

  const insert = async (collection: string, doc: Record<string, unknown>, tenant = TEST_TENANT_ID): Promise<void> => {
    await db.connection.collection(collection).insertOne({ tenantId: toBinary(tenant), ...doc });
  };
  const ticket = async (n: number, contactId: string, over: Record<string, unknown> = {}, tenant = TEST_TENANT_ID): Promise<string> => {
    const id = idOf('a', n);
    const at = new Date(Date.UTC(2027, 0, n));
    const contact = { companyId: null, pii: { displayName: CONTACTS[contactId]?.displayName ?? 'Someone', email: CONTACTS[contactId]?.email ?? 'someone@other.test' } };
    await insert(
      'tickets',
      {
        _id: toBinary(id), version: 1, number: `IBU-${n}`, productId: toBinary(PRODUCT), ownerTeamId: toBinary(AGENT), assigneeId: null, state: 'PRODUCT', statusId: toBinary(AGENT), statusCategory: 'OPEN', workflowVersion: 1, discard: null,
        priority: 'MEDIUM', topicId: toBinary(TOPIC), source: 'WIDGET', externalId: null, contactId: toBinary(contactId), contact, createdAt: at, firstResponseAt: null, lastMessageAt: at, messageCount: 1, origin: null, sla: null,
        pii: { subject: `Working ${n}`, originalSubject: `Customer ${n}`, excerpt: 'excerpt' }, ...over,
      },
      tenant,
    );
    return id;
  };
  const message = async (ticketId: string, author: { type: string; id?: string }, body: string, over: Record<string, unknown> = {}, pii: Record<string, unknown> = {}, tenant = TEST_TENANT_ID): Promise<string> => {
    next += 1;
    const id = idOf('b', next);
    await insert('messages', { _id: toBinary(id), version: 1, ticketId: toBinary(ticketId), author: author.id === undefined ? { type: author.type } : { type: author.type, id: toBinary(author.id) }, visibility: 'PUBLIC', createdAt: new Date(Date.UTC(2027, 0, 1, 0, next)), reply: null, pii: { body, ...pii }, ...over }, tenant);
    return id;
  };
  const reply = (status: string) => ({ reply: { productId: toBinary(PRODUCT), status, sendAt: new Date(Date.UTC(2027, 0, 2)), sentAt: null, failureReason: null } });
  const file = async (n: number, ticketId: string, messageId: string | null, over: Record<string, unknown> = {}): Promise<string> => {
    const id = idOf('e', n);
    await insert('attachments', { _id: toBinary(id), ticketId: toBinary(ticketId), messageId: messageId === null ? null : toBinary(messageId), state: 'LINKED', uploadedBy: toBinary(ANA), uploadedAt: new Date(Date.UTC(2027, 0, 1, 0, n)), type: 'pdf', size: 10 + n, sha256: 'a'.repeat(64), scanStatus: 'CLEAN', pii: { filename: `file${n}.pdf` }, ...over });
    await store.put({ tenantId: TEST_TENANT_ID, attachmentId: id }, [Buffer.from(`content${n}`)], { contentType: 'application/pdf' });
    return id;
  };
  const attach = (messageId: string, ids: readonly string[]) => db.connection.collection('messages').updateOne({ _id: toBinary(messageId) }, { $set: { attachmentIds: ids.map(toBinary) } });
  const all = async (marks: PersonMarks = MARKS): Promise<DisclosedTicket[]> => {
    const found: DisclosedTicket[] = [];
    for await (const row of conversations.ofPerson(marks)) found.push(row);
    return found;
  };
  const read = async (id: string): Promise<string | undefined> => {
    const content = await conversations.openFile(id);
    if (content === undefined) return undefined;
    const chunks: Uint8Array[] = [];
    for await (const chunk of content) chunks.push(chunk);
    return Buffer.concat(chunks).toString();
  };

  it('tells the conversation as its customer reads it, and nothing of what stayed inside', async () => {
    const t = await ticket(1, ANA, {
      solvedAt: new Date('2027-01-09T00:00:00.000Z'),
      customFields: [
        { fieldId: toBinary(SEEN), key: 'order', type: 'TEXT', fill: 'MANUAL', value: 'A-1' },
        { fieldId: toBinary(HIDDEN), key: 'margin', type: 'TEXT', fill: 'MANUAL', value: 'secret margin' },
        { fieldId: toBinary(FILES), key: 'proofs', type: 'FILE', fill: 'MANUAL', value: [idOf('e', 5)] },
      ],
      pii: { subject: 'secret working subject', originalSubject: 'My invoice', excerpt: 'x', systemContext: { sourcePage: { url: 'https://shop.test/a', title: 'Cart' }, browser: 'Firefox', os: 'Linux', viewport: { width: 800, height: 600 }, language: 'es', widgetVersion: '1' } },
    });
    const first = await message(t, { type: 'CONTACT', id: ANA }, 'Hello');
    const [pdf, derived, expired, infected] = [await file(1, t, first), await file(2, t, first, { derived: true }), await file(3, t, first, { state: 'EXPIRED', expiredAt: new Date(), sha256: undefined, pii: undefined }), await file(4, t, first, { scanStatus: 'INFECTED' })];
    await attach(first, [pdf, derived, expired, infected]);
    await message(t, { type: 'AGENT', id: AGENT }, 'Sent answer', reply('SENT'));
    const note = await message(t, { type: 'AGENT', id: AGENT }, 'secret note', { visibility: 'INTERNAL' });
    const noteFile = await file(6, t, note);
    await attach(note, [noteFile]);
    await message(t, { type: 'AGENT', id: AGENT }, 'secret scheduled', reply('SCHEDULED'));
    await message(t, { type: 'AGENT', id: AGENT }, 'secret cancelled', reply('CANCELLED'));
    await message(t, { type: 'AGENT', id: AGENT }, 'secret failed', reply('FAILED'));
    await file(5, t, null, { customFieldId: toBinary(FILES) });

    const [told, ...rest] = await all();
    expect(rest).toEqual([]);
    expect(told).toEqual({
      id: t,
      number: 'IBU-1',
      of: 'OPENED',
      productName: 'Shop',
      topicName: 'Billing',
      subject: 'My invoice',
      openedAt: new Date('2027-01-01T00:00:00.000Z'),
      solvedAt: new Date('2027-01-09T00:00:00.000Z'),
      context: { pageUrl: 'https://shop.test/a', pageTitle: 'Cart', browser: 'Firefox', system: 'Linux', screen: '800x600', language: 'es' },
      fields: [
        { label: 'Order', text: 'A-1', files: [] },
        { label: 'Proofs', text: '', files: [{ id: idOf('e', 5), name: 'file5.pdf', size: 15, state: 'INCLUDED' }] },
      ],
      messages: [
        {
          writtenAt: expect.any(Date),
          author: 'PERSON',
          text: 'Hello',
          files: [
            { id: pdf, name: 'file1.pdf', size: 11, state: 'INCLUDED' },
            { id: expired, name: null, size: 13, state: 'EXPIRED' },
            { id: infected, name: 'file4.pdf', size: 14, state: 'UNAVAILABLE' },
          ],
        },
        { writtenAt: expect.any(Date), author: 'SUPPORT', text: 'Sent answer', files: [] },
      ],
      others: [],
    });
    expect(JSON.stringify(told)).not.toContain('secret');
    expect(await read(pdf)).toBe('content1');
    expect(await read(idOf('e', 5))).toBe('content5');
    for (const hidden of [derived, expired, infected, noteFile, idOf('e', 99)]) expect(await read(hidden)).toBeUndefined();
    expect(await inTenant(OTHER_TENANT_ID, () => read(pdf))).toBeUndefined();
  });

  // The customer of the ticket may open what an antivirus could not look into, and not what still waits for one.
  it.each([
    ['UNSCANNABLE', 'INCLUDED', 'content1'],
    ['PENDING', 'UNAVAILABLE', undefined],
  ] as const)('tells a file whose scan said %s as %s (ADR-0193 §4)', async (scanStatus, state, content) => {
    const t = await ticket(1, ANA);
    const first = await message(t, { type: 'CONTACT', id: ANA }, 'Hello');
    const held = await file(1, t, first, { scanStatus });
    await attach(first, [held]);
    expect((await all())[0]?.messages[0]?.files).toEqual([{ id: held, name: 'file1.pdf', size: 11, state }]);
    expect(await read(held)).toBe(content);
  });

  it('reads the context a ticket of the old layout keeps outside pii, and every state but the erased', async () => {
    await ticket(1, ANA, { state: 'PENDING_TRIAGE', statusId: null, statusCategory: null, workflowVersion: null, productId: null, topicId: null, pii: { subject: null, excerpt: 'first words' }, systemContext: { sourcePage: null, browser: 'Safari', os: null, viewport: null, language: null, widgetVersion: null } });
    await ticket(2, ANA, { state: 'DISCARDED', statusId: null, statusCategory: null, workflowVersion: null, discard: { reason: 'SPAM', discardedAt: new Date(), previous: null } });
    await ticket(3, ANA, { erasedAt: new Date() });
    const [triage, discarded, ...rest] = await all();
    expect(rest).toEqual([]);
    expect(triage).toMatchObject({ number: 'IBU-1', subject: 'first words', productName: null, topicName: null, context: { browser: 'Safari', pageUrl: null, screen: null } });
    expect(discarded).toMatchObject({ number: 'IBU-2' });
    expect(await all({ contactIds: [], addresses: [] })).toEqual([]);
  });

  it('names the other people to take out, never the person nor who works here', async () => {
    const t = await ticket(1, ANA);
    await message(t, { type: 'CONTACT', id: ANA }, 'Hi', {}, { copyAdd: ['ana.old@person.test'] });
    await message(t, { type: 'CONTACT', id: EVA }, 'Me too');
    await message(t, { type: 'IMPORTED' }, 'Old', {}, { authorName: 'Imported Name' });
    await message(t, { type: 'AGENT', id: AGENT }, 'ok', reply('SENT'), { copyAdd: ['copy@other.test'], copyRemove: ['gone@other.test'], deliveredCc: ['agent@desk.test', 'Ana@person.test'] });
    await insert('email_conversations', { _id: toBinary(t), version: 1, senderAuthenticated: true, threads: [], pii: { participants: ['part@other.test'], awaitingFirstReply: ['wait@other.test'] } });
    const [told] = await all();
    expect([...told!.others].sort()).toEqual(['Eva Other', 'Imported Name', 'copy@other.test', 'eva@other.test', 'gone@other.test', 'part@other.test', 'wait@other.test']);
    expect(told!.messages.map(({ author }) => author)).toEqual(['PERSON', 'OTHER_PERSON', 'SUPPORT', 'SUPPORT']);
  });

  it('names somebody in copy who never wrote, by their contact too, and nobody twice', async () => {
    const t = await ticket(1, ANA);
    await message(t, { type: 'CONTACT', id: ANA }, 'I talked to Pedro Soto', {}, { copyAdd: ['pedro@other.test', 'ana.old@person.test', 'agent@desk.test'] });
    await message(t, { type: 'CONTACT', id: ANA }, 'Again', {}, { copyAdd: ['pedro@other.test'] });
    const [told] = await all();
    expect([...told!.others].sort()).toEqual(['Pedro Soto', 'pedro@other.test']);
  });

  it('carries of an e-mail in somebody else’s ticket only what the person wrote, never the history it quotes nor what it forwards', async () => {
    const t = await ticket(2, EVA);
    const quoting = (body: string, at: string, over: Record<string, unknown> = {}) =>
      message(t, { type: 'CONTACT', id: ANA }, body, { email: { messageId: `<${next}@person.test>`, senderAuthenticated: true, quoteStart: body.indexOf(at), truncated: false, rejectedAttachments: [], ...over } });
    await quoting('I agree\n\nOn Monday Eva wrote:\n> my salary is 100', 'On Monday');
    const forwarded = 'Look at this\n\nFrom: Eva\nmy salary is 200';
    const start = forwarded.indexOf('From: Eva');
    await quoting(forwarded, 'From: Eva', { quoteStart: null, forwardsQuoted: true, quotedMessages: [{ start, length: forwarded.length - start, textStart: forwarded.indexOf('my salary'), depth: 1, author: null, date: null }] });
    await quoting('Damaged\n> my salary is 300', '>', { quoteStart: 9_999 });
    const own = await ticket(1, ANA);
    await message(own, { type: 'CONTACT', id: ANA }, 'Mine\n> quoted', { email: { messageId: '<own@person.test>', senderAuthenticated: true, quoteStart: 5, truncated: false, rejectedAttachments: [] } });
    const [mine, theirs] = await all();
    expect(theirs!.messages.map(({ text }) => text)).toEqual(['I agree', 'Look at this', '']);
    expect(mine!.messages.map(({ text }) => text)).toEqual(['Mine\n> quoted']);
  });

  it('carries no line that an e-mail quotes, wherever the person wrote the answer', async () => {
    const t = await ticket(2, EVA);
    for (const body of ['On Mon, Jan 4, 2027 at 10:00 AM Eva <eva@other.test> wrote:\n> my salary is 1000\n\nI agree', '> my salary is 1000\n\nI agree']) {
      await message(t, { type: 'CONTACT', id: ANA }, body, { email: { messageId: `<${next}@person.test>`, senderAuthenticated: true, quoteStart: null, truncated: false, rejectedAttachments: [] } });
    }
    const [theirs] = await all();
    expect(theirs!.messages.map(({ text }) => text)).toEqual(['I agree', 'I agree']);
  });

  it('carries of somebody else’s ticket only what the person wrote', async () => {
    const t = await ticket(2, EVA, { customFields: [{ fieldId: toBinary(SEEN), key: 'order', type: 'TEXT', fill: 'MANUAL', value: 'A-2' }], pii: { subject: 'secret', originalSubject: 'Eva subject', excerpt: 'x', systemContext: { sourcePage: null, browser: 'Firefox', os: null, viewport: null, language: null, widgetVersion: null } } });
    await message(t, { type: 'CONTACT', id: EVA }, 'Eva words');
    const mine = await message(t, { type: 'CONTACT', id: ANA }, 'Ana words');
    const pdf = await file(7, t, mine);
    await attach(mine, [pdf]);
    await message(t, { type: 'AGENT', id: AGENT }, 'Answer to Eva', reply('SENT'));
    const erased = await ticket(3, EVA, { erasedAt: new Date() });
    await message(erased, { type: 'CONTACT', id: ANA }, 'gone');
    await ticket(1, ANA);
    const told = await all();
    expect(told.map(({ number, of }) => [number, of])).toEqual([['IBU-1', 'OPENED'], ['IBU-2', 'TAKEN_PART']]);
    expect(told[1]).toMatchObject({ subject: null, context: null, fields: [], messages: [{ author: 'PERSON', text: 'Ana words', files: [{ id: pdf, state: 'INCLUDED' }] }] });
    expect(told[1]!.messages).toHaveLength(1);
    expect([...told[1]!.others].sort()).toEqual(['Eva Other', 'eva@other.test']);
    expect(await read(pdf)).toBe('content7');
  });

  it('never says that an internal request exists, though it repeats what the person wrote or was opened with their contact (ADR-0110 §2)', async () => {
    const request = await ticket(2, EVA, { source: 'INTERNAL' });
    const copied = await message(request, { type: 'CONTACT', id: ANA }, 'Ana words, copied for another product');
    const pdf = await file(8, request, copied);
    await attach(copied, [pdf]);
    const opened = await ticket(3, ANA, { source: 'INTERNAL' });
    await message(opened, { type: 'CONTACT', id: ANA }, 'What the team asks for');
    expect(await all()).toEqual([]);
    expect(await read(pdf)).toBeUndefined();
  });

  it('never gives what another organization keeps', async () => {
    const t = await ticket(1, ANA, {}, OTHER_TENANT_ID);
    await message(t, { type: 'CONTACT', id: ANA }, 'theirs', {}, {}, OTHER_TENANT_ID);
    expect(await all()).toEqual([]);
  });
});
