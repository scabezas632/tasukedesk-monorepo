import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Model, Schema } from 'mongoose';
import { InMemoryAttachmentStore } from '../../../../../test/in-memory/in-memory-attachment.store.js';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { inTenant, OTHER_TENANT_ID, scoped, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { ErasureTarget } from '../../../../privacy/application/ports/personal-data-holder.js';
import { MongoTransactionRunner } from '../../../../shared/infrastructure/persistence/mongo-transaction-runner.js';
import { OutboxSchema } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import type { TenantScopedCollection } from '../../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../../shared/infrastructure/persistence/uuid-binary.js';
import { NO_SLA_DUE } from '../../../domain/ticket-sla.js';
import { TicketStateType } from '../../../domain/ticket-vocabulary.js';
import { AttachmentSchema } from '../attachment.schema.js';
import { CommonReplySchema } from '../common-reply.schema.js';
import { EmailConversationSchema } from '../email-conversation.schema.js';
import { MessageSchema } from '../message.schema.js';
import { FieldRequestLinkSchema, MongoFieldRequestLinkStore } from '../mongo-field-request-link.store.js';
import type { FieldRequestLinkDoc } from '../mongo-field-request-link.store.js';
import { FieldRequestSchema } from '../mongo-field-request.log.js';
import { TicketActivitySchema } from '../ticket-activity.schema.js';
import { TicketDependencySchema } from '../ticket-dependency.schema.js';
import { TicketSchema } from '../ticket.schema.js';
import { TicketingPersonalDataHolder } from '../ticketing-personal-data-holder.js';
import { ZendeskImportItemSchema } from '../zendesk-import-item.schema.js';

const SCHEMAS = {
  tickets: ['Ticket', TicketSchema],
  messages: ['Message', MessageSchema],
  attachments: ['Attachment', AttachmentSchema],
  email_conversations: ['EmailConversation', EmailConversationSchema],
  ticket_dependencies: ['TicketDependency', TicketDependencySchema],
  common_replies: ['CommonReply', CommonReplySchema],
  ticket_activity: ['TicketActivity', TicketActivitySchema],
  field_requests: ['FieldRequest', FieldRequestSchema],
  zendesk_import_items: ['ZendeskImportItem', ZendeskImportItemSchema],
  outbox: ['Outbox', OutboxSchema],
} as const;
type Name = keyof typeof SCHEMAS;

const idOf = (kind: string, n: number): string => `00000000-0000-7000-8000-${kind}${String(n).padStart(12 - kind.length, '0')}`;
const [ANA, EVA, AGENT, TEAM, PRODUCT, COMPANY, STATUS, TOPIC, ACME_POLICY] = [1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => idOf('c', n)) as [string, string, string, string, string, string, string, string, string];
/** Whatever was hers, in any form it was written: nothing with these is left. */
const HERS = /\bana\b|perez|ana@acme/i;
const CLOSED = idOf('c', 10);
const AT = new Date('2027-02-01T10:00:00.000Z');
const day = (n: number): Date => new Date(Date.UTC(2027, 0, n));

/** ADR-0191 §4: what the erasure does to the tickets of a person, and to those of somebody else where they took part. */
describe('TicketingPersonalDataHolder', () => {
  let db: TestDatabase;
  let store: InMemoryAttachmentStore;
  let links: Model<FieldRequestLinkDoc>;
  let holder: TicketingPersonalDataHolder;

  beforeAll(async () => {
    db = await openTestDatabase();
    const collection = <T extends object>(name: Name): TenantScopedCollection<T> => scoped(db.connection.model<T>(SCHEMAS[name][0], SCHEMAS[name][1] as unknown as Schema<T>));
    links = db.directory.model<FieldRequestLinkDoc>('FieldRequestLink', FieldRequestLinkSchema);
    store = new InMemoryAttachmentStore();
    holder = new TicketingPersonalDataHolder({
      tickets: collection('tickets'),
      messages: collection('messages'),
      attachments: collection('attachments'),
      conversations: collection('email_conversations'),
      dependencies: collection('ticket_dependencies'),
      commonReplies: collection('common_replies'),
      activity: collection('ticket_activity'),
      events: collection('outbox'),
      fieldRequests: collection('field_requests'),
      importItems: collection('zendesk_import_items'),
      links: new MongoFieldRequestLinkStore(links),
      store,
      unitOfWork: new MongoTransactionRunner(db.connection),
      closedStatusOf: (productId) => Promise.resolve(productId === PRODUCT ? CLOSED : undefined),
    });
    await Promise.all([links.init(), ...Object.values(SCHEMAS).map(([model]) => db.connection.model(model).init())]);
  });
  beforeEach(async () => {
    await Promise.all([links.deleteMany({}), ...Object.keys(SCHEMAS).map((name) => db.connection.collection(name).deleteMany({}))]);
  });
  afterAll(async () => {
    await db.close();
  });

  let next = 0;
  const insert = async (name: Name, doc: Record<string, unknown>, tenant = TEST_TENANT_ID): Promise<string> => {
    next += 1;
    const id = idOf('f', next);
    await db.connection.collection(name).insertOne({ _id: toBinary(id) as never, tenantId: toBinary(tenant), ...doc });
    return id;
  };
  const row = async (name: Name, id: string): Promise<Record<string, unknown>> => (await db.connection.collection(name).findOne({ _id: toBinary(id) })) as Record<string, unknown>;
  const everything = async (): Promise<string> => JSON.stringify(await Promise.all(Object.keys(SCHEMAS).map((name) => db.connection.collection(name).find({}).toArray())));

  const ticket = (n: number, contactId: string, over: Record<string, unknown> = {}, tenant = TEST_TENANT_ID): Promise<string> =>
    insert(
      'tickets',
      {
        version: 3, number: `IBU-${n}`, productId: toBinary(PRODUCT), ownerTeamId: toBinary(TEAM), assigneeId: toBinary(AGENT), state: TicketStateType.PRODUCT, statusId: toBinary(STATUS),
        statusCategory: 'SOLVED', workflowVersion: 1, discard: null, priority: 'HIGH', priorityRank: 1, topicId: toBinary(TOPIC), source: 'EMAIL', externalId: `zendesk:${n}`, importedFrom: 'ZENDESK',
        contactId: toBinary(contactId), contact: { companyId: toBinary(COMPANY), pii: { displayName: contactId === ANA ? 'Ana Perez' : 'Eva', email: contactId === ANA ? 'ana@acme.test' : 'eva@other.test' } },
        createdAt: day(1), firstResponseAt: day(2), lastMessageAt: day(3), solvedAt: day(4), messageCount: 2, origin: null, tagIds: [toBinary(TOPIC)], companyTagIds: [toBinary(COMPANY)],
        pii: { subject: 'Ana cannot sign in', originalSubject: 'Ana cannot sign in', excerpt: 'I am Ana', systemContext: { page: 'https://app.test/ana' }, customFieldTexts: [{ fieldId: toBinary(TOPIC), value: 'Ana' }] },
        customFields: [{ fieldId: toBinary(TOPIC), key: 'who', type: 'TEXT' }],
        sla: { policyId: toBinary(ACME_POLICY), pausedForCustomerReply: false, firstResponse: null, resolution: { targetMinutes: 60, elapsedMinutes: 12, state: 'STOPPED', since: day(4), dueAt: null, breachedAt: null, metAt: day(4) } },
        ...over,
      },
      tenant,
    );
  const message = (ticketId: string, author: { readonly type: string; readonly id?: string }, body: string, over: Record<string, unknown> = {}): Promise<string> =>
    insert('messages', {
      version: 1, ticketId: toBinary(ticketId), visibility: 'PUBLIC', author: author.id === undefined ? { type: author.type } : { type: author.type, id: toBinary(author.id) }, createdAt: day(1), reply: null, pii: { body }, ...over,
    });
  const file = async (ticketId: string | null, messageId: string | null, over: Record<string, unknown> = {}): Promise<string> => {
    const id = await insert('attachments', {
      ticketId: ticketId === null ? null : toBinary(ticketId), messageId: messageId === null ? null : toBinary(messageId), state: ticketId === null ? 'PENDING' : 'LINKED', uploadedBy: toBinary(AGENT), uploadedAt: day(1),
      type: 'pdf', size: 3, sha256: 'ab', scanStatus: 'CLEAN', pii: { filename: 'ana.pdf' }, ...over,
    });
    await store.put({ tenantId: TEST_TENANT_ID, attachmentId: id }, [Buffer.from('ana')], { contentType: 'application/pdf' });
    return id;
  };
  const bytesOf = async (id: string): Promise<boolean> => (await store.open({ tenantId: TEST_TENANT_ID, attachmentId: id })).isSome();
  const target = (over: Partial<ErasureTarget>): ErasureTarget => ({ contactIds: [ANA], addresses: ['ana@acme.test'], erased: [], inCopy: [], kept: [], texts: [], at: AT, ...over });
  const erasedAuthor = (doc: Record<string, unknown>): string => fromBinary((doc.author as { id: never }).id);

  describe('a ticket they opened', () => {
    it('loses every text and who they are, and keeps its figures', async () => {
      const id = await ticket(1, ANA);
      const asked = await message(id, { type: 'CONTACT', id: ANA }, 'I am Ana Perez', { attachmentIds: [toBinary(ANA)], email: { messageId: '<1@acme>', senderAuthenticated: true, quoteStart: 3, truncated: false }, pii: { body: 'I am Ana', copyAdd: ['ana@acme.test'] } });
      const answered = await message(id, { type: 'AGENT', id: AGENT }, 'Hello Ana', { bodyFormat: 'MARKDOWN', reply: { productId: toBinary(PRODUCT), status: 'SENT', sendAt: day(2), sentAt: day(2) }, pii: { body: 'Hello Ana', markdown: '**Hello Ana**', signature: 'Bye, Ana', senderName: 'Desk' } });
      const imported = await message(id, { type: 'IMPORTED' }, 'Ana called', { visibility: 'INTERNAL', externalId: 'zendesk:9', knownMessageIds: ['<2@acme>'], pii: { body: 'Ana called', authorName: 'Ana Perez' } });
      await db.connection.collection('email_conversations').insertOne({ _id: toBinary(id) as never, tenantId: toBinary(TEST_TENANT_ID), version: 1, senderAuthenticated: true, threads: [], pii: { participants: ['ana@acme.test'] } });

      await holder.erase(target({ erased: [id] }));

      expect(await everything()).not.toMatch(HERS);
      const { contact, pii, sla, ...kept } = await row('tickets', id);
      expect(kept).toMatchObject({
        number: 'IBU-1', state: 'PRODUCT', statusCategory: 'SOLVED', priority: 'HIGH', source: 'EMAIL', importedFrom: 'ZENDESK', createdAt: day(1), firstResponseAt: day(2), solvedAt: day(4), messageCount: 2,
        version: 4, erasedAt: AT, externalId: null, customFields: [], companyTagIds: [],
      });
      expect([kept.productId, kept.ownerTeamId, kept.assigneeId, kept.topicId, kept.statusId].map((value) => fromBinary(value as never))).toEqual([PRODUCT, TEAM, AGENT, TOPIC, STATUS]);
      expect(fromBinary(kept.contactId as never)).toBe('00000000-0000-7000-8000-000000000000');
      expect(contact).toEqual({ companyId: null, pii: { displayName: 'Erased person', email: 'noreply@erased.invalid' } });
      expect(pii).toMatchObject({ subject: null, originalSubject: null, excerpt: '', systemContext: null, customFieldTexts: [] });
      expect(sla).toMatchObject({ policyId: null, resolution: { targetMinutes: 60, elapsedMinutes: 12, state: 'STOPPED' } });

      for (const messageId of [asked, answered, imported]) {
        const doc = await row('messages', messageId);
        expect(doc.pii).toEqual({ body: '' });
        expect(doc).toMatchObject({ attachmentIds: [], version: 2 });
        for (const field of ['email', 'externalId', 'knownMessageIds', 'bodyFormat']) expect(doc).not.toHaveProperty(field);
      }
      expect(erasedAuthor(await row('messages', asked))).toBe('00000000-0000-7000-8000-000000000000');
      expect(erasedAuthor(await row('messages', answered))).toBe(AGENT); // who answered, and when, are figures of the team
      expect((await row('messages', answered)).reply).toMatchObject({ status: 'SENT', sentAt: day(2) });
      expect(await db.connection.collection('email_conversations').countDocuments()).toBe(0);
    });

    it('is emptied when its period is over, if it still is when it is its turn', async () => {
      const over = { solvedBefore: day(10), discardedBefore: day(10), products: [] };
      const [due, solvedAgain, opened] = [await ticket(1, ANA, { retentionStartsAt: day(4) }), await ticket(2, ANA, { retentionStartsAt: day(11) }), await ticket(3, ANA, { retentionStartsAt: null, statusCategory: 'OPEN' })];
      await Promise.all([due, solvedAgain, opened].map((id) => message(id, { type: 'CONTACT', id: ANA }, 'I am Ana')));
      const byPeriod = target({ contactIds: [], addresses: [], erased: [due, solvedAgain, opened], over });

      await holder.erase(byPeriod);

      expect(await row('tickets', due)).toMatchObject({ erasedAt: AT, externalId: null, erasedImport: 'zendesk:1', pii: { subject: null } }); // so that the import does not bring it back
      for (const id of [solvedAgain, opened]) expect(await row('tickets', id)).toMatchObject({ version: 3, pii: { subject: 'Ana cannot sign in' } });
      expect(await holder.remaining({ ...byPeriod, erased: [due] })).toBe(0);
      expect(await holder.remaining({ ...byPeriod, erased: [solvedAgain] })).toBeGreaterThan(0);
      await holder.erase({ ...byPeriod, erased: [due], over: { ...over, solvedBefore: day(1) } }); // one already begun is finished, whatever the period is by then
      expect(await row('tickets', due)).toMatchObject({ version: 4 });
    });

    it('loses its files: the content, the name and the fingerprint', async () => {
      const id = await ticket(1, ANA);
      const ofMessage = await file(id, await message(id, { type: 'AGENT', id: AGENT }, 'Here'));
      const ofField = await file(id, null, { customFieldId: toBinary(TOPIC) });
      const other = await ticket(2, EVA);
      const kept = await file(other, null);
      await holder.erase(target({ erased: [id] }));
      expect(await Promise.all([ofMessage, ofField, kept].map(bytesOf))).toEqual([false, false, true]);
      expect((await db.connection.collection('attachments').find({}).toArray()).map(({ _id }) => fromBinary(_id as never))).toEqual([kept]);
    });

    it('loses what else was written around it', async () => {
      const id = await ticket(1, ANA);
      const other = await ticket(2, EVA);
      const group = (sourceTicketId: string) => ({
        version: 1, productId: toBinary(PRODUCT), ownerTeamId: toBinary(TEAM), group: { kind: 'RELATED', id: toBinary(sourceTicketId) }, sourceTicketId: toBinary(sourceTicketId), authorId: toBinary(AGENT), attachmentIds: [toBinary(ANA)],
        tickets: [], status: 'RELEASED', requestedAt: day(1), pii: { body: 'Text of the group' },
      });
      const [hers, theirs] = [await insert('common_replies', group(id)), await insert('common_replies', group(other))];
      const opened = await insert('ticket_activity', { ticketId: toBinary(id), eventId: toBinary(idOf('e', 1)), type: 'TICKET_OPENED', occurredAt: day(1), actor: { type: 'CONTACT', id: ANA }, escalationId: null, facts: { source: 'EMAIL', contactId: ANA } });
      const assigned = await insert('ticket_activity', { ticketId: toBinary(id), eventId: toBinary(idOf('e', 2)), type: 'TICKET_ASSIGNED', occurredAt: day(1), actor: { type: 'AGENT', id: AGENT }, escalationId: null, facts: { to: AGENT } });
      const request = await insert('field_requests', { ticketId: toBinary(id), contactId: toBinary(ANA), ruleId: null, fieldIds: [], requestedAt: day(1), expiresAt: day(30) });
      await links.create({ _id: 'hash', tenantId: toBinary(TEST_TENANT_ID), requestId: toBinary(request), expiresAt: day(30) });
      const item = await insert('zendesk_import_items', { runId: toBinary(PRODUCT), zendeskId: '1', createdAt: day(1), zendeskStatus: 'closed', onlyIfImported: false, outcome: 'imported', number: 'IBU-1', pii: { attachmentsSkipped: [{ filename: 'ana.exe', size: 1, reason: 'BLOCKED_TYPE' }] } });

      await holder.erase(target({ erased: [id] }));

      expect(await row('common_replies', hers)).toMatchObject({ attachmentIds: [], pii: { body: '' }, status: 'RELEASED' });
      expect(await row('common_replies', theirs)).toMatchObject({ pii: { body: 'Text of the group' } });
      const nobody = '00000000-0000-7000-8000-000000000000';
      expect(await row('ticket_activity', opened)).toMatchObject({ actor: { type: 'CONTACT', id: nobody }, facts: { source: 'EMAIL', contactId: nobody } });
      expect(await row('ticket_activity', assigned)).toMatchObject({ actor: { type: 'AGENT', id: AGENT }, facts: { to: AGENT } });
      expect((await row('ticket_activity', assigned)).facts).toEqual({ to: AGENT });
      expect(fromBinary((await row('field_requests', request)).contactId as never)).toBe(nobody);
      expect(await links.countDocuments({})).toBe(0);
      expect(await row('zendesk_import_items', item)).toMatchObject({ number: 'IBU-1', pii: { attachmentsSkipped: [] } });
    });

    it('loses the words that its history and its events had of it, and keeps the facts', async () => {
      const [id, other] = [await ticket(1, ANA), await ticket(2, EVA)];
      const change = (from: string | null, to: string) => ({ fieldId: TOPIC, key: 'who', from: from === null ? null : { value: from }, to: { value: to, label: to } });
      const [changes, kept] = [[change(null, 'Ana'), change('Ana', 'Ana Perez')], [change(null, 'Eva')]];
      let fact = 10;
      const line = (ticketId: string, type: string, facts: Record<string, unknown>) =>
        insert('ticket_activity', { ticketId: toBinary(ticketId), eventId: toBinary(idOf('e', (fact += 1))), type, occurredAt: day(1), actor: { type: 'AGENT', id: AGENT }, escalationId: null, facts });
      const event = (ticketId: string, type: string, payload: Record<string, unknown>, status = 'PUBLISHED') =>
        insert('outbox', { type, aggregateType: 'Ticket', aggregateId: toBinary(ticketId), aggregateVersion: 1, productId: toBinary(PRODUCT), payload: { ticketId, ...payload }, status, occurredAt: day(1) });
      const lines = [
        await line(id, 'CUSTOM_FIELDS_CHANGED', { changes }),
        await line(id, 'ATTACHMENT_OBTAINED', { attachmentId: TOPIC, fileName: 'ana-perez.pdf' }),
        await line(id, 'SATISFACTION_RATED', { surveyId: TOPIC, resolutionCycle: 1, rating: 2, scale: 'FIVE', reasonTexts: ['Slow'], comment: 'Call Ana Perez' }),
        await line(id, 'TICKET_IMPORTED', { importedFrom: 'ZENDESK', externalNumber: '4711' }),
      ];
      const events = [
        await event(id, 'ticketing.ticket-custom-fields-changed', { changes }, 'PENDING'),
        await event(id, 'ticketing.attachment-obtained', { attachmentId: TOPIC, fileName: 'ana-perez.pdf' }),
        await event(id, 'ticketing.ticket-imported', { importedFrom: 'ZENDESK', externalId: 'zendesk:4711' }),
      ];
      const evas = [await line(other, 'CUSTOM_FIELDS_CHANGED', { changes: kept }), await event(other, 'ticketing.ticket-custom-fields-changed', { changes: kept })] as const;

      await holder.erase(target({ erased: [id] }));

      const [emptied, nameless] = [[{ fieldId: TOPIC, key: 'who', from: null, to: null }, { fieldId: TOPIC, key: 'who', from: null, to: null }], '—'];
      expect(await Promise.all(lines.map(async (at) => (await row('ticket_activity', at)).facts))).toEqual([
        { changes: emptied },
        { attachmentId: TOPIC, fileName: nameless },
        { surveyId: TOPIC, resolutionCycle: 1, rating: 2, scale: 'FIVE', reasonTexts: ['Slow'], comment: null },
        { importedFrom: 'ZENDESK', externalNumber: '-' },
      ]);
      const payloads = await Promise.all(events.map(async (at) => (await row('outbox', at)).payload));
      expect(payloads).toEqual([
        { ticketId: id, changes: emptied },
        { ticketId: id, attachmentId: TOPIC, fileName: nameless },
        { ticketId: id, importedFrom: 'ZENDESK', externalId: 'zendesk:-' },
      ]);
      expect((await row('ticket_activity', evas[0])).facts).toEqual({ changes: kept });
      expect((await row('outbox', evas[1])).payload).toMatchObject({ changes: kept });
      expect(await holder.remaining(target({ erased: [id] }))).toBe(0);
    });

    it('is not finished while its history or its events still say something', async () => {
      const id = await ticket(1, ANA);
      await holder.erase(target({ erased: [id] }));
      const change = { fieldId: TOPIC, key: 'who', from: null, to: { value: 'Ana' } };
      await insert('ticket_activity', { ticketId: toBinary(id), eventId: toBinary(idOf('e', 1)), type: 'CUSTOM_FIELDS_CHANGED', occurredAt: day(1), actor: { type: 'AGENT', id: AGENT }, escalationId: null, facts: { changes: [change] } });
      await insert('outbox', { type: 'ticketing.ticket-custom-fields-changed', aggregateType: 'Ticket', aggregateId: toBinary(id), aggregateVersion: 1, payload: { ticketId: id, changes: [change] }, status: 'PENDING', occurredAt: day(1) });

      expect(await holder.remaining(target({ erased: [id] }))).toBe(2);
      await holder.erase(target({ erased: [id] }));
      expect(await holder.remaining(target({ erased: [id] }))).toBe(0);
    });

    it('loses what identifies a message that had no text', async () => {
      const id = await ticket(1, ANA);
      const mail = await message(id, { type: 'CONTACT', id: ANA }, '', { attachmentIds: [toBinary(ANA)], email: { messageId: '<5@acme>', senderAuthenticated: true, quoteStart: null, truncated: false } });
      const imported = await message(id, { type: 'IMPORTED' }, '', { externalId: 'zendesk:9', knownMessageIds: ['<6@acme>'] });
      await db.connection.collection('tickets').updateOne({ _id: toBinary(id) }, { $set: { contactId: toBinary(EVA), erasedAt: AT } }); // only its messages are left
      expect(await holder.remaining(target({ erased: [id] }))).toBe(2);
      await holder.erase(target({ erased: [id] }));
      for (const messageId of [mail, imported]) {
        const doc = await row('messages', messageId);
        expect(doc).toMatchObject({ version: 2, attachmentIds: [] });
        for (const field of ['email', 'externalId', 'knownMessageIds']) expect(doc).not.toHaveProperty(field);
      }
      expect(await holder.remaining(target({ erased: [id] }))).toBe(0);
    });

    it('waits for a common reply that is still being prepared, so that nobody gets it empty', async () => {
      const id = await ticket(1, ANA);
      const preparing = await insert('common_replies', {
        version: 1, productId: toBinary(PRODUCT), ownerTeamId: toBinary(TEAM), group: { kind: 'RELATED', id: toBinary(id) }, sourceTicketId: toBinary(id), authorId: toBinary(AGENT), attachmentIds: [],
        tickets: [], status: 'PREPARING', requestedAt: day(1), pii: { body: 'It works again' },
      });
      await holder.erase(target({ erased: [id] }));
      expect(await row('common_replies', preparing)).toMatchObject({ version: 1, pii: { body: 'It works again' } });
      expect(await holder.remaining(target({ erased: [id] }))).toBe(1);
      await db.connection.collection('common_replies').updateOne({ _id: toBinary(preparing) }, { $set: { status: 'RELEASED' } });
      await holder.erase(target({ erased: [id] }));
      expect(await row('common_replies', preparing)).toMatchObject({ pii: { body: '' } });
      expect(await holder.remaining(target({ erased: [id] }))).toBe(0);
    });

    it('sends nothing that was still waiting to leave', async () => {
      const id = await ticket(1, ANA);
      const waiting = await message(id, { type: 'AGENT', id: AGENT }, 'Hello Ana', { reply: { productId: toBinary(PRODUCT), status: 'SCHEDULED', sendAt: day(40), sentAt: null } });
      await holder.erase(target({ erased: [id] }));
      expect(await row('messages', waiting)).toMatchObject({ reply: { status: 'CANCELLED' } });
    });

    it.each([
      ['open', { statusCategory: 'OPEN' }],
      ['in triage', { state: 'PENDING_TRIAGE', statusCategory: null }],
    ])('is left whole when somebody has it %s again, and says so', async (_name, over) => {
      const id = await ticket(1, ANA, over);
      await message(id, { type: 'CONTACT', id: ANA }, 'It fails again');
      const attached = await file(id, null);
      const before = await everything();
      await holder.erase(target({ erased: [id] }));
      expect(await everything()).toBe(before);
      expect(await bytesOf(attached)).toBe(true);
      expect(await holder.remaining(target({ erased: [id] }))).toBeGreaterThan(0);
    });

    it.each([
      ['open', { statusCategory: 'OPEN', solvedAt: null }, { state: 'PRODUCT', statusCategory: 'CLOSED', discard: null }],
      ['in triage', { state: 'PENDING_TRIAGE', statusCategory: null, statusId: null, productId: null, ownerTeamId: null }, { state: 'DISCARDED', statusCategory: null, discard: { reason: 'NOT_SUPPORT', discardedAt: AT, previous: null } }],
    ])('is erased and closed when a backup brought it back %s', async (_name, over, expected) => {
      const id = await ticket(1, ANA, over);
      await message(id, { type: 'CONTACT', id: ANA }, 'It fails');
      await holder.erase(target({ erased: [id], restored: true }));
      expect(await everything()).not.toMatch(HERS);
      const { statusId, ...doc } = await row('tickets', id);
      expect(doc).toMatchObject({ ...expected, version: 4, erasedAt: AT, sla: null, slaDueKey: NO_SLA_DUE, slaBreachAt: null, statusChangedAt: AT, retentionStartsAt: AT });
      expect(statusId === null ? null : fromBinary(statusId as never)).toBe(expected.state === 'PRODUCT' ? CLOSED : null);
      expect(await holder.remaining(target({ erased: [id], restored: true }))).toBe(0);
    });

    it('keeps its status and its times when a backup brought it back solved', async () => {
      const id = await ticket(1, ANA);
      await holder.erase(target({ erased: [id], restored: true }));
      expect(await row('tickets', id)).toMatchObject({ statusCategory: 'SOLVED', solvedAt: day(4), sla: { resolution: { elapsedMinutes: 12 } }, erasedAt: AT });
    });

    it('is not touched when it is of another organization', async () => {
      const id = await ticket(1, ANA, {}, OTHER_TENANT_ID);
      await holder.erase(target({ erased: [id] }));
      expect(await row('tickets', id)).toMatchObject({ version: 3, contact: { pii: { displayName: 'Ana Perez' } } });
      expect(await inTenant(OTHER_TENANT_ID, () => holder.remaining(target({ erased: [id] })))).toBeGreaterThan(0);
    });
  });

  describe('a ticket of somebody else', () => {
    it('loses what they wrote, with its files, and their addresses, and nothing else', async () => {
      const id = await ticket(1, EVA, { pii: { subject: 'Printer', originalSubject: 'Printer', excerpt: 'It does not print', systemContext: null, customFieldTexts: [] }, customFields: [] });
      const first = await message(id, { type: 'CONTACT', id: EVA }, 'It does not print');
      const hers = await message(id, { type: 'CONTACT', id: ANA }, 'I am Ana Perez', { createdAt: day(2), email: { messageId: '<3@acme>', senderAuthenticated: true, quoteStart: null, truncated: false } });
      const answer = await message(id, { type: 'AGENT', id: AGENT }, 'Try now', { createdAt: day(3), pii: { body: 'Try now', copyAdd: ['ana@acme.test', 'bob@other.test'], deliveredCc: ['ana@acme.test'], copyRemove: [] } });
      const [attached, other] = [await file(id, hers), await file(id, first, { pii: { filename: 'printer.pdf' } })];
      await db.connection.collection('email_conversations').insertOne({ _id: toBinary(id) as never, tenantId: toBinary(TEST_TENANT_ID), version: 1, senderAuthenticated: true, threads: [], pii: { participants: ['ana@acme.test', 'bob@other.test'], awaitingFirstReply: ['ana@acme.test'] } });
      const joined = await insert('ticket_activity', { ticketId: toBinary(id), eventId: toBinary(idOf('e', 3)), type: 'TICKET_REOPENED', occurredAt: day(2), actor: { type: 'CONTACT', id: ANA }, escalationId: null, facts: {} });
      const obtained = (n: number, attachmentId: string, fileName: string) =>
        insert('ticket_activity', { ticketId: toBinary(id), eventId: toBinary(idOf('e', n)), type: 'ATTACHMENT_OBTAINED', occurredAt: day(2), actor: { type: 'AGENT', id: AGENT }, escalationId: null, facts: { attachmentId, fileName } });
      const [hersObtained, otherObtained] = [await obtained(4, attached, 'ana.pdf'), await obtained(5, other, 'printer.pdf')];
      const told = await insert('outbox', { type: 'ticketing.attachment-obtained', aggregateType: 'Ticket', aggregateId: toBinary(id), aggregateVersion: 1, payload: { ticketId: id, attachmentId: attached, fileName: 'ana.pdf' }, status: 'PUBLISHED', occurredAt: day(2) });

      await holder.erase(target({ inCopy: [id] }));

      expect(await everything()).not.toMatch(HERS);
      expect(await row('messages', hers)).toMatchObject({ pii: { body: '' }, attachmentIds: [], version: 2 });
      expect(erasedAuthor(await row('messages', hers))).toBe('00000000-0000-7000-8000-000000000000');
      expect(await row('messages', first)).toMatchObject({ pii: { body: 'It does not print' }, version: 1 });
      expect(await row('messages', answer)).toMatchObject({ pii: { body: 'Try now', copyAdd: ['bob@other.test'], deliveredCc: [] } });
      expect(await row('email_conversations', id)).toMatchObject({ pii: { participants: ['bob@other.test'], awaitingFirstReply: [] } });
      expect(await row('ticket_activity', joined)).toMatchObject({ actor: { type: 'CONTACT', id: '00000000-0000-7000-8000-000000000000' } });
      expect((await row('ticket_activity', hersObtained)).facts).toEqual({ attachmentId: attached, fileName: '—' });
      expect((await row('ticket_activity', otherObtained)).facts).toEqual({ attachmentId: other, fileName: 'printer.pdf' });
      expect((await row('outbox', told)).payload).toMatchObject({ attachmentId: attached, fileName: '—' });
      expect(await row('tickets', id)).toMatchObject({ contact: { pii: { displayName: 'Eva', email: 'eva@other.test' } }, pii: { subject: 'Printer', excerpt: 'It does not print' } });
      expect(await row('tickets', id)).not.toHaveProperty('erasedAt');
      expect([await bytesOf(attached), await bytesOf(other)]).toEqual([false, true]);
      expect(await db.connection.collection('attachments').countDocuments()).toBe(1);
    });

    it('leaves for the next run what they write while it is being erased, so that its file is not forgotten', async () => {
      const id = await ticket(1, EVA, { statusCategory: 'OPEN' });
      await file(id, await message(id, { type: 'CONTACT', id: ANA }, 'I am Ana'));
      const late: string[] = [];
      const erasing = vi.spyOn(store, 'delete').mockImplementationOnce(async () => {
        late.push(await file(id, await message(id, { type: 'CONTACT', id: ANA }, 'Ana again', { createdAt: day(2) })));
      });
      const reach = target({ inCopy: [id] });
      await holder.erase(reach);
      erasing.mockRestore();
      expect(late).toHaveLength(1);
      expect(await holder.remaining(reach)).toBe(1);
      await holder.erase(reach);
      expect(await Promise.all(late.map(bytesOf))).toEqual([false]);
      expect(await db.connection.collection('attachments').countDocuments()).toBe(0);
      expect(await holder.remaining(reach)).toBe(0);
    });

    it('loses its excerpt when it was theirs', async () => {
      const id = await ticket(1, EVA, { statusCategory: 'OPEN', pii: { subject: 'Printer', originalSubject: null, excerpt: 'I am Ana', systemContext: null, customFieldTexts: [] }, customFields: [] });
      await message(id, { type: 'CONTACT', id: ANA }, 'I am Ana');
      await message(id, { type: 'CONTACT', id: EVA }, 'So am I', { createdAt: day(2) });
      await holder.erase(target({ inCopy: [id] }));
      expect(await row('tickets', id)).toMatchObject({ version: 4, pii: { subject: 'Printer', excerpt: '' } });
      expect(await everything()).not.toMatch(HERS);
    });
  });

  it('empties the texts of others that the officer chose, whoever wrote them, and leaves their files', async () => {
    const id = await ticket(1, EVA, { statusCategory: 'OPEN', pii: { subject: 'Printer', originalSubject: null, excerpt: 'Ana Perez has it', systemContext: null, customFieldTexts: [] }, customFields: [] });
    const first = await message(id, { type: 'CONTACT', id: EVA }, 'Ana Perez has it', { email: { messageId: '<4@other>', senderAuthenticated: true, quoteStart: 9, truncated: false, signatureStart: 12 } });
    const note = await message(id, { type: 'AGENT', id: AGENT }, 'Ask Ana Perez', { visibility: 'INTERNAL', createdAt: day(2), bodyFormat: 'MARKDOWN', pii: { body: 'Ask Ana Perez', markdown: 'Ask **Ana Perez**' } });
    const other = await message(id, { type: 'AGENT', id: AGENT }, 'Hello Eva', { createdAt: day(3) });
    const attached = await file(id, first, { pii: { filename: 'printer.pdf' } });
    const chosen = target({ inCopy: [id], texts: [first, note] });
    expect(await holder.remaining(chosen)).toBe(2);

    await holder.erase(chosen);

    expect(await row('messages', first)).toMatchObject({ version: 2, pii: { body: '' }, email: { messageId: '<4@other>', quoteStart: null } }); // the same mail does not come in again
    expect(await everything()).not.toMatch(HERS);
    expect(erasedAuthor(await row('messages', first))).toBe(EVA); // it is still hers, without a word
    expect(await row('messages', note)).toMatchObject({ version: 2, pii: { body: '' } });
    expect(await row('messages', other)).toMatchObject({ version: 1, pii: { body: 'Hello Eva' } });
    expect(await row('tickets', id)).toMatchObject({ version: 4, pii: { subject: 'Printer', excerpt: '' } });
    expect(await bytesOf(attached)).toBe(true);
    expect(await holder.remaining(chosen)).toBe(0);
    await holder.erase(chosen);
    expect(await row('tickets', id)).toMatchObject({ version: 4 });
    expect(await row('messages', first)).toMatchObject({ version: 2 });
  });

  it('empties the subject that the officer chose, and who an imported message was of; the rest of the ticket stays', async () => {
    const id = await ticket(1, EVA, { pii: { subject: 'About Ana Perez', originalSubject: 'Ana Perez', excerpt: 'Hello', systemContext: null, customFieldTexts: [] } });
    const other = await ticket(2, EVA, { pii: { subject: 'Ana Perez too', originalSubject: null, excerpt: '', systemContext: null, customFieldTexts: [] } });
    await message(id, { type: 'CONTACT', id: EVA }, 'Hello');
    const imported = await message(id, { type: 'IMPORTED' }, '', { createdAt: day(2), pii: { body: 'The same happens to me', authorName: 'Ana Perez' } });
    const chosen = target({ inCopy: [id, other], texts: [id, imported] });
    expect(await holder.remaining(chosen)).toBe(2);

    await holder.erase(chosen);

    expect(await row('tickets', id)).toMatchObject({ version: 4, statusCategory: 'SOLVED', pii: { subject: null, originalSubject: null, excerpt: 'Hello' } });
    expect((await row('tickets', id)).erasedAt).toBeUndefined();
    expect((await row('messages', imported)).pii).toEqual({ body: '' });
    expect((await row('tickets', other)).pii).toMatchObject({ subject: 'Ana Perez too' }); // not chosen
    expect(await holder.remaining(chosen)).toBe(0);
    await holder.erase(chosen);
    expect((await row('tickets', id)).version).toBe(4);
  });

  it('erases the files they were about to send', async () => {
    const pending = await file(null, null, { uploaderType: 'CONTACT', uploadedBy: toBinary(ANA) });
    const other = await file(null, null, { uploaderType: 'CONTACT', uploadedBy: toBinary(EVA) });
    await holder.erase(target({}));
    expect([await bytesOf(pending), await bytesOf(other)]).toEqual([false, true]);
    expect(await db.connection.collection('attachments').countDocuments()).toBe(1);
  });

  it('leaves whole the ticket that is kept, does not look for the person in it, and freezes it (ADR-0191 §5)', async () => {
    const [kept, frozen] = [await ticket(1, ANA), await ticket(2, ANA)];
    await message(kept, { type: 'CONTACT', id: ANA }, 'I am Ana');
    await file(kept, null);
    await db.connection.collection('tickets').updateOne({ number: 'IBU-2' }, { $set: { frozenAt: new Date('2027-01-02T10:00:00.000Z') } });
    const before = await row('tickets', kept);
    const reach = target({ kept: [kept, frozen] });
    expect(await holder.remaining(reach)).toBe(1); // somebody could still read it
    await holder.erase(reach);
    expect(await row('tickets', kept)).toEqual({ ...before, frozenAt: AT, version: (before.version as number) + 1 });
    expect((await row('tickets', frozen)).frozenAt).toEqual(new Date('2027-01-02T10:00:00.000Z'));
    expect(await db.connection.collection('messages').countDocuments({ 'pii.body': 'I am Ana' })).toBe(1);
    expect(await db.connection.collection('attachments').countDocuments()).toBe(1);
    expect(await holder.remaining(reach)).toBe(0);
    const after = await everything();
    await holder.erase(reach); // again: nothing
    expect(await everything()).toBe(after);
  });

  it('says how much is left of the person, and nothing once it is done; said again, it changes nothing', async () => {
    const [mine, theirs, forgotten] = [await ticket(1, ANA), await ticket(2, EVA), await ticket(3, ANA)];
    await message(mine, { type: 'AGENT', id: AGENT }, 'Hello Ana');
    await file(mine, null);
    await message(theirs, { type: 'CONTACT', id: ANA }, 'Me too');
    const reach = target({ erased: [mine], inCopy: [theirs] });
    expect(await holder.remaining(reach)).toBeGreaterThan(3);
    await holder.erase(reach);
    expect(await holder.remaining(reach)).toBe(1); // the ticket nobody counted: opened after the erasure started
    await holder.erase({ ...reach, erased: [mine, forgotten] });
    expect(await holder.remaining(reach)).toBe(0);

    const before = await everything();
    await holder.erase({ ...reach, erased: [mine, forgotten], at: new Date('2027-03-01T00:00:00.000Z') });
    expect(await everything()).toBe(before);
  });
});
