import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { BudgetRateLimiter } from '../../../../test/fakes/fake-rate-limiter.js';
import { aCustomField, FakeCustomFieldFormDirectory, FakePublicPageAppearanceDirectory, FakeReplySettingsDirectory, FakeStatusDirectory } from '../../../../test/fakes/fake-ticketing-ports.js';
import { InMemoryAttachmentRepository } from '../../../../test/in-memory/in-memory-attachment.repository.js';
import { InMemoryAttachmentStore } from '../../../../test/in-memory/in-memory-attachment.store.js';
import { InMemoryFieldRequestLog } from '../../../../test/in-memory/in-memory-field-request.log.js';
import { InMemoryScheduler } from '../../../../test/in-memory/in-memory-scheduler.js';
import { InMemoryTicketRepository } from '../../../../test/in-memory/in-memory-ticket.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { FILES, VBA_PROJECT, xlsOf } from '../../../../test/support/files.js';
import { expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { Err } from '../../../shared/kernel/result.js';
import { StatusCategory } from '../../../shared/kernel/status-category.js';
import { Attachment, AttachmentLimits, AttachmentState, ScanStatus } from '../../domain/attachment.js';
import type { StoredAttachmentSnapshot } from '../../domain/attachment.js';
import { AttachmentType, DEFAULT_ATTACHMENT_TYPES } from '../../domain/attachment-type.js';
import type { TicketCustomFieldValue } from '../../domain/ticket-custom-fields.js';
import { Ticket } from '../../domain/ticket.js';
import type { TicketSnapshot } from '../../domain/ticket.js';
import { TicketNumber } from '../../domain/ticket-number.js';
import { CompleteFieldRequest } from '../complete-field-request.js';
import type { CompleteFieldRequestCommand, FieldRequestFile } from '../complete-field-request.js';
import { GetFieldRequestPage } from '../get-field-request-page.js';
import { DEFAULT_PUBLIC_PAGE_APPEARANCE } from '../../../shared/kernel/public-page-appearance.js';
import { MalwareScannerUnavailable } from '../ports/malware.scanner.js';
import type { MalwareScanner } from '../ports/malware.scanner.js';
import { UploadCustomerAttachment } from '../upload-customer-attachment.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const TEAM = '00000000-0000-7000-8000-0000000000b1';
const STATUS = '00000000-0000-7000-8000-0000000000c1';
const SOLVED = '00000000-0000-7000-8000-0000000000c2';
const CLOSED = '00000000-0000-7000-8000-0000000000c3';
const JANE = '00000000-0000-7000-8000-0000000000c9';
const JOHN = '00000000-0000-7000-8000-0000000000ca';
const RULE = '00000000-0000-7000-8000-0000000000d1';
const REQUEST = '00000000-0000-7000-8000-0000000000e1';
const f = (n: number): string => `00000000-0000-7000-8000-00000000f0${String(n).padStart(2, '0')}`;

const INVOICE = aCustomField({ id: f(1), key: 'invoice', label: 'Número de factura', help: 'Arriba a la derecha', defaultRule: 'REQUIRED' });
const AMOUNT = aCustomField({ id: f(2), key: 'amount', label: 'Monto', type: 'NUMBER' });
const KIND = aCustomField({ id: f(3), key: 'kind', label: 'Tipo', type: 'SELECT', defaultRule: 'REQUIRED', options: [{ value: 'damage', label: 'Daño' }, { value: 'other', label: 'Otro' }] });
const PHOTOS = aCustomField({ id: f(4), key: 'photos', label: 'Fotos del daño', type: 'FILE', maxFiles: 2, accepts: ['IMAGE'], defaultRule: 'HIDDEN', condition: { fieldId: f(3), values: ['damage'], raiseTo: 'REQUIRED' } });
const URGENT = aCustomField({ id: f(5), key: 'urgent', label: 'Es urgente', type: 'CHECKBOX', visibleToCustomer: false });
const SINCE = aCustomField({ id: f(6), key: 'since', label: 'Desde cuándo', type: 'DATE' });
const AREAS = aCustomField({ id: f(7), key: 'areas', label: 'Áreas', type: 'MULTI_SELECT', options: [{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }] });
const PROJECT = aCustomField({ id: f(8), key: 'projectId', label: 'Obra', type: 'SELECT', source: 'HOST', defaultRule: 'REQUIRED' });
const COMPANY = aCustomField({ id: f(9), key: 'companyId', label: 'Empresa', fill: 'CONTEXT', trust: 'TOKEN' });

/** ADR-0145 §6, §7: the page where the customer completes the empty fields of a ticket, and what it does to the ticket. */
describe('the page of a field request (ADR-0145 §6-§7)', () => {
  const ids = new FakeIdGenerator();
  const claims = { requestId: REQUEST, tenantId: TEST_TENANT_ID };
  let clock: FakeClock;
  let contexts: DefaultDomainContextFactory;
  let tickets: InMemoryTicketRepository;
  let requests: InMemoryFieldRequestLog;
  let statuses: FakeStatusDirectory;
  let forms: FakeCustomFieldFormDirectory;
  let settings: FakeReplySettingsDirectory;
  let appearances: FakePublicPageAppearanceDirectory;
  let attachments: InMemoryAttachmentRepository;
  let store: InMemoryAttachmentStore;
  let uploads: BudgetRateLimiter;
  let scanWith: () => Promise<ScanStatus>;
  let scan: ScanStatus;
  let page: GetFieldRequestPage;
  let complete: CompleteFieldRequest;
  let ticketId: string;

  const storedTicket = async (): Promise<Ticket> => (await tickets.findById(ticketId)).unwrap();
  const change = async (override: Partial<TicketSnapshot>): Promise<void> => {
    expectOk(await tickets.save(Ticket.fromSnapshot({ ...(await storedTicket()).toSnapshot(), ...override })));
    tickets.outbox.length = 0;
  };
  const value = (field: { readonly id: string; readonly key: string; readonly type: string }, given: TicketCustomFieldValue['value']): TicketCustomFieldValue =>
    ({ fieldId: field.id, key: field.key, type: field.type as 'TEXT', fill: 'MANUAL', value: given });
  const request = (expiresAt: Date | null = new Date('2026-12-28T12:00:00.000Z'), id = REQUEST) =>
    requests.record({ id, ticketId, contactId: JANE, ruleId: RULE, fieldIds: [INVOICE.id], requestedAt: clock.now(), expiresAt });
  const open = (extra: Partial<Parameters<GetFieldRequestPage['execute']>[0]> = {}) => page.execute({ claims, acceptLanguage: 'es-CL,es;q=0.9', saved: false, ...extra });
  const shown = async () => {
    const view = await open();
    return { state: view.state, required: view.required.map((field) => field.key), optional: view.optional.map((field) => field.key) };
  };
  const send = (answers: CompleteFieldRequestCommand['answers'], files: readonly FieldRequestFile[] = []) => complete.execute({ claims, answers, files });
  const png = (filename = 'foto.png', key = 'photos', content: Uint8Array | 'TOO_LARGE' = FILES.png): FieldRequestFile => ({ key, filename, content });
  const values = async () => Object.fromEntries((await storedTicket()).customFields.map((v) => [v.key, v.value]));

  beforeEach(async () => {
    clock = new FakeClock(new Date('2026-12-14T12:00:00.000Z'));
    contexts = new DefaultDomainContextFactory(clock, ids);
    tickets = new InMemoryTicketRepository();
    requests = new InMemoryFieldRequestLog();
    attachments = new InMemoryAttachmentRepository();
    store = new InMemoryAttachmentStore();
    uploads = new BudgetRateLimiter(30, 120);
    scan = ScanStatus.NOT_SCANNED;
    statuses = new FakeStatusDirectory();
    statuses.set(PRODUCT, STATUS, StatusCategory.OPEN);
    statuses.set(PRODUCT, SOLVED, StatusCategory.SOLVED);
    statuses.set(PRODUCT, CLOSED, StatusCategory.CLOSED);
    forms = new FakeCustomFieldFormDirectory();
    forms.define(PRODUCT, [AMOUNT, INVOICE, KIND, PHOTOS, URGENT, SINCE, AREAS, PROJECT, COMPANY]);
    settings = new FakeReplySettingsDirectory();
    settings.set(PRODUCT, 'iBuilder');
    scanWith = () => Promise.resolve(scan);
    const scanner: MalwareScanner = { scan: () => scanWith() };
    const deps = { requests, tickets, statuses, forms, clock };
    appearances = new FakePublicPageAppearanceDirectory();
    appearances.set(PRODUCT, { radius: 4, logo: { light: 'https://desk.example.com/logo', dark: null } });
    page = new GetFieldRequestPage({ ...deps, replySettings: settings, appearances });
    complete = new CompleteFieldRequest({
      ...deps,
      unitOfWork: new InMemoryUnitOfWork(),
      contexts,
      files: { attachments, limits: AttachmentLimits.DEFAULTS },
      allowedTypes: [...DEFAULT_ATTACHMENT_TYPES, AttachmentType.XLS],
      upload: new UploadCustomerAttachment({ attachments, store, scanner, scheduler: new InMemoryScheduler(ids), contexts, limits: AttachmentLimits.DEFAULTS, allowedTypes: DEFAULT_ATTACHMENT_TYPES, rateLimiter: uploads, maxPendingPerContact: 20 }),
    });
    const opened = expectOk(
      Ticket.open(
        {
          number: expectOk(TicketNumber.of('IBU', 1042)),
          productId: PRODUCT, ownerTeamId: TEAM, statusId: STATUS, workflowVersion: 1, source: 'EMAIL', topicId: null, contactId: JANE,
          contact: { displayName: 'Jane Doe', email: 'jane@acme.example.com', companyId: null },
          firstMessageId: ids.next(), firstMessageBody: 'Mi factura llegó con un error',
        },
        contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } }),
      ),
    );
    ticketId = opened.id;
    expectOk(await tickets.save(Ticket.fromSnapshot({ ...opened.toSnapshot(), version: 0 })));
    tickets.outbox.length = 0;
    await request();
  });

  describe('what it shows', () => {
    it('names the product and the ticket, and the empty fields: the required ones apart from the optional, each in form order', async () => {
      const view = await open();
      expect(view).toMatchObject({ state: 'FORM', locale: 'es', productName: 'iBuilder', ticketNumber: 'IBU-1042', saved: false });
      expect(view.required.map((field) => field.key)).toEqual(['invoice', 'kind']);
      expect(view.optional.map((field) => field.key)).toEqual(['amount', 'urgent', 'since', 'areas']);
      expect(view.required[0]).toEqual({ key: 'invoice', definition: expect.objectContaining({ label: 'Número de factura', help: 'Arriba a la derecha' }), problem: null, typed: [] });
    });

    it('says until when the link serves (ADR-0163 §8)', async () => {
      expect((await open()).expiresAt).toEqual(new Date('2026-12-28T12:00:00.000Z'));
    });

    it('wears the look of the public pages of the product of the ticket', async () => {
      expect((await open()).appearance).toEqual({ ...DEFAULT_PUBLIC_PAGE_APPEARANCE, radius: 4, logo: { light: 'https://desk.example.com/logo', dark: null } });
      expect(appearances.asked).toEqual([PRODUCT]);
    });

    it('never shows a field only the product knows, a value the ticket has, the customer nor a word of the conversation', async () => {
      await change({ customFields: [value(INVOICE, 'F-9876')] });
      const told = JSON.stringify(await open());
      for (const secret of ['projectId', 'companyId', 'F-9876', 'Jane', 'jane@', 'factura llegó']) expect(told).not.toContain(secret);
    });

    it('shows a field an answer makes required, and not before', async () => {
      await change({ customFields: [value(KIND, 'damage')] });
      expect((await shown()).required).toEqual(['invoice', 'photos']);
    });

    it('says there is enough when only optional fields are empty, and that there is everything when none is', async () => {
      await change({ customFields: [value(INVOICE, 'F-1'), value(KIND, 'other')] });
      expect(await shown()).toEqual({ state: 'ENOUGH', required: [], optional: ['amount', 'urgent', 'since', 'areas'] });
      await change({ customFields: [value(INVOICE, 'F-1'), value(KIND, 'other'), value(AMOUNT, 0), value(URGENT, false), value(SINCE, '2026-12-01'), value(AREAS, ['a'])] });
      expect(await shown()).toEqual({ state: 'COMPLETE', required: [], optional: [] });
    });

    it('speaks English to a browser that asks for it, and Spanish otherwise', async () => {
      expect((await open({ acceptLanguage: 'en-US,en;q=0.9' })).locale).toBe('en');
      expect((await open({ acceptLanguage: undefined })).locale).toBe('es');
    });

    it('writes nothing by being opened', async () => {
      await open();
      expect(tickets.outbox).toEqual([]);
      expect((await storedTicket()).customFields).toEqual([]);
    });
  });

  describe('when it is not available, without saying why', () => {
    const unavailable = { state: 'UNAVAILABLE', locale: 'es', productName: '', ticketNumber: null, appearance: DEFAULT_PUBLIC_PAGE_APPEARANCE, required: [], optional: [], received: [], saved: false, expiresAt: null };
    const solvedState = (statusId: string, statusCategory: StatusCategory) => ({ state: { type: 'PRODUCT' as const, statusId, statusCategory, workflowVersion: 1 } });
    const place = { statusId: STATUS, statusCategory: StatusCategory.OPEN, workflowVersion: 1 };

    it.each<[string, () => Promise<void> | void]>([
      ['the link expired', () => clock.advance({ minutes: 14 * 24 * 60 })],
      ['the ticket is solved', () => change(solvedState(SOLVED, StatusCategory.SOLVED))],
      ['the ticket is closed', () => change(solvedState(CLOSED, StatusCategory.CLOSED))],
      ['the ticket was discarded', () => change({ state: { type: 'DISCARDED', reason: 'SPAM', discardedAt: clock.now(), previous: place } })],
      ['the ticket moved to another product', () => change({ state: { type: 'DISCARDED', reason: 'MOVED', discardedAt: clock.now(), previous: place, movedToTicketId: RULE } })],
      ['the ticket has another contact', () => change({ contactId: JOHN })],
      ['the ticket is frozen (ADR-0191 §5)', () => change({ frozenAt: clock.now() })],
    ])('%s', async (_, happen) => {
      await happen();
      expect(await open()).toEqual(unavailable);
      expect(await send({ invoice: ['F-1'] }, [png()])).toEqual({ kind: 'UNAVAILABLE' });
      expect((await storedTicket()).customFields).toEqual([]);
      expect(tickets.outbox).toEqual([]);
      expect(await attachments.countPendingOfContact(JANE)).toBe(0); // nothing is stored for a link that does not work
    });

    it('a token that does not verify, a request nobody made and one whose e-mail had no link', async () => {
      expect(await open({ claims: undefined })).toEqual(unavailable);
      expect(await open({ claims: { ...claims, requestId: RULE } })).toEqual(unavailable);
      const listOnly = '00000000-0000-7000-8000-0000000000e2';
      await request(null, listOnly);
      expect(await open({ claims: { ...claims, requestId: listOnly } })).toEqual(unavailable);
      expect(await complete.execute({ claims: undefined, answers: { invoice: ['F-1'] }, files: [] })).toEqual({ kind: 'UNAVAILABLE' });
    });
  });

  describe('what it saves', () => {
    it('saves every answer of its type in one change, with the contact of the ticket as the actor, through the link', async () => {
      const done = await send({ invoice: [' F-9876 '], kind: ['other'], amount: ['1250,5'], urgent: ['false'], since: ['2026-12-01'], areas: ['b', 'a'] });
      expect(done).toEqual({ kind: 'ANSWERED', saved: true, problems: {} });
      expect(await values()).toEqual({ invoice: 'F-9876', kind: 'other', amount: 1250.5, urgent: false, since: '2026-12-01', areas: expect.arrayContaining(['a', 'b']) });
      expect(tickets.outbox).toHaveLength(1);
      expect(tickets.outbox[0]).toMatchObject({
        type: 'ticketing.ticket-custom-fields-changed',
        actor: { type: 'CONTACT', id: JANE },
        payload: { ticketId, origin: 'FIELD_REQUEST' },
      });
    });

    it('is no reply: the status and the clocks stay as they were', async () => {
      const before = (await storedTicket()).toSnapshot();
      await send({ invoice: ['F-1'], kind: ['other'] });
      const after = (await storedTicket()).toSnapshot();
      expect({ ...after, customFields: [], version: 0, updatedAt: null }).toEqual({ ...before, customFields: [], version: 0, updatedAt: null });
    });

    it('keeps what came right and says what is wrong with each of the others; a required one left blank is told too', async () => {
      const done = await send({ invoice: ['F-1'], kind: [''], amount: ['mucho'], since: ['2026-02-31'], areas: ['nope'] });
      expect(done).toEqual({ kind: 'ANSWERED', saved: true, problems: { kind: 'REQUIRED', amount: 'TYPE', since: 'INVALID_DATE', areas: 'NOT_AN_OPTION' } });
      expect(await values()).toEqual({ invoice: 'F-1' });
      expect((await shown()).required).toEqual(['kind']);
    });

    it.each([
      ['1250', 1250], ['12,5', 12.5], ['12.50', 12.5], ['0,125', 0.125], ['-3.5', -3.5], ['1234.567', 1234.567],
    ])('reads the number %s with either decimal sign', async (typed, read) => {
      expect(await send({ amount: [typed] })).toMatchObject({ saved: true });
      expect(await values()).toEqual({ amount: read });
    });

    it.each(['1.250', '1,250', '-12.000', '+125,000', '1.250.000', '1.250,50'])('asks for the number %s again, which could be a thousand times another: it is never saved as a small one', async (typed) => {
      expect(await send({ amount: [typed] })).toMatchObject({ saved: false, problems: { amount: 'TYPE' } });
      expect(await values()).toEqual({});
    });

    it('says nothing of an optional field left blank', async () => {
      expect(await send({ invoice: ['F-1'], kind: ['other'], amount: [''], since: [''] })).toEqual({ kind: 'ANSWERED', saved: true, problems: {} });
      expect(await shown()).toMatchObject({ state: 'ENOUGH' });
    });

    it('does not tell as missing a field the answers just made required: the page shows it next', async () => {
      expect(await send({ invoice: ['F-1'], kind: ['damage'] })).toEqual({ kind: 'ANSWERED', saved: true, problems: {} });
      expect((await shown()).required).toEqual(['photos']);
    });

    it('only fills empty fields: the value an agent gave meanwhile stays', async () => {
      await change({ customFields: [value(INVOICE, 'F-AGENT')] });
      expect(await send({ invoice: ['F-CUSTOMER'], kind: ['other'] })).toEqual({ kind: 'ANSWERED', saved: true, problems: {} });
      expect(await values()).toEqual({ invoice: 'F-AGENT', kind: 'other' });
    });

    it('never takes a field it does not ask for, nor one the form does not know', async () => {
      expect(await send({ invoice: ['F-1'], projectId: ['p-1'], companyId: ['c-1'], unknown: ['x'], ['__proto__']: ['x'] })).toEqual({ kind: 'ANSWERED', saved: true, problems: { kind: 'REQUIRED' } });
      expect(await values()).toEqual({ invoice: 'F-1' });
    });

    it('writes nothing when nothing was answered', async () => {
      expect(await send({})).toEqual({ kind: 'ANSWERED', saved: false, problems: { invoice: 'REQUIRED', kind: 'REQUIRED' } });
      await change({ customFields: [value(INVOICE, 'F-1'), value(KIND, 'other')] });
      expect(await send({ amount: [''] })).toEqual({ kind: 'ANSWERED', saved: false, problems: {} }); // nothing to thank for
      expect(tickets.outbox).toEqual([]);
    });

    it('decides again when another write won, and never says it saved when it did not', async () => {
      const save = tickets.save.bind(tickets);
      let lost = 0;
      tickets.save = async (ticket) => {
        if (lost > 0) return save(ticket);
        lost += 1;
        await save(Ticket.fromSnapshot({ ...(await storedTicket()).toSnapshot(), customFields: [value(INVOICE, 'F-AGENT')] }));
        return Err(new ConcurrencyError('Ticket', ticketId));
      };
      expect(await send({ invoice: ['F-CUSTOMER'], kind: ['other'] })).toEqual({ kind: 'ANSWERED', saved: true, problems: {} });
      expect(await values()).toEqual({ invoice: 'F-AGENT', kind: 'other' });
    });

    it('fails, instead of saying it saved, when every write is lost', async () => {
      tickets.save = () => Promise.resolve(Err(new ConcurrencyError('Ticket', ticketId)));
      await expect(send({ invoice: ['F-1'] })).rejects.toBeInstanceOf(ConcurrencyError);
      expect(await values()).toEqual({});
    });

    it('is not available when the ticket is closed between the reading and the write', async () => {
      const save = tickets.save.bind(tickets);
      tickets.save = async () => {
        tickets.save = save;
        await save(Ticket.fromSnapshot({ ...(await storedTicket()).toSnapshot(), state: { type: 'PRODUCT', statusId: CLOSED, statusCategory: StatusCategory.CLOSED, workflowVersion: 1 } }));
        return Err(new ConcurrencyError('Ticket', ticketId));
      };
      expect(await send({ invoice: ['F-1'] })).toEqual({ kind: 'UNAVAILABLE' });
      expect(await values()).toEqual({});
    });

    it('tells an answer that stopped fitting its field before the write, and saves the others', async () => {
      const save = tickets.save.bind(tickets);
      tickets.save = () => {
        tickets.save = save;
        forms.define(PRODUCT, [INVOICE, { ...KIND, options: [{ value: 'damage', label: 'Daño' }] }]);
        return Promise.resolve(Err(new ConcurrencyError('Ticket', ticketId)));
      };
      expect(await send({ invoice: ['F-1'], kind: ['other'] })).toEqual({ kind: 'ANSWERED', saved: true, problems: { kind: 'NOT_AN_OPTION' } });
      expect(await values()).toEqual({ invoice: 'F-1' });
    });
  });

  describe('its files, under the rules of the widget', () => {
    const damaged = () => change({ customFields: [value(INVOICE, 'F-1'), value(KIND, 'damage')] });

    it('stores them as files of the customer and links them to the field, with no message', async () => {
      await damaged();
      expect(await send({}, [png('a.png'), png('b.png')])).toEqual({ kind: 'ANSWERED', saved: true, problems: {} });
      const files = (await values())['photos'] as string[];
      expect(files).toHaveLength(2);
      for (const row of await attachments.findByIds(files)) expect(row.toSnapshot()).toMatchObject({ state: AttachmentState.LINKED, ticketId, messageId: null, customFieldId: PHOTOS.id });
      expect(await shown()).toMatchObject({ state: 'ENOUGH' });
    });

    it('takes the files of a field the same answers make visible', async () => {
      expect(await send({ invoice: ['F-1'], kind: ['damage'] }, [png()])).toEqual({ kind: 'ANSWERED', saved: true, problems: {} });
      expect((await values())['photos']).toHaveLength(1);
    });

    it('stores nothing of a field the answers hide', async () => {
      expect(await send({ invoice: ['F-1'], kind: ['other'] }, [png()])).toEqual({ kind: 'ANSWERED', saved: true, problems: {} });
      expect(await values()).toEqual({ invoice: 'F-1', kind: 'other' });
      expect(await attachments.countPendingOfContact(JANE)).toBe(0);
    });

    it.each<[string, () => FieldRequestFile[], string]>([
      ['more files than the field admits', () => [png('a.png'), png('b.png'), png('c.png')], 'TOO_MANY_FILES'],
      ['a file of another type', () => [png('a.png'), png('b.pdf', 'photos', FILES.pdf)], 'FILE_TYPE'],
      ['a program called like a picture', () => [png('a.png', 'photos', new TextEncoder().encode('#!/bin/sh\necho hi'))], 'FILE_TYPE'],
      ['an empty file', () => [png('a.png', 'photos', new Uint8Array())], 'FILE_EMPTY'],
      ['a file past the limit', () => [png('a.png', 'photos', 'TOO_LARGE')], 'FILE_TOO_LARGE'],
    ])('refuses the whole field for %s, stores none of its files and keeps the other answers', async (_, files, problem) => {
      expect(await send({ invoice: ['F-1'], kind: ['damage'] }, files())).toEqual({ kind: 'ANSWERED', saved: true, problems: { photos: problem } });
      expect(await values()).toEqual({ invoice: 'F-1', kind: 'damage' });
      expect(await attachments.countPendingOfContact(JANE)).toBe(0);
    });

    it('says of an Excel workbook of before 2007 with macros that it is the macros, unless the field takes no spreadsheet at all (ADR-0180)', async () => {
      forms.define(PRODUCT, [INVOICE, aCustomField({ id: f(10), key: 'sheet', type: 'FILE', maxFiles: 1, accepts: ['SPREADSHEET'] }), aCustomField({ id: f(11), key: 'picture', type: 'FILE', maxFiles: 1, accepts: ['IMAGE'] })]);
      const macros = xlsOf(undefined, [VBA_PROJECT]);
      expect(await send({ invoice: ['F-1'] }, [png('planilla.xls', 'sheet', macros), png('planilla.xls', 'picture', macros)])).toEqual({ kind: 'ANSWERED', saved: true, problems: { sheet: 'FILE_MACROS', picture: 'FILE_TYPE' } });
      expect(await attachments.countPendingOfContact(JANE)).toBe(0);
    });

    it('counts the files of every field in the quota of the ticket', async () => {
      const many = aCustomField({ id: f(10), key: 'plans', type: 'FILE', maxFiles: 10 });
      const more = aCustomField({ id: f(11), key: 'extras', type: 'FILE', maxFiles: 10 });
      forms.define(PRODUCT, [INVOICE, many, more]);
      const six = (key: string) => [1, 2, 3, 4, 5, 6].map((n) => png(`${String(n)}.png`, key));
      expect(await send({ invoice: ['F-1'] }, [...six('plans'), ...six('extras')])).toEqual({ kind: 'ANSWERED', saved: true, problems: { extras: 'FILES_QUOTA' } });
      expect((await values())['plans']).toHaveLength(6);
      expect(await send({}, six('extras'))).toEqual({ kind: 'ANSWERED', saved: false, problems: { extras: 'FILES_QUOTA' } });
      expect(await send({}, [{ key: 'extras', filename: 'a.png', content: 'OVER_TOTAL' }])).toEqual({ kind: 'ANSWERED', saved: false, problems: { extras: 'FILES_QUOTA' } });
    });

    it('spends the same budget of uploads as the widget, and says to wait when it is spent', async () => {
      uploads = new BudgetRateLimiter(0, 120);
      const upload = new UploadCustomerAttachment({ attachments, store, scanner: { scan: () => Promise.resolve(scan) }, scheduler: new InMemoryScheduler(ids), contexts, limits: AttachmentLimits.DEFAULTS, allowedTypes: DEFAULT_ATTACHMENT_TYPES, rateLimiter: uploads, maxPendingPerContact: 20 });
      complete = new CompleteFieldRequest({ requests, tickets, statuses, forms, clock, unitOfWork: new InMemoryUnitOfWork(), contexts, files: { attachments, limits: AttachmentLimits.DEFAULTS }, allowedTypes: DEFAULT_ATTACHMENT_TYPES, upload });
      expect(await send({ invoice: ['F-1'], kind: ['damage'] }, [png()])).toEqual({ kind: 'ANSWERED', saved: true, problems: { photos: 'FILES_LATER' } });
      expect(await values()).toEqual({ invoice: 'F-1', kind: 'damage' });
    });

    it('saves the other answers, lists included, when a stored file cannot be given to the field after all', async () => {
      attachments.findByIds = () => Promise.resolve([]); // the purge took the row meanwhile
      expect(await send({ invoice: ['F-1'], kind: ['damage'], areas: ['a'] }, [png()])).toEqual({ kind: 'ANSWERED', saved: true, problems: { photos: 'FILES_LATER' } });
      expect(await values()).toEqual({ invoice: 'F-1', kind: 'damage', areas: ['a'] });
    });

    it('takes the files when the scanner does not answer, asking it once for all of them, and holds them (ADR-0194)', async () => {
      const asked = vi.fn(() => Promise.reject(new MalwareScannerUnavailable()));
      scanWith = asked;
      expect(await send({ invoice: ['F-1'], kind: ['damage'] }, [png('a.png'), png('b.png')])).toEqual({ kind: 'ANSWERED', saved: true, problems: {} });
      expect((await values())['photos']).toHaveLength(2);
      expect(attachments.snapshots().map((row) => [row.state, row.scanStatus])).toEqual([['LINKED', 'PENDING'], ['LINKED', 'PENDING']]);
      expect(asked).toHaveBeenCalledTimes(1);
    });

    it('keeps none of a file the scanner found infected', async () => {
      scan = ScanStatus.INFECTED;
      expect(await send({ invoice: ['F-1'], kind: ['damage'] }, [png()])).toEqual({ kind: 'ANSWERED', saved: true, problems: { photos: 'FILE_REJECTED' } });
      expect(await attachments.countPendingOfContact(JANE)).toBe(0);
    });
  });

  describe('after sending (ADR-0163 §8)', () => {
    const replace = (replacements: Record<string, readonly string[]>, files: readonly FieldRequestFile[] = []) => complete.execute({ claims, answers: {}, replacements, files });
    const offered = async () => (await open()).received.map(({ key, replaceable, room }) => ({ key, replaceable, room }));
    const own = <T extends FieldRequestFile>(file: T): T => ({ ...file, replaces: true });
    /** A picture with bytes of its own: a file is known by them, not by its name. */
    const picture = (filename: string, key = 'photos'): FieldRequestFile => ({ key, filename, content: Buffer.concat([FILES.png, Buffer.from(filename)]) });
    const jpg = (filename = 'otra.jpg', key = 'photos'): FieldRequestFile => ({ key, filename, content: FILES.jpeg });
    const photosOf = async () => (await values())['photos'] as string[];
    /** What an agent leaves when they give the field a value: the same shape, with no request in it. */
    const byAgent = async (key: string, given?: TicketCustomFieldValue['value']) => change({ customFields: (await storedTicket()).customFields.map(({ fieldRequestId, ...v }) => (v.key === key ? { ...v, value: given ?? v.value } : { ...v, ...(fieldRequestId === undefined ? {} : { fieldRequestId }) })) });
    /** An agent writes `given` just before the next save, which loses to it. */
    const agentWinsWith = (key: string, given: string) => {
      const save = tickets.save.bind(tickets);
      tickets.save = async () => {
        tickets.save = save;
        await byAgent(key, given);
        return Err(new ConcurrencyError('Ticket', ticketId));
      };
    };

    it('offers to replace what the link answered, saying nothing of it, and never what somebody else gave', async () => {
      await change({ customFields: [value(AMOUNT, 1250)] });
      await send({ invoice: ['F-9876'], kind: ['other'] });
      expect(await offered()).toEqual([{ key: 'invoice', replaceable: true, room: 0 }, { key: 'kind', replaceable: true, room: 0 }]);
      expect(JSON.stringify(await open())).not.toMatch(/F-9876|1250/);
      await byAgent('invoice', 'F-AGENT');
      expect(await offered()).toEqual([{ key: 'kind', replaceable: true, room: 0 }]);
    });

    it('offers nothing of it to the link of another request', async () => {
      await send({ invoice: ['F-1'], kind: ['other'] });
      const another = '00000000-0000-7000-8000-0000000000e2';
      await request(undefined, another);
      expect((await open({ claims: { ...claims, requestId: another } })).received).toEqual([]);
      expect(await complete.execute({ claims: { ...claims, requestId: another }, answers: {}, replacements: { invoice: ['F-2'] }, files: [] })).toEqual({ kind: 'ANSWERED', saved: false, problems: { invoice: 'CHANGED' } });
      expect(await values()).toEqual({ invoice: 'F-1', kind: 'other' });
    });

    it('takes nothing from forged replacements of what it did not give, or of fields it does not ask for', async () => {
      await change({ customFields: [value(INVOICE, 'F-AGENT'), value(KIND, 'other'), value(AMOUNT, 5)] });
      tickets.outbox.length = 0;
      const forged = { invoice: ['x'], amount: [''], nope: ['x'], projectId: ['x'], companyId: ['x'] };
      expect(await complete.execute({ claims, answers: { amount: ['9'] }, replacements: forged, files: [] })).toEqual({ kind: 'ANSWERED', saved: false, problems: { invoice: 'CHANGED' } });
      expect(await values()).toEqual({ invoice: 'F-AGENT', kind: 'other', amount: 5 });
      expect(tickets.outbox).toEqual([]);
    });

    it('refuses a file sent again that an agent takes out meanwhile, saves the rest, and takes it the next time', async () => {
      await send({ invoice: ['F-1'], kind: ['damage'] }, [picture('a.png'), picture('b.png')]);
      const [, second] = await photosOf();
      const save = tickets.save.bind(tickets);
      tickets.save = async () => {
        tickets.save = save;
        await byAgent('photos', [second as string]);
        return Err(new ConcurrencyError('Ticket', ticketId));
      };
      expect(await send({ amount: ['5'] }, [picture('a.png')])).toEqual({ kind: 'ANSWERED', saved: true, problems: { photos: 'FILES_LATER' } });
      expect(await values()).toMatchObject({ amount: 5, photos: [second] });
      expect(await send({}, [picture('a.png')])).toMatchObject({ saved: true, problems: {} });
      expect(await photosOf()).toHaveLength(2);
    });

    it('answers again a field an agent emptied while the customer wrote: it is empty, so the link may fill it', async () => {
      await send({ invoice: ['F-1'], kind: ['other'] });
      await change({ customFields: [value(KIND, 'other')] });
      expect(await replace({ invoice: ['F-2'] })).toEqual({ kind: 'ANSWERED', saved: true, problems: {} });
      expect(await values()).toEqual({ invoice: 'F-2', kind: 'other' });
    });

    it('replaces an answer as the same change of the customer through the link, with the value it had, as many times as they need', async () => {
      await send({ invoice: ['F-1'], kind: ['other'] });
      tickets.outbox.length = 0;
      expect(await replace({ invoice: ['F-2'] })).toEqual({ kind: 'ANSWERED', saved: true, problems: {} });
      expect(tickets.outbox).toHaveLength(1);
      expect(tickets.outbox[0]).toMatchObject({ type: 'ticketing.ticket-custom-fields-changed', actor: { type: 'CONTACT', id: JANE }, payload: { origin: 'FIELD_REQUEST', changes: [{ key: 'invoice', from: { value: 'F-1' }, to: { value: 'F-2' } }] } });
      expect(await replace({ invoice: ['F-3'] })).toMatchObject({ saved: true });
      expect(await values()).toEqual({ invoice: 'F-3', kind: 'other' });
    });

    it('changes nothing with a blank replacement: the page never empties a field', async () => {
      await send({ invoice: ['F-1'], kind: ['other'] });
      tickets.outbox.length = 0;
      expect(await replace({ invoice: [''], kind: [' '] })).toEqual({ kind: 'ANSWERED', saved: false, problems: {} });
      expect(await values()).toEqual({ invoice: 'F-1', kind: 'other' });
      expect(tickets.outbox).toEqual([]);
    });

    it('keeps what an agent changed while the customer wrote, says it can no longer be changed, and saves the rest', async () => {
      await send({ invoice: ['F-1'], kind: ['other'] });
      await byAgent('invoice', 'F-AGENT');
      expect(await complete.execute({ claims, answers: { amount: ['5'] }, replacements: { invoice: ['F-2'] }, files: [] })).toEqual({ kind: 'ANSWERED', saved: true, problems: { invoice: 'CHANGED' } });
      expect(await values()).toEqual({ invoice: 'F-AGENT', kind: 'other', amount: 5 });
      const told = (await open({ problems: { invoice: 'CHANGED' }, typed: { invoice: ['F-2'] }, replacing: ['invoice'] })).received;
      expect(told.find((field) => field.key === 'invoice')).toMatchObject({ replaceable: false, room: 0, problem: 'CHANGED' });
    });

    it('decides it again when the agent wins the write', async () => {
      await send({ invoice: ['F-1'], kind: ['other'] });
      agentWinsWith('invoice', 'F-AGENT');
      expect(await replace({ invoice: ['F-2'], kind: ['damage'] })).toEqual({ kind: 'ANSWERED', saved: true, problems: { invoice: 'CHANGED' } });
      expect(await values()).toEqual({ invoice: 'F-AGENT', kind: 'damage' });
    });

    it('keeps the answer there was when the new one does not fit, and shows it open with what was typed', async () => {
      await send({ invoice: ['F-1'], kind: ['other'], amount: ['5'] });
      expect(await replace({ amount: ['mucho'] })).toEqual({ kind: 'ANSWERED', saved: false, problems: { amount: 'TYPE' } });
      expect(await values()).toMatchObject({ amount: 5 });
      const view = await open({ problems: { amount: 'TYPE' }, typed: { amount: ['mucho'], invoice: ['F-1'] }, replacing: ['amount'] });
      expect(view.received.map(({ key, problem, replacing, typed }) => ({ key, problem, replacing, typed }))).toEqual([
        { key: 'amount', problem: 'TYPE', replacing: true, typed: ['mucho'] },
        { key: 'invoice', problem: null, replacing: false, typed: [] },
        { key: 'kind', problem: null, replacing: false, typed: [] },
      ]);
    });

    it('asks next for a field the new answer makes required', async () => {
      await send({ invoice: ['F-1'], kind: ['other'] });
      expect(await replace({ kind: ['damage'] })).toEqual({ kind: 'ANSWERED', saved: true, problems: {} });
      expect((await shown()).required).toEqual(['photos']);
    });

    describe('its files', () => {
      beforeEach(async () => {
        await send({ invoice: ['F-1'], kind: ['damage'] }, [png('a.png')]);
        tickets.outbox.length = 0;
      });

      it('adds them to the ones the customer sent, which stay theirs, and says how many more there is room for', async () => {
        const [first] = await photosOf();
        expect((await offered()).find(({ key }) => key === 'photos')).toEqual({ key: 'photos', replaceable: true, room: 1 });
        expect(await send({}, [jpg()])).toEqual({ kind: 'ANSWERED', saved: true, problems: {} });
        expect(await photosOf()).toEqual([first, expect.any(String)]);
        expect(await attachments.findInFields(ticketId)).toHaveLength(2);
        expect((await offered()).find(({ key }) => key === 'photos')).toEqual({ key: 'photos', replaceable: true, room: 0 });
      });

      it('adds them to the ones of an agent, which does not make the field replaceable', async () => {
        await byAgent('photos');
        const [first] = await photosOf();
        expect((await offered()).find(({ key }) => key === 'photos')).toEqual({ key: 'photos', replaceable: false, room: 1 });
        expect(await replace({}, [own(jpg())])).toEqual({ kind: 'ANSWERED', saved: false, problems: { photos: 'CHANGED' } });
        expect(await attachments.countPendingOfContact(JANE)).toBe(0);
        expect(await send({}, [jpg()])).toEqual({ kind: 'ANSWERED', saved: true, problems: {} });
        expect(await photosOf()).toEqual([first, expect.any(String)]);
        expect((await offered()).some(({ key }) => key === 'photos')).toBe(false);
      });

      it('counts the room again on saving, and stores nothing past it', async () => {
        expect(await send({}, [jpg('b.jpg'), jpg('c.jpg')])).toEqual({ kind: 'ANSWERED', saved: false, problems: { photos: 'TOO_MANY_FILES' } });
        await send({}, [jpg()]);
        expect(await send({}, [{ key: 'photos', filename: 'd.png', content: Buffer.concat([FILES.png, Buffer.from('d')]) }])).toEqual({ kind: 'ANSWERED', saved: false, problems: { photos: 'FILES_FULL' } });
        expect(await attachments.countPendingOfContact(JANE)).toBe(0);
        expect(await photosOf()).toHaveLength(2);
      });

      it('gives the new ones the place of all there were, which stay in the ticket for the agent', async () => {
        await send({}, [jpg('b.jpg')]);
        const before = await photosOf();
        expect(await replace({}, [own(picture('c.png'))])).toEqual({ kind: 'ANSWERED', saved: true, problems: {} });
        const after = await photosOf();
        expect(after).toHaveLength(1);
        expect(before).not.toContain(after[0]);
        for (const row of await attachments.findByIds(before)) {
          expect(row.toSnapshot()).toMatchObject({ state: AttachmentState.LINKED, ticketId });
          expect(row.customFieldId).toBeUndefined();
        }
      });

      it('leaves the new files of both when they are added and replaced at once', async () => {
        const [first] = await photosOf();
        expect(await complete.execute({ claims, answers: {}, replacements: {}, files: [jpg('added.jpg'), own(picture('new.png'))] })).toEqual({ kind: 'ANSWERED', saved: true, problems: {} });
        const names = (await attachments.findByIds(await photosOf())).map((row) => (row.toSnapshot() as { filename: string }).filename);
        expect(names.sort()).toEqual(['added.jpg', 'new.png']);
        expect(await photosOf()).not.toContain(first);
      });

      it('takes the same form sent twice once: the files it already has are not added again', async () => {
        expect(await send({}, [png('a.png')])).toEqual({ kind: 'ANSWERED', saved: true, problems: {} });
        expect(await photosOf()).toHaveLength(1);
        expect(tickets.outbox).toEqual([]);
        expect(await attachments.countPendingOfContact(JANE)).toBe(0);
      });

      it('takes the same replacement sent twice once, and keeps the ones the field already has', async () => {
        const [first] = await photosOf();
        await replace({}, [own(picture('c.png'))]);
        const once = await photosOf();
        tickets.outbox.length = 0;
        expect(await replace({}, [own(picture('c.png'))])).toEqual({ kind: 'ANSWERED', saved: true, problems: {} });
        expect(await photosOf()).toEqual(once);
        expect(once).not.toContain(first);
        expect(tickets.outbox).toEqual([]);
      });

      it('leaves the files that go out of the quota of the ticket', async () => {
        const plans = aCustomField({ id: f(10), key: 'plans', type: 'FILE', maxFiles: 10 });
        forms.define(PRODUCT, [INVOICE, plans]);
        const nine = Array.from({ length: 9 }, (_, n) => picture(`${String(n)}.png`, 'plans'));
        expect(await send({}, nine)).toMatchObject({ saved: true, problems: {} });
        expect(await replace({}, Array.from({ length: 9 }, (_, n) => own(picture(`new-${String(n)}.png`, 'plans'))))).toEqual({ kind: 'ANSWERED', saved: true, problems: {} });
        expect((await values())['plans']).toHaveLength(9);
      });

      it('stops who replaced four times what the ticket takes before storing anything, and saves the rest', async () => {
        const [first] = await photosOf();
        const replaced = (await attachments.findByIds([first as string]))[0] as Attachment;
        expectOk(replaced.takeOutOfField(PHOTOS.id));
        for (let n = 0; n < 38; n += 1) await attachments.add(Attachment.fromSnapshot({ ...(replaced.toSnapshot() as StoredAttachmentSnapshot), id: ids.next() }));
        expect(await replace({}, [own(picture('40.png'))])).toEqual({ kind: 'ANSWERED', saved: true, problems: {} });
        const last = await photosOf();
        expect(await replace({ invoice: ['F-2'] }, [own(picture('41.png'))])).toEqual({ kind: 'ANSWERED', saved: true, problems: { photos: 'TOO_MANY_CHANGES' } });
        expect(await photosOf()).toEqual(last);
        expect(await values()).toMatchObject({ invoice: 'F-2' });
        expect(await attachments.countPendingOfContact(JANE)).toBe(0);
        expect(await replace({}, [own(picture('40.png'))])).toMatchObject({ problems: {} }); // the one it has brings nothing new
      });
    });
  });

  it('shows again what the customer typed in the fields that were refused, with their problem, and nothing else', async () => {
    const problems = { amount: 'TYPE', kind: 'REQUIRED', projectId: 'TYPE' } as const;
    const view = await open({ problems, typed: { amount: ['mucho'], invoice: ['F-1'], projectId: ['p-1'] } });
    expect(view.optional.find((field) => field.key === 'amount')).toMatchObject({ problem: 'TYPE', typed: ['mucho'] });
    expect(view.required.find((field) => field.key === 'kind')).toMatchObject({ problem: 'REQUIRED', typed: [] });
    expect(view.required.find((field) => field.key === 'invoice')).toMatchObject({ problem: null, typed: [] });
    expect(JSON.stringify(view)).not.toContain('p-1');
  });
});
