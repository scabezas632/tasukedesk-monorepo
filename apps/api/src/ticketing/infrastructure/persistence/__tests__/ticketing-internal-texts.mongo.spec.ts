import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { inTenant, OTHER_TENANT_ID, scoped, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { toBinary } from '../../../../shared/infrastructure/persistence/uuid-binary.js';
import { Some } from '../../../../shared/kernel/result.js';
import type { CustomFieldForm } from '../../../domain/ticket-custom-fields.js';
import { AttachmentSchema } from '../attachment.schema.js';
import type { AttachmentDoc } from '../attachment.schema.js';
import { MessageSchema } from '../message.schema.js';
import type { MessageDoc } from '../message.schema.js';
import { MongoAttachmentRepository } from '../mongo-attachment.repository.js';
import { MongoMessageRepository } from '../mongo-message.repository.js';
import { MongoTicketRepository } from '../mongo-ticket.repository.js';
import { TicketDependencySchema } from '../ticket-dependency.schema.js';
import type { TicketDependencyDoc } from '../ticket-dependency.schema.js';
import { TicketSchema } from '../ticket.schema.js';
import type { TicketDoc } from '../ticket.schema.js';
import { TicketingInternalTexts } from '../ticketing-internal-texts.js';

const idOf = (kind: string, n: number): string => `00000000-0000-7000-8000-${kind}${String(n).padStart(12 - kind.length, '0')}`;
const [ANA, AGENT, PRODUCT, TAG_A, TAG_B] = [idOf('c', 1), idOf('c', 3), idOf('c', 4), idOf('c', 6), idOf('c', 7)];
const [SEEN, HIDDEN] = [idOf('f', 1), idOf('f', 2)];
const entry = (fieldId: string, label: string, visibleToCustomer: boolean) => ({ fieldId, key: label.toLowerCase(), type: 'TEXT', fill: 'MANUAL', rule: 'OPTIONAL', visibleToCustomer, definition: { label, help: null, type: 'TEXT', options: [] } });
const FORM = { fields: [entry(SEEN, 'Order', true), entry(HIDDEN, 'Margin', false)] } as unknown as CustomFieldForm;

describe('TicketingInternalTexts', () => {
  let db: TestDatabase;
  let texts: TicketingInternalTexts;
  let next = 100;

  beforeAll(async () => {
    db = await openTestDatabase();
    const tickets = db.connection.model<TicketDoc>('Ticket', TicketSchema);
    const messages = db.connection.model<MessageDoc>('Message', MessageSchema);
    const attachments = db.connection.model<AttachmentDoc>('Attachment', AttachmentSchema);
    const dependencies = db.connection.model<TicketDependencyDoc>('TicketDependency', TicketDependencySchema);
    texts = new TicketingInternalTexts({
      dependencies: scoped(dependencies),
      ticketRepository: new MongoTicketRepository(scoped(tickets), undefined as never),
      messageRepository: new MongoMessageRepository(scoped(messages), undefined as never),
      attachments: new MongoAttachmentRepository(scoped(attachments)),
      forms: { formOf: () => Promise.resolve(FORM) },
      tagCatalogs: { findByProduct: () => Promise.resolve(Some({ toSnapshot: () => ({ tags: [{ id: TAG_A, name: 'VIP' }, { id: TAG_B, name: 'Risk' }] }) }) as never) },
    });
  });
  beforeEach(async () => {
    await Promise.all(['tickets', 'messages', 'ticket_dependencies'].map((name) => db.connection.collection(name).deleteMany({})));
  });
  afterAll(async () => {
    await db.close();
  });

  const insert = async (collection: string, doc: Record<string, unknown>): Promise<void> => {
    await db.connection.collection(collection).insertOne({ tenantId: toBinary(TEST_TENANT_ID), ...doc });
  };
  const ticket = async (n: number, over: Record<string, unknown> = {}): Promise<string> => {
    const id = idOf('a', n);
    const at = new Date(Date.UTC(2027, 0, n));
    await insert('tickets', {
      _id: toBinary(id), version: 1, number: `IBU-${n}`, productId: toBinary(PRODUCT), ownerTeamId: toBinary(AGENT), assigneeId: null, state: 'PRODUCT', statusId: toBinary(AGENT), statusCategory: 'OPEN', workflowVersion: 1, discard: null,
      priority: 'MEDIUM', topicId: null, source: 'WIDGET', externalId: null, contactId: toBinary(ANA), contact: { companyId: null, pii: { displayName: 'Ana', email: 'ana@person.test' } }, createdAt: at, firstResponseAt: null, lastMessageAt: at, messageCount: 1, origin: null, sla: null,
      pii: { subject: 'Same', originalSubject: 'Same', excerpt: 'x' }, ...over,
    });
    return id;
  };
  const message = async (ticketId: string, body: string, visibility = 'INTERNAL'): Promise<void> => {
    next += 1;
    await insert('messages', { _id: toBinary(idOf('b', next)), version: 1, ticketId: toBinary(ticketId), author: { type: 'AGENT', id: toBinary(AGENT) }, visibility, createdAt: new Date(Date.UTC(2027, 0, 1, 0, next)), reply: null, pii: { body } });
  };

  it('tells the officer every internal text, and counts exactly those', async () => {
    const t = await ticket(1, {
      pii: { subject: 'Working', originalSubject: 'Mine', excerpt: 'x' },
      tagIds: [toBinary(TAG_A), toBinary(TAG_B)],
      customFields: [
        { fieldId: toBinary(SEEN), key: 'order', type: 'TEXT', fill: 'MANUAL', value: 'public order' },
        { fieldId: toBinary(HIDDEN), key: 'margin', type: 'TEXT', fill: 'MANUAL', value: '30%' },
      ],
    });
    await message(t, 'a note');
    await message(t, 'public answer', 'PUBLIC');
    const request = await ticket(2);
    await insert('ticket_dependencies', { _id: toBinary(idOf('d', 1)), originTicketId: toBinary(t), dependentTicketId: toBinary(request) });
    await message(request, 'please check', 'PUBLIC');
    await message(request, 'request note');
    const plain = await ticket(3);

    const found = await texts.textsOf(t);
    expect(found).toEqual([
      { kind: 'SUBJECT', label: null, writtenAt: null, text: 'Working' },
      { kind: 'FIELD', label: 'Margin', writtenAt: null, text: '30%' },
      { kind: 'TAGS', label: null, writtenAt: null, text: 'VIP, Risk' },
      { kind: 'NOTE', label: null, writtenAt: expect.any(Date), text: 'a note' },
      { kind: 'REQUEST', label: null, writtenAt: expect.any(Date), text: 'please check' },
      { kind: 'REQUEST', label: null, writtenAt: expect.any(Date), text: 'request note' },
    ]);
    expect(await texts.countOf([t, plain])).toEqual(new Map([[t, found.length]]));
    expect(await inTenant(OTHER_TENANT_ID, () => texts.textsOf(t))).toEqual([]);
    expect(await inTenant(OTHER_TENANT_ID, () => texts.countOf([t]))).toEqual(new Map());
  });

  it('says nothing of an erased ticket', async () => {
    const t = await ticket(1, { erasedAt: new Date() });
    await message(t, 'a note');
    expect(await texts.textsOf(t)).toEqual([]);
    expect(await texts.countOf([t])).toEqual(new Map());
  });
});
