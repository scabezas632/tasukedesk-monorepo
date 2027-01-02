import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { aCustomField, FakeAliasDirectory, FakeBulletinDirectory, FakeContactDirectory, FakeCustomFieldFormDirectory, FakeProductIntakeDirectory, FakeTopicDirectory, FakeWidgetOriginDirectory, slaKeeper } from '../../../../test/fakes/fake-ticketing-ports.js';
import { InMemoryAttachmentRepository } from '../../../../test/in-memory/in-memory-attachment.repository.js';
import { InMemoryMessageRepository } from '../../../../test/in-memory/in-memory-message.repository.js';
import { InMemoryTicketNumberSequence } from '../../../../test/in-memory/in-memory-ticket-number-sequence.js';
import { InMemoryTicketRepository } from '../../../../test/in-memory/in-memory-ticket.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { Attachment, AttachmentLimits, AttachmentState, ScanStatus } from '../../domain/attachment.js';
import type { AttachmentType } from '../../domain/attachment-type.js';
import {
  AttachmentNotAvailableError,
  AttachmentNotFoundError,
  AttachmentTooLargeError,
  AttachmentUploadNotAllowedError,
  CustomFieldInvalidError,
  TooManyAttachmentsError,
} from '../../domain/ticketing.errors.js';
import { OpenTicket } from '../open-ticket.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000bb';
const TEAM = '00000000-0000-7000-8000-0000000000b1';
const NEW_STATUS = '00000000-0000-7000-8000-0000000000c1';
const JANE = '00000000-0000-7000-8000-0000000000c9';
const JOHN = '00000000-0000-7000-8000-0000000000ca';
const KEY = '00000000-0000-7000-8000-0000000000a9';
const INVOICE = '00000000-0000-7000-8000-0000000000f1';
const PLANS = '00000000-0000-7000-8000-0000000000f2';
const PROJECT = '00000000-0000-7000-8000-0000000000f3';
const MIB = 1024 * 1024;

const customer = (contactId = JANE): ActorRef => ({ type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId, productId: PRODUCT, companyScope: false });
const service: ActorRef = { type: 'SERVICE', tenantId: TEST_TENANT_ID, productId: PRODUCT, apiKeyId: KEY, scopes: ['tickets:create'] };

/** ADR-0143 §3-§6: the files of a FILE custom field join the first message and their field when a customer opens the ticket. */
describe('opening a ticket with FILE custom fields (ADR-0143)', () => {
  const clock = new FakeClock(new Date('2026-12-11T12:00:00.000Z'));
  const ids = new FakeIdGenerator();
  const contexts = new DefaultDomainContextFactory(clock, ids);
  let tickets: InMemoryTicketRepository;
  let messages: InMemoryMessageRepository;
  let attachments: InMemoryAttachmentRepository;
  let forms: FakeCustomFieldFormDirectory;
  let limits = AttachmentLimits.DEFAULTS;
  let open: OpenTicket;

  const build = (): OpenTicket => {
    const intake = new FakeProductIntakeDirectory();
    intake.offer({ productId: PRODUCT, prefix: 'IBU', ownerTeamId: TEAM, statusId: NEW_STATUS, workflowVersion: 1 });
    const contacts = new FakeContactDirectory(ids);
    contacts.add({ contactId: JANE, email: 'jane@acme.example.com', displayName: 'Jane Doe' });
    contacts.add({ contactId: JOHN, email: 'john@acme.example.com', displayName: 'John Roe' });
    return new OpenTicket(
      tickets,
      messages,
      new InMemoryTicketNumberSequence(),
      intake,
      new FakeTopicDirectory(),
      contacts,
      new InMemoryUnitOfWork(),
      contexts,
      slaKeeper(),
      new FakeAliasDirectory(),
      new FakeWidgetOriginDirectory(),
      forms,
      new FakeBulletinDirectory(),
      { attachments, limits },
    );
  };

  beforeEach(() => {
    tickets = new InMemoryTicketRepository();
    messages = new InMemoryMessageRepository();
    attachments = new InMemoryAttachmentRepository();
    forms = new FakeCustomFieldFormDirectory();
    forms.define(PRODUCT, [
      aCustomField({ id: INVOICE, key: 'invoice', type: 'FILE', maxFiles: 2, accepts: ['IMAGE', 'PDF'], defaultRule: 'REQUIRED' }),
      aCustomField({ id: PLANS, key: 'plans', type: 'FILE', maxFiles: 10 }),
      aCustomField({ id: PROJECT, key: 'project', defaultRule: 'REQUIRED' }),
    ]);
    limits = AttachmentLimits.DEFAULTS;
    open = build();
  });

  /** A pending upload of the contact, as `UploadCustomerAttachment` leaves it. */
  const uploaded = async (overrides: { contactId?: string; productId?: string; type?: AttachmentType; size?: number; scanStatus?: ScanStatus } = {}): Promise<string> => {
    const attachment = expectOk(
      Attachment.uploadByContact(
        {
          id: ids.next(),
          contactId: overrides.contactId ?? JANE,
          productId: overrides.productId ?? PRODUCT,
          filename: 'boleta.pdf',
          type: overrides.type ?? 'pdf',
          size: overrides.size ?? 1024,
          sha256: 'a'.repeat(64),
          scanStatus: overrides.scanStatus ?? ScanStatus.NOT_SCANNED,
          uploadedAt: clock.now(),
        },
        limits,
      ),
    );
    await attachments.add(attachment);
    return attachment.id;
  };
  const rowOf = (id: string) => attachments.snapshots().find((row) => row.id === id);
  const noneLinked = (): void => expect(attachments.snapshots().filter((row) => row.state === AttachmentState.LINKED)).toEqual([]);
  const errorsOf = (error: CustomFieldInvalidError) => error.customFieldErrors;

  it('links each file to the first message and to its field, in the same unit of work, and keeps the ids as the value of the field', async () => {
    const [pdf, png, plan] = [await uploaded(), await uploaded({ type: 'png' }), await uploaded({ type: 'docx' })];
    const { ticketId } = expectOk(await open.execute({ actor: customer(), body: 'See the invoice', customFields: { invoice: [pdf, png], plans: [plan], project: 'Obra Norte' } }));
    const first = messages.stored().find((message) => message.ticketId === ticketId);
    expect(first?.attachmentIds).toEqual([pdf, png, plan]);
    expect(rowOf(pdf)).toMatchObject({ state: AttachmentState.LINKED, ticketId, messageId: first?.id, customFieldId: INVOICE });
    expect(rowOf(png)).toMatchObject({ state: AttachmentState.LINKED, ticketId, messageId: first?.id, customFieldId: INVOICE });
    expect(rowOf(plan)).toMatchObject({ state: AttachmentState.LINKED, ticketId, messageId: first?.id, customFieldId: PLANS });
    const values = tickets.snapshots().find((ticket) => ticket.id === ticketId)?.customFields;
    expect(values).toEqual([
      { fieldId: INVOICE, key: 'invoice', type: 'FILE', fill: 'MANUAL', value: [pdf, png] },
      { fieldId: PLANS, key: 'plans', type: 'FILE', fill: 'MANUAL', value: [plan] },
      { fieldId: PROJECT, key: 'project', type: 'TEXT', fill: 'MANUAL', value: 'Obra Norte' },
    ]);
  });

  it('keeps the files of the message apart: they carry no field, and their limits are the message\'s (10 files and 25 MB) next to the field quota', async () => {
    const own = await Promise.all(Array.from({ length: 10 }, () => uploaded()));
    const inField = await Promise.all(Array.from({ length: 2 }, () => uploaded({ type: 'png' })));
    const more = await Promise.all(Array.from({ length: 8 }, () => uploaded()));
    const { ticketId } = expectOk(await open.execute({ actor: customer(), body: 'x', attachmentIds: own, customFields: { invoice: inField, plans: more, project: 'p' } }));
    const first = messages.stored().find((message) => message.ticketId === ticketId);
    expect(first?.attachmentIds).toEqual([...own, ...inField, ...more]); // up to 20 files in an opening
    for (const id of own) expect(rowOf(id)).toMatchObject({ state: AttachmentState.LINKED, messageId: first?.id });
    for (const id of own) expect(rowOf(id)).not.toHaveProperty('customFieldId');
    for (const id of inField) expect(rowOf(id)).toMatchObject({ customFieldId: INVOICE });
    for (const id of more) expect(rowOf(id)).toMatchObject({ customFieldId: PLANS });
  });

  it('requires a REQUIRED FILE field of a customer, like any other field, and writes nothing', async () => {
    const refused = expectErr(await open.execute({ actor: customer(), body: 'x', customFields: { project: 'p' } }), CustomFieldInvalidError);
    expect(errorsOf(refused)).toEqual([{ key: 'invoice', reason: 'REQUIRED' }]);
    expect(tickets.snapshots()).toEqual([]);
  });

  it('refuses more files than the field admits (TOO_LONG, from the form), writing nothing', async () => {
    const three = await Promise.all([uploaded(), uploaded(), uploaded()]);
    expect(errorsOf(expectErr(await open.execute({ actor: customer(), body: 'x', customFields: { invoice: three, project: 'p' } }), CustomFieldInvalidError))).toEqual([{ key: 'invoice', reason: 'TOO_LONG' }]);
    expect(tickets.snapshots()).toEqual([]);
    expect(rowOf(three[0])?.state).toBe(AttachmentState.PENDING);
  });

  it('refuses a file whose category the field does not accept, naming the field key and linking nothing', async () => {
    const [pdf, sheet] = [await uploaded(), await uploaded({ type: 'xlsx' })];
    const refused = expectErr(await open.execute({ actor: customer(), body: 'x', customFields: { invoice: [pdf, sheet], project: 'p' } }), CustomFieldInvalidError);
    expect(errorsOf(refused)).toEqual([{ key: 'invoice', reason: 'TYPE' }]);
    noneLinked();
    expect(rowOf(pdf)?.state).toBe(AttachmentState.PENDING);
  });

  it('accepts any type the installation allows in a field that accepts no category in particular', async () => {
    const [invoice, eml] = [await uploaded(), await uploaded({ type: 'eml' })];
    expectOk(await open.execute({ actor: customer(), body: 'x', customFields: { invoice: [invoice], plans: [eml], project: 'p' } }));
  });

  it('refuses a file that is in two fields, or in a field and in the message, naming the field and linking nothing', async () => {
    const [one, two] = [await uploaded(), await uploaded()];
    expect(errorsOf(expectErr(await open.execute({ actor: customer(), body: 'x', customFields: { invoice: [one], plans: [one], project: 'p' } }), CustomFieldInvalidError))).toEqual([{ key: 'plans', reason: 'TYPE' }]);
    expect(errorsOf(expectErr(await open.execute({ actor: customer(), body: 'x', attachmentIds: [two], customFields: { invoice: [two], project: 'p' } }), CustomFieldInvalidError))).toEqual([{ key: 'invoice', reason: 'TYPE' }]);
    noneLinked();
  });

  it('refuses the same id spelled twice in a field (TYPE), and a value that is not an id (not found)', async () => {
    const file = await uploaded();
    expect(errorsOf(expectErr(await open.execute({ actor: customer(), body: 'x', customFields: { invoice: [file, file.toUpperCase()], project: 'p' } }), CustomFieldInvalidError))).toEqual([{ key: 'invoice', reason: 'TYPE' }]);
    expectErr(await open.execute({ actor: customer(), body: 'x', customFields: { invoice: ['boleta.pdf'], project: 'p' } }), AttachmentNotFoundError);
    noneLinked();
  });

  it.each<[string, () => Promise<string>, new (...args: never[]) => unknown]>([
    ['an upload of another contact', () => uploaded({ contactId: JOHN }), AttachmentNotAvailableError],
    ['an upload for another product', () => uploaded({ productId: OTHER_PRODUCT }), AttachmentNotAvailableError],
    ['a pending upload of an AGENT (not a contact), whatever its category', async () => {
      const file = expectOk(Attachment.upload({ id: ids.next(), ticketId: ids.next(), agentId: ids.next(), filename: 'agent.pdf', type: 'pdf', size: 10, sha256: 'a'.repeat(64), scanStatus: ScanStatus.CLEAN, uploadedAt: clock.now() }, limits));
      await attachments.add(file);
      return file.id;
    }, AttachmentNotAvailableError],
    ['an id that names no file', () => Promise.resolve('00000000-0000-7000-8000-00000000beef'), AttachmentNotFoundError],
  ])('refuses %s as the message does, linking nothing', async (_, file, error) => {
    const mine = await uploaded();
    const id = await file();
    expectErr(await open.execute({ actor: customer(), body: 'x', customFields: { invoice: [mine, id], project: 'p' } }), error as never);
    noneLinked();
  });

  it.each([ScanStatus.PENDING, ScanStatus.INFECTED])('takes an upload the scanner holds back as %s as the message does, still held (ADR-0194 §2)', async (scanStatus) => {
    const id = await uploaded({ scanStatus });
    const { ticketId } = expectOk(await open.execute({ actor: customer(), body: 'x', customFields: { invoice: [id], project: 'p' } }));
    expect(attachments.snapshots().find((row) => row.id === id)).toMatchObject({ state: AttachmentState.LINKED, ticketId, scanStatus });
  });

  it('never tells the category of a file that is not the contact\'s: whose it is is checked first', async () => {
    const johns = await uploaded({ contactId: JOHN, type: 'xlsx' });
    expectErr(await open.execute({ actor: customer(), body: 'x', customFields: { invoice: [johns], project: 'p' } }), AttachmentNotAvailableError);
  });

  describe('the quota of the fields of a ticket (ADR-0143 §5), apart from the message', () => {
    it('refuses more files than the quota in all the fields together, with the too-many error', async () => {
      limits = { ...AttachmentLimits.DEFAULTS, maxFieldFiles: 3 };
      open = build();
      const [a, b, c, d] = await Promise.all([uploaded(), uploaded(), uploaded(), uploaded()]);
      expectErr(await open.execute({ actor: customer(), body: 'x', customFields: { invoice: [a, b], plans: [c, d], project: 'p' } }), TooManyAttachmentsError);
      noneLinked();
      expectOk(await open.execute({ actor: customer(), body: 'x', customFields: { invoice: [a, b], plans: [c], project: 'p' } }));
    });

    it('refuses more bytes than the quota in all the fields together, with the too-large error', async () => {
      const heavy = await Promise.all(Array.from({ length: 3 }, () => uploaded({ size: 9 * MIB })));
      expectErr(await open.execute({ actor: customer(), body: 'x', customFields: { invoice: [heavy[0] as string, heavy[1] as string], plans: [heavy[2] as string], project: 'p' } }), AttachmentTooLargeError);
      noneLinked();
      expectOk(await open.execute({ actor: customer(), body: 'x', customFields: { invoice: heavy.slice(0, 2), project: 'p' } }));
    });

    it('does not count the files of the message, nor does the message count the files of the fields', async () => {
      const own = await Promise.all(Array.from({ length: 3 }, () => uploaded({ size: 9 * MIB })));
      const inFields = await Promise.all(Array.from({ length: 2 }, () => uploaded({ size: 9 * MIB })));
      expectOk(await open.execute({ actor: customer(), body: 'x', attachmentIds: own.slice(0, 2), customFields: { invoice: inFields, project: 'p' } })); // 18 MB + 18 MB
    });
  });

  describe('a product backend with an API key', () => {
    const requester = { email: 'jane@acme.example.com' };

    it('opens the ticket without the REQUIRED FILE fields: it has no value for them, and the panel marks it as missing (a service uploads nothing)', async () => {
      const { ticketId } = expectOk(await open.execute({ actor: service, body: 'x', requester, customFields: { project: 'Obra Norte' } }));
      const values = tickets.snapshots().find((ticket) => ticket.id === ticketId)?.customFields;
      expect(values?.map((value) => value.key)).toEqual(['project']);
    });

    it('still requires the other required fields', async () => {
      expect(errorsOf(expectErr(await open.execute({ actor: service, body: 'x', requester, customFields: {} }), CustomFieldInvalidError))).toEqual([{ key: 'project', reason: 'REQUIRED' }]);
    });

    it('answers 403 ATTACHMENT_UPLOAD_NOT_ALLOWED to a value for a FILE field, as it does to attachmentIds, writing nothing', async () => {
      const file = await uploaded();
      expectErr(await open.execute({ actor: service, body: 'x', requester, customFields: { plans: [file], project: 'p' } }), AttachmentUploadNotAllowedError);
      expect(tickets.snapshots()).toEqual([]);
      expect(rowOf(file)?.state).toBe(AttachmentState.PENDING);
    });

    it('reads a null for a FILE field as no value, not as a file', async () => {
      expectOk(await open.execute({ actor: service, body: 'x', requester, customFields: { plans: null, project: 'p' } }));
    });
  });
});
