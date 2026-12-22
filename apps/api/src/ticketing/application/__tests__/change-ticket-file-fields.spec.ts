import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { aCustomField, FakeCustomFieldFormDirectory, FakeStatusDirectory } from '../../../../test/fakes/fake-ticketing-ports.js';
import { InMemoryAttachmentRepository } from '../../../../test/in-memory/in-memory-attachment.repository.js';
import { InMemoryMessageRepository } from '../../../../test/in-memory/in-memory-message.repository.js';
import { InMemoryTicketRepository } from '../../../../test/in-memory/in-memory-ticket.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { StatusCategory } from '../../../shared/kernel/status-category.js';
import { Attachment, AttachmentLimits, AttachmentState, ScanStatus } from '../../domain/attachment.js';
import type { AttachmentLimitsConfig, StoredAttachmentSnapshot } from '../../domain/attachment.js';
import type { AttachmentType } from '../../domain/attachment-type.js';
import { Message } from '../../domain/message.js';
import { Ticket } from '../../domain/ticket.js';
import { TicketNumber } from '../../domain/ticket-number.js';
import {
  AttachmentNotAvailableError,
  AttachmentNotFoundError,
  AttachmentTooLargeError,
  CustomFieldInvalidError,
  CustomFieldNotAvailableError,
  CustomFieldsNotEditableError,
  TooManyAttachmentsError,
} from '../../domain/ticketing.errors.js';
import { ChangeMyTicketCustomFields, ChangeTicketCustomFields } from '../change-ticket-custom-fields.js';
import { TicketAccessPolicy } from '../ticket-access.policy.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const TEAM = '00000000-0000-7000-8000-0000000000b1';
const STATUS = '00000000-0000-7000-8000-0000000000c1';
const SOLVED = '00000000-0000-7000-8000-0000000000c2';
const JANE = '00000000-0000-7000-8000-0000000000c9';
const JOHN = '00000000-0000-7000-8000-0000000000ca';
const ADA = '00000000-0000-7000-8000-0000000000e1';
const INVOICE = '00000000-0000-7000-8000-0000000000f1';
const PLANS = '00000000-0000-7000-8000-0000000000f2';
const HIDDEN = '00000000-0000-7000-8000-0000000000f3';
const PROJECT = '00000000-0000-7000-8000-0000000000f4';
const MIB = 1024 * 1024;

const agent: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADA, tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'AGENT' }], teamIds: [TEAM] };
const customer = (contactId = JANE): ActorRef => ({ type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId, productId: PRODUCT, companyScope: false });

/** ADR-0143 §3-§4, §7-§8: a customer or an agent gives a FILE field its full list of files after the ticket was sent. */
describe('changing the files of a FILE custom field (ADR-0143 §7, §8)', () => {
  const clock = new FakeClock(new Date('2026-12-11T12:00:00.000Z'));
  const ids = new FakeIdGenerator();
  const contexts = new DefaultDomainContextFactory(clock, ids);
  let tickets: InMemoryTicketRepository;
  let messages: InMemoryMessageRepository;
  let attachments: InMemoryAttachmentRepository;
  let statuses: FakeStatusDirectory;
  let forms: FakeCustomFieldFormDirectory;
  let limits: AttachmentLimitsConfig;
  let byCustomer: ChangeMyTicketCustomFields;
  let byAgent: ChangeTicketCustomFields;
  let ticketId: string;
  let sequence = 100;

  const store = async (statusId = STATUS): Promise<string> => {
    const opened = expectOk(
      Ticket.open(
        {
          number: expectOk(TicketNumber.of('IBU', (sequence += 1))),
          productId: PRODUCT,
          ownerTeamId: TEAM,
          statusId,
          workflowVersion: 1,
          source: 'WEB',
          topicId: null,
          contactId: JANE,
          contact: { displayName: 'Jane Doe', email: 'jane@acme.example.com', companyId: null },
          firstMessageId: ids.next(),
          firstMessageBody: 'My login fails',
          customFields: [{ fieldId: PROJECT, key: 'project', fill: 'MANUAL', value: 'Las Condes' }],
        },
        contexts.create({ actor: customer() }),
      ),
    );
    expectOk(await tickets.save(Ticket.fromSnapshot({ ...opened.toSnapshot(), version: 0 })));
    tickets.outbox.length = 0;
    return opened.id;
  };
  const wire = (): void => {
    byCustomer = new ChangeMyTicketCustomFields(tickets, statuses, forms, new TicketAccessPolicy(), new InMemoryUnitOfWork(), contexts, undefined, { attachments, limits });
    byAgent = new ChangeTicketCustomFields(tickets, statuses, forms, new TicketAccessPolicy(), new InMemoryUnitOfWork(), contexts, { attachments, limits }, messages);
  };

  beforeEach(async () => {
    tickets = new InMemoryTicketRepository();
    messages = new InMemoryMessageRepository();
    attachments = new InMemoryAttachmentRepository();
    statuses = new FakeStatusDirectory();
    statuses.set(PRODUCT, STATUS, StatusCategory.OPEN);
    statuses.set(PRODUCT, SOLVED, StatusCategory.SOLVED);
    forms = new FakeCustomFieldFormDirectory();
    forms.define(PRODUCT, [
      aCustomField({ id: INVOICE, key: 'invoice', type: 'FILE', maxFiles: 2, accepts: ['IMAGE', 'PDF'] }),
      aCustomField({ id: PLANS, key: 'plans', type: 'FILE', maxFiles: 10, defaultRule: 'REQUIRED' }),
      aCustomField({ id: HIDDEN, key: 'secret', type: 'FILE', maxFiles: 2, visibleToCustomer: false }),
      aCustomField({ id: PROJECT, key: 'project' }),
    ]);
    limits = AttachmentLimits.DEFAULTS;
    wire();
    ticketId = await store();
  });

  const pending = async (overrides: { contactId?: string; type?: AttachmentType; size?: number } = {}): Promise<string> => {
    const file = expectOk(
      Attachment.uploadByContact(
        { id: ids.next(), contactId: overrides.contactId ?? JANE, productId: PRODUCT, filename: 'boleta.pdf', type: overrides.type ?? 'pdf', size: overrides.size ?? 1024, sha256: 'a'.repeat(64), scanStatus: ScanStatus.NOT_SCANNED, uploadedAt: clock.now() },
        AttachmentLimits.DEFAULTS,
      ),
    );
    await attachments.add(file);
    return file.id;
  };
  /** A file of a message of the ticket, as opening or replying leaves it: linked to the message, in no field unless `customFieldId`. */
  const inMessage = async (message: Message, overrides: { customFieldId?: string; type?: AttachmentType; derived?: boolean; size?: number } = {}): Promise<string> => {
    expectOk(await messages.save(message));
    const base = expectOk(
      Attachment.uploadByContact(
        { id: ids.next(), contactId: JANE, productId: PRODUCT, filename: 'foto.png', type: overrides.type ?? 'png', size: overrides.size ?? 1024, sha256: 'b'.repeat(64), scanStatus: ScanStatus.CLEAN, uploadedAt: clock.now() },
        AttachmentLimits.DEFAULTS,
      ),
    ).toSnapshot() as StoredAttachmentSnapshot;
    const file = Attachment.fromSnapshot({ ...base, state: AttachmentState.LINKED, ticketId, messageId: message.id, ...(overrides.customFieldId === undefined ? {} : { customFieldId: overrides.customFieldId }), ...(overrides.derived ? { derived: true } : {}) });
    await attachments.add(file);
    return file.id;
  };
  const customerMessage = (): Message => expectOk(Message.customerMessage({ ticketId, productId: PRODUCT, contactId: JANE, body: 'Here is the photo' }, contexts.create({ actor: customer() })));
  const internalNote = (): Message => expectOk(Message.internalNote({ ticketId, productId: PRODUCT, agentId: ADA, body: 'Internal' }, contexts.create({ actor: agent })));
  const agentReply = (): Message => Message.fromSnapshot({ ...customerMessage().toSnapshot(), author: { type: 'AGENT', id: ADA } });
  const rowOf = (id: string) => attachments.snapshots().find((row) => row.id === id);
  const valueOf = async (key: string) => (await tickets.findById(ticketId)).unwrap().customFields.find((value) => value.key === key)?.value;
  const nothingWritten = (before: readonly string[]): void => {
    expect(tickets.outbox).toEqual([]);
    expect(attachments.snapshots().map((row) => [row.id, row.state, row.customFieldId ?? null])).toEqual(before.length === 0 ? [] : before.map((id) => [id, rowOf(id)?.state, rowOf(id)?.customFieldId ?? null]));
  };

  describe('the customer', () => {
    it('adds pending uploads: linked to the ticket and the field with no message, one event with ids only and the contact as actor, no reply and no status change', async () => {
      const [pdf, png] = [await pending(), await pending({ type: 'png' })];
      const done = expectOk(await byCustomer.execute({ actor: customer(), ticketId, values: { invoice: [pdf, png.toUpperCase()] }, correlationId: 'corr-1' }));
      expect(done.changed).toBe(true);
      expect(await valueOf('invoice')).toEqual([pdf, png]);
      expect(done.customFields.find((value) => value.key === 'invoice')?.value).toEqual([pdf, png]);
      expect(rowOf(pdf)).toMatchObject({ state: AttachmentState.LINKED, ticketId, messageId: null, customFieldId: INVOICE });
      expect(rowOf(png)).toMatchObject({ state: AttachmentState.LINKED, ticketId, messageId: null, customFieldId: INVOICE });
      expect(messages.stored()).toEqual([]); // not a message: no reply, no reopening
      expect((await tickets.findById(ticketId)).unwrap().ticketState).toMatchObject({ type: 'PRODUCT', statusId: STATUS });
      expect(tickets.outbox.map((e) => [e.type, e.actor, e.correlationId])).toEqual([['ticketing.ticket-custom-fields-changed', { type: 'CONTACT', id: JANE }, 'corr-1']]);
      expect(tickets.outbox[0]?.payload).toMatchObject({ changes: [{ key: 'invoice', from: null, to: { value: [pdf, png] } }] });
      expect(JSON.stringify(tickets.outbox[0]?.payload)).not.toContain('boleta');
    });

    it('keeps the ids already in the field and takes out the ones that are no longer listed, leaving them linked to their ticket and message', async () => {
      const [first, second] = [await inMessage(customerMessage(), { customFieldId: INVOICE }), await inMessage(customerMessage(), { customFieldId: INVOICE })];
      const mine = await pending();
      const stored = (await tickets.findById(ticketId)).unwrap();
      stored.changeCustomFields([...stored.customFields, { fieldId: INVOICE, key: 'invoice', type: 'FILE', fill: 'MANUAL', value: [first, second] }], StatusCategory.OPEN, contexts.create({ actor: customer() }));
      expectOk(await tickets.save(stored));
      tickets.outbox.length = 0;
      const done = expectOk(await byCustomer.execute({ actor: customer(), ticketId, values: { invoice: [second, mine] } }));
      expect(done.changed).toBe(true);
      expect(await valueOf('invoice')).toEqual([second, mine]);
      const left = rowOf(first);
      expect(left).toMatchObject({ state: AttachmentState.LINKED, ticketId });
      expect(left?.messageId).not.toBeNull();
      expect(left).not.toHaveProperty('customFieldId');
      expect(rowOf(second)?.customFieldId).toBe(INVOICE);
      expect(rowOf(mine)).toMatchObject({ state: AttachmentState.LINKED, messageId: null, customFieldId: INVOICE });
    });

    it('clears an optional field with null, taking its files out of it', async () => {
      const file = await pending();
      expectOk(await byCustomer.execute({ actor: customer(), ticketId, values: { invoice: [file] } }));
      tickets.outbox.length = 0;
      expectOk(await byCustomer.execute({ actor: customer(), ticketId, values: { invoice: null } }));
      expect(await valueOf('invoice')).toBeUndefined();
      expect(rowOf(file)).toMatchObject({ state: AttachmentState.LINKED, ticketId });
      expect(rowOf(file)).not.toHaveProperty('customFieldId');
      expect(tickets.outbox[0]?.payload).toMatchObject({ changes: [{ key: 'invoice', from: { value: [file] }, to: null }] });
    });

    it('cannot empty a REQUIRED field, but replaces its files in one change', async () => {
      const [a, b] = [await pending(), await pending()];
      expectOk(await byCustomer.execute({ actor: customer(), ticketId, values: { plans: [a] } }));
      expect(expectErr(await byCustomer.execute({ actor: customer(), ticketId, values: { plans: null } }), CustomFieldInvalidError).customFieldErrors).toEqual([{ key: 'plans', reason: 'REQUIRED' }]);
      expect(expectErr(await byCustomer.execute({ actor: customer(), ticketId, values: { plans: [] } }), CustomFieldInvalidError).customFieldErrors).toEqual([{ key: 'plans', reason: 'EMPTY' }]);
      expect(rowOf(a)?.customFieldId).toBe(PLANS);
      expectOk(await byCustomer.execute({ actor: customer(), ticketId, values: { plans: [b] } }));
      expect(await valueOf('plans')).toEqual([b]);
      expect(rowOf(a)).not.toHaveProperty('customFieldId');
      expect(rowOf(b)?.customFieldId).toBe(PLANS);
    });

    it('refuses the upload of another contact as not available, writing nothing', async () => {
      const [mine, johns] = [await pending(), await pending({ contactId: JOHN })];
      expectErr(await byCustomer.execute({ actor: customer(), ticketId, values: { invoice: [mine, johns] } }), AttachmentNotAvailableError);
      nothingWritten([mine, johns]);
      expect(rowOf(mine)).toMatchObject({ state: AttachmentState.PENDING, messageId: null, ticketId: null });
      expect(await valueOf('invoice')).toBeUndefined();
    });

    it('refuses a file that is already linked to a message (not a pending upload) as not available', async () => {
      const linked = await inMessage(customerMessage());
      expectErr(await byCustomer.execute({ actor: customer(), ticketId, values: { invoice: [linked] } }), AttachmentNotAvailableError);
      nothingWritten([linked]);
    });

    it('answers not found for a file that does not exist or an id that is not one', async () => {
      expectErr(await byCustomer.execute({ actor: customer(), ticketId, values: { invoice: [ids.next()] } }), AttachmentNotFoundError);
      expectErr(await byCustomer.execute({ actor: customer(), ticketId, values: { invoice: ['boleta.pdf'] } }), AttachmentNotFoundError);
      expect(tickets.outbox).toEqual([]);
    });

    it('refuses a category the field does not accept with CUSTOM_FIELD_INVALID naming the key, writing nothing', async () => {
      const [pdf, doc] = [await pending(), await pending({ type: 'docx' })];
      expect(expectErr(await byCustomer.execute({ actor: customer(), ticketId, values: { invoice: [pdf, doc] } }), CustomFieldInvalidError).customFieldErrors).toEqual([{ key: 'invoice', reason: 'TYPE' }]);
      nothingWritten([pdf, doc]);
      expect(rowOf(pdf)?.state).toBe(AttachmentState.PENDING);
    });

    it('refuses more files than maxFiles and a repeated file with CUSTOM_FIELD_INVALID', async () => {
      const [a, b, c] = [await pending(), await pending(), await pending()];
      expect(expectErr(await byCustomer.execute({ actor: customer(), ticketId, values: { invoice: [a, b, c] } }), CustomFieldInvalidError).customFieldErrors).toEqual([{ key: 'invoice', reason: 'TOO_LONG' }]);
      expect(expectErr(await byCustomer.execute({ actor: customer(), ticketId, values: { invoice: [a, a.toUpperCase()] } }), CustomFieldInvalidError).customFieldErrors).toEqual([{ key: 'invoice', reason: 'TYPE' }]);
      expect(expectErr(await byCustomer.execute({ actor: customer(), ticketId, values: { invoice: [a], plans: [a] } }), CustomFieldInvalidError).customFieldErrors).toEqual([{ key: 'plans', reason: 'TYPE' }]);
      nothingWritten([a, b, c]);
    });

    it('keeps the files of all the fields within their own quota: too many files and too many bytes', async () => {
      limits = { ...AttachmentLimits.DEFAULTS, maxFieldFiles: 2, maxFieldBytes: 3000 };
      wire();
      const [a, b, c] = [await pending({ size: 1000 }), await pending({ size: 1000 }), await pending({ size: 1000 })];
      expectErr(await byCustomer.execute({ actor: customer(), ticketId, values: { invoice: [a, b], plans: [c] } }), TooManyAttachmentsError);
      const [big, other] = [await pending({ size: 2000 }), await pending({ size: 1500 })];
      expect(expectErr(await byCustomer.execute({ actor: customer(), ticketId, values: { invoice: [big], plans: [other] } }), AttachmentTooLargeError).scope).toBe('FIELDS');
      nothingWritten([a, b, c, big, other]);
    });

    describe('who keeps replacing files (ADR-0163 §8)', () => {
      const give = async (file: string) => byCustomer.execute({ actor: customer(), ticketId, values: { plans: [file] } });

      it('gives four times the quota in all: the ones that left the field stay in the ticket and count', async () => {
        limits = { ...AttachmentLimits.DEFAULTS, maxFieldFiles: 1 };
        wire();
        for (let turn = 0; turn < 4; turn += 1) expectOk(await give(await pending()));
        const last = await valueOf('plans');
        const fifth = await pending();
        tickets.outbox.length = 0;
        expectErr(await give(fifth), TooManyAttachmentsError);
        expect(await valueOf('plans')).toEqual(last);
        expect(rowOf(fifth)?.state).toBe(AttachmentState.PENDING);
        expect(tickets.outbox).toEqual([]);
        expectOk(await byCustomer.execute({ actor: customer(), ticketId, values: { project: 'Vitacura' } })); // the rest of the form goes on
      });

      it('counts their bytes too', async () => {
        limits = { ...AttachmentLimits.DEFAULTS, maxFieldBytes: 1000 };
        wire();
        for (let turn = 0; turn < 4; turn += 1) expectOk(await give(await pending({ size: 900 })));
        expectOk(await give(await pending({ size: 400 }))); // 4000 in all
        expect(expectErr(await give(await pending({ size: 1 })), AttachmentTooLargeError).scope).toBe('FIELDS');
      });

      it('does not count the files of the conversation, and does not limit the agent', async () => {
        limits = { ...AttachmentLimits.DEFAULTS, maxFieldFiles: 1 };
        wire();
        const sent = [];
        for (let turn = 0; turn < 5; turn += 1) sent.push(await inMessage(customerMessage()));
        for (let turn = 0; turn < 4; turn += 1) expectOk(await give(await pending()));
        expectErr(await give(await pending()), TooManyAttachmentsError);
        expectOk(await byAgent.execute({ actor: agent, ticketId, values: { plans: [sent[0] as string] } }));
        expect(await valueOf('plans')).toEqual([sent[0]]);
      });
    });

    it('is not a way past a closed ticket or a field the customer does not see', async () => {
      const file = await pending();
      expect(expectErr(await byCustomer.execute({ actor: customer(), ticketId, values: { secret: [file] } }), CustomFieldNotAvailableError).customFieldErrors).toEqual([{ key: 'secret', reason: 'NOT_AVAILABLE' }]);
      const solved = await store(SOLVED);
      expectErr(await byCustomer.execute({ actor: customer(), ticketId: solved, values: { invoice: [file] } }), CustomFieldsNotEditableError);
      nothingWritten([file]);
    });
  });

  describe('the agent', () => {
    it('assigns a file of a public message the customer wrote, keeping it in its message, with one event for the agent', async () => {
      const file = await inMessage(customerMessage());
      const done = expectOk(await byAgent.execute({ actor: agent, ticketId, values: { invoice: [file] }, correlationId: 'corr-2' }));
      expect(done.changed).toBe(true);
      expect(await valueOf('invoice')).toEqual([file]);
      expect(rowOf(file)).toMatchObject({ state: AttachmentState.LINKED, customFieldId: INVOICE });
      expect(rowOf(file)?.messageId).not.toBeNull();
      expect(tickets.outbox.map((e) => [e.type, e.actor, e.correlationId])).toEqual([['ticketing.ticket-custom-fields-changed', { type: 'AGENT', id: ADA }, 'corr-2']]);
    });

    it.each<[string, () => Promise<string>]>([
      ['an internal note (golden rule 2)', async () => inMessage(internalNote())],
      ['an agent reply', async () => inMessage(agentReply())],
      ['a file in another field already', async () => inMessage(customerMessage(), { customFieldId: PLANS })],
      ['a derived file', async () => inMessage(customerMessage(), { derived: true })],
      ['an agent upload with no message', async () => {
        const base = expectOk(Attachment.upload({ id: ids.next(), ticketId, agentId: ADA, filename: 'x.png', type: 'png', size: 10, sha256: 'c'.repeat(64), scanStatus: ScanStatus.CLEAN, uploadedAt: clock.now() }, AttachmentLimits.DEFAULTS));
        await attachments.add(base);
        return base.id;
      }],
      ['a pending upload of the customer', pending],
    ])('never assigns %s: not available, writing nothing', async (_, make) => {
      const file = await make();
      expectErr(await byAgent.execute({ actor: agent, ticketId, values: { invoice: [file] } }), AttachmentNotAvailableError);
      nothingWritten([file]);
      expect(await valueOf('invoice')).toBeUndefined();
    });

    it('never assigns a file of a message that is not in the ticket conversation (an escalation dialogue message reachable by id), writing nothing', async () => {
      const base = expectOk(Attachment.uploadByContact({ id: ids.next(), contactId: JANE, productId: PRODUCT, filename: 'dialogo.png', type: 'png', size: 10, sha256: 'd'.repeat(64), scanStatus: ScanStatus.CLEAN, uploadedAt: clock.now() }, AttachmentLimits.DEFAULTS)).toSnapshot() as StoredAttachmentSnapshot;
      const file = Attachment.fromSnapshot({ ...base, state: AttachmentState.LINKED, ticketId, messageId: ids.next() }); // a message id no conversation message has
      await attachments.add(file);
      expectErr(await byAgent.execute({ actor: agent, ticketId, values: { invoice: [file.id] } }), AttachmentNotAvailableError);
      nothingWritten([file.id]);
      expect(await valueOf('invoice')).toBeUndefined();
    });

    it('refuses the same conversation file in two fields in one change with CUSTOM_FIELD_INVALID, writing nothing', async () => {
      const file = await inMessage(customerMessage());
      expect(expectErr(await byAgent.execute({ actor: agent, ticketId, values: { invoice: [file], plans: [file] } }), CustomFieldInvalidError).customFieldErrors).toEqual([{ key: 'plans', reason: 'TYPE' }]);
      nothingWritten([file]);
      expect(await valueOf('invoice')).toBeUndefined();
      expect(await valueOf('plans')).toBeUndefined();
      expect(rowOf(file)).not.toHaveProperty('customFieldId');
    });

    it('never assigns a file of another ticket', async () => {
      const other = await store();
      const file = await inMessage(customerMessage());
      expectErr(await byAgent.execute({ actor: agent, ticketId: other, values: { invoice: [file] } }), AttachmentNotAvailableError);
      expect(rowOf(file)).not.toHaveProperty('customFieldId');
    });

    it('never assigns an expired file', async () => {
      const file = await inMessage(customerMessage());
      expect(await attachments.claimForExpiry(file)).toBe(true);
      expect(await attachments.markExpired(file, clock.now())).toBe(true);
      expectErr(await byAgent.execute({ actor: agent, ticketId, values: { invoice: [file] } }), AttachmentNotAvailableError);
      expect(rowOf(file)).not.toHaveProperty('customFieldId');
    });

    it('answers not found for a file that does not exist', async () => {
      expectErr(await byAgent.execute({ actor: agent, ticketId, values: { invoice: [ids.next()] } }), AttachmentNotFoundError);
    });

    it('removes a file from the field, which stays in its message; it can then give it to another field', async () => {
      const file = await inMessage(customerMessage());
      expectOk(await byAgent.execute({ actor: agent, ticketId, values: { invoice: [file] } }));
      tickets.outbox.length = 0;
      expectOk(await byAgent.execute({ actor: agent, ticketId, values: { invoice: null } }));
      expect(await valueOf('invoice')).toBeUndefined();
      expect(rowOf(file)).not.toHaveProperty('customFieldId');
      expect(rowOf(file)?.messageId).not.toBeNull();
      expectOk(await byAgent.execute({ actor: agent, ticketId, values: { plans: [file] } }));
      expect(rowOf(file)?.customFieldId).toBe(PLANS);
    });

    it('applies the categories, maxFiles and quota of the field', async () => {
      const [pdf, doc] = [await inMessage(customerMessage(), { type: 'pdf' }), await inMessage(customerMessage(), { type: 'docx' })];
      expect(expectErr(await byAgent.execute({ actor: agent, ticketId, values: { invoice: [pdf, doc] } }), CustomFieldInvalidError).customFieldErrors).toEqual([{ key: 'invoice', reason: 'TYPE' }]);
      const [x, y, z] = [await inMessage(customerMessage(), { type: 'png' }), await inMessage(customerMessage(), { type: 'png' }), await inMessage(customerMessage(), { type: 'png' })];
      expect(expectErr(await byAgent.execute({ actor: agent, ticketId, values: { invoice: [x, y, z] } }), CustomFieldInvalidError).customFieldErrors).toEqual([{ key: 'invoice', reason: 'TOO_LONG' }]);
      limits = { ...AttachmentLimits.DEFAULTS, maxFieldBytes: 1500 };
      wire();
      expect(expectErr(await byAgent.execute({ actor: agent, ticketId, values: { invoice: [x, y] } }), AttachmentTooLargeError).scope).toBe('FIELDS');
      nothingWritten([pdf, doc, x, y, z]);
      expect(MIB).toBeGreaterThan(0);
    });
  });

  it('still changes a non-FILE field as the customer and as an agent, writing no row', async () => {
    expect(expectOk(await byCustomer.execute({ actor: customer(), ticketId, values: { project: 'Maipú' } })).changed).toBe(true);
    expect(expectOk(await byAgent.execute({ actor: agent, ticketId, values: { project: 'Ñuñoa' } })).changed).toBe(true);
    expect(await valueOf('project')).toBe('Ñuñoa');
    expect(attachments.snapshots()).toEqual([]);
  });
});
