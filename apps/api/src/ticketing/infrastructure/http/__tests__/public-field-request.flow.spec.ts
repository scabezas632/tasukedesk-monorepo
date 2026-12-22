import { randomBytes } from 'node:crypto';
import { EventEmitter } from 'node:events';
import type { INestApplication } from '@nestjs/common';
import { VersioningType } from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { BudgetRateLimiter } from '../../../../../test/fakes/fake-rate-limiter.js';
import { aCustomField, FakeCustomFieldFormDirectory, FakePublicPageAppearanceDirectory, FakeReplySettingsDirectory, FakeStatusDirectory } from '../../../../../test/fakes/fake-ticketing-ports.js';
import { InMemoryAttachmentRepository } from '../../../../../test/in-memory/in-memory-attachment.repository.js';
import { InMemoryAttachmentStore } from '../../../../../test/in-memory/in-memory-attachment.store.js';
import { InMemoryFieldRequestLinkStore } from '../../../../../test/in-memory/in-memory-field-request-link.store.js';
import { InMemoryFieldRequestLog } from '../../../../../test/in-memory/in-memory-field-request.log.js';
import { InMemoryScheduler } from '../../../../../test/in-memory/in-memory-scheduler.js';
import { InMemoryTicketRepository } from '../../../../../test/in-memory/in-memory-ticket.repository.js';
import { InMemoryUnitOfWork } from '../../../../../test/in-memory/in-memory-unit-of-work.js';
import { FILES } from '../../../../../test/support/files.js';
import { expectOk } from '../../../../../test/support/result.js';
import { OTHER_TENANT_ID, TEST_TENANT_ID, testTenants } from '../../../../../test/support/tenant.js';
import { createSatisfactionSurveyTokenIssuer } from '../../../../satisfaction/infrastructure/crypto/jose-satisfaction-survey-token.js';
import { FIELD_REQUEST_PATH } from '../../../../shared/kernel/field-request-link.js';
import { ProblemDetailsFilter } from '../../../../shared/infrastructure/http/problem-details.filter.js';
import { TENANT_CONTEXT } from '../../../../shared/infrastructure/tenancy/tenancy.tokens.js';
import { createKeyedHasher } from '../../../../shared/infrastructure/secrets/keyed-hasher.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { StatusCategory } from '../../../../shared/kernel/status-category.js';
import type { TenantId } from '../../../../shared/kernel/tenant-id.js';
import { CompleteFieldRequest } from '../../../application/complete-field-request.js';
import { GetFieldRequestPage } from '../../../application/get-field-request-page.js';
import type { MalwareScanner } from '../../../application/ports/malware.scanner.js';
import { UploadCustomerAttachment } from '../../../application/upload-customer-attachment.js';
import { AttachmentLimits, ScanStatus } from '../../../domain/attachment.js';
import { DEFAULT_ATTACHMENT_TYPES } from '../../../domain/attachment-type.js';
import { Ticket } from '../../../domain/ticket.js';
import { TicketNumber } from '../../../domain/ticket-number.js';
import { FIELD_REQUEST_RATE_LIMITER, FIELD_REQUEST_TOKENS } from '../../../ticketing.tokens.js';
import { attachmentsConfig } from '../../attachments/attachments.config.js';
import { createFieldRequestTokens } from '../../links/field-request-tokens.js';
import { UploadMemoryBudget } from '../upload-memory-budget.js';
import { PublicFieldRequestController } from '../public-field-request.controller.js';

const LINK_WORKS_UNTIL = new Date('2099-01-01T00:00:00.000Z');
const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const TEAM = '00000000-0000-7000-8000-0000000000b1';
const STATUS = '00000000-0000-7000-8000-0000000000c1';
const SOLVED = '00000000-0000-7000-8000-0000000000c2';
const JANE = '00000000-0000-7000-8000-0000000000c9';
const f = (n: number): string => `00000000-0000-7000-8000-00000000f0${String(n).padStart(2, '0')}`;
const KEY = randomBytes(32);
const config = { keyring: { activeKeyId: 'k1', keys: [{ id: 'k1', key: KEY }] } };

const INVOICE = aCustomField({ id: f(1), key: 'invoice', label: 'Número de factura', defaultRule: 'REQUIRED' });
const NOTE = aCustomField({ id: f(2), key: 'note', label: 'Nota' });
const PHOTOS = aCustomField({ id: f(3), key: 'photos', label: 'Fotos', type: 'FILE', maxFiles: 2, accepts: ['IMAGE'] });
const SUGG = aCustomField({ id: f(4), key: 'suggested', label: 'Sugerido', fill: 'SUGGESTED' });
const PROJECT = aCustomField({ id: f(5), key: 'projectId', label: 'Obra', type: 'SELECT', source: 'HOST', defaultRule: 'REQUIRED' });
const COMPANY = aCustomField({ id: f(6), key: 'companyId', label: 'Empresa', fill: 'CONTEXT', trust: 'TOKEN' });
const STOPPED = aCustomField({ id: f(8), key: 'stopped', label: '¿Está detenida la obra?', type: 'CHECKBOX' });
const HIDDEN = aCustomField({ id: f(7), key: 'hiddenOne', label: 'Oculto', defaultRule: 'HIDDEN' });

/** ADR-0145 §6, §9: the page with its real tokens, guards and use cases, over HTTP: what each piece promises alone holds for a request that tries to get around it. */
describe('the page of a field request, whole', () => {
  let app: INestApplication;
  /** The one the in-memory stores read, so a link only finds what its organization has. */
  const tenants = testTenants;
  /** Shared by the page and its use cases, as the installation's are; each test starts from the defaults. */
  const limits = { ...AttachmentLimits.DEFAULTS };
  const memory = new UploadMemoryBudget(100 * 1024 * 1024, 20);
  const links = new InMemoryFieldRequestLinkStore();
  const clock = new FakeClock(new Date('2026-12-14T12:00:00.000Z'));
  const tokens = createFieldRequestTokens(createKeyedHasher(config), links, clock);
  const ids = new FakeIdGenerator();
  let counter = 0;
  let requestId: string;
  let tickets: InMemoryTicketRepository;
  let requests: InMemoryFieldRequestLog;
  let attachments: InMemoryAttachmentRepository;
  let ticketId: string;
  const server = () => request(app.getHttpServer() as never);
  const mint = (over: { requestId?: string; tenantId?: TenantId } = {}) => tokens.issue({ requestId: over.requestId ?? requestId, tenantId: over.tenantId ?? TEST_TENANT_ID, expiresAt: LINK_WORKS_UNTIL });
  const ask = (over: { id?: string; expiresAt?: Date | null } = {}) => requests.record({ id: requestId, ticketId, contactId: JANE, ruleId: null, fieldIds: [INVOICE.id], requestedAt: clock.now(), expiresAt: LINK_WORKS_UNTIL, ...over });
  const stored = async (): Promise<Ticket> => (await tickets.findById(ticketId)).unwrap();
  const change = async (override: Record<string, unknown>) => {
    expectOk(await tickets.save(Ticket.fromSnapshot({ ...(await stored()).toSnapshot(), ...override })));
    tickets.outbox.length = 0;
  };

  beforeAll(async () => {
    tickets = new InMemoryTicketRepository();
    requests = new InMemoryFieldRequestLog();
    attachments = new InMemoryAttachmentRepository();
    const statuses = new FakeStatusDirectory();
    statuses.set(PRODUCT, STATUS, StatusCategory.OPEN);
    statuses.set(PRODUCT, SOLVED, StatusCategory.SOLVED);
    const forms = new FakeCustomFieldFormDirectory();
    forms.define(PRODUCT, [INVOICE, NOTE, PHOTOS, SUGG, PROJECT, COMPANY, HIDDEN, STOPPED]);
    const settings = new FakeReplySettingsDirectory();
    settings.set(PRODUCT, 'iBuilder');
    const contexts = new DefaultDomainContextFactory(clock, ids);
    const scanner: MalwareScanner = { scan: () => Promise.resolve(ScanStatus.NOT_SCANNED) };
    const deps = { requests, tickets, statuses, forms, clock };
    const uploads = new BudgetRateLimiter(30, 120);
    const appearances = new FakePublicPageAppearanceDirectory();
    appearances.set(PRODUCT, { logo: { light: 'https://desk.example.com/LOGO', dark: null } });
    const page = new GetFieldRequestPage({ ...deps, replySettings: settings, appearances });
    const complete = new CompleteFieldRequest({
      ...deps, unitOfWork: new InMemoryUnitOfWork(), contexts, files: { attachments, limits }, allowedTypes: DEFAULT_ATTACHMENT_TYPES,
      upload: new UploadCustomerAttachment({ attachments, store: new InMemoryAttachmentStore(), scanner, scheduler: new InMemoryScheduler(ids), contexts, limits, allowedTypes: DEFAULT_ATTACHMENT_TYPES, rateLimiter: uploads, maxPendingPerContact: 20 }),
    });
    const module = await Test.createTestingModule({
      controllers: [PublicFieldRequestController],
      providers: [
        { provide: GetFieldRequestPage, useValue: page },
        { provide: CompleteFieldRequest, useValue: complete },
        { provide: FIELD_REQUEST_TOKENS, useValue: tokens },
        { provide: FIELD_REQUEST_RATE_LIMITER, useValue: new BudgetRateLimiter(100000, 60) },
        { provide: TENANT_CONTEXT, useValue: tenants },
        { provide: UploadMemoryBudget, useValue: memory },
        { provide: attachmentsConfig.KEY, useValue: { limits: { ...limits, maxCustomerBytes: 35 * 1024 * 1024 }, extraTypes: [] } },
      ],
    }).compile();
    const nest = module.createNestApplication<NestExpressApplication>();
    nest.enableVersioning({ type: VersioningType.URI, prefix: 'v' });
    nest.use((_req: unknown, _res: unknown, next: () => void) => void tenants.open(() => Promise.resolve(next())));
    nest.useGlobalFilters(new ProblemDetailsFilter(module.get(HttpAdapterHost), 'https://desk.example.com/problems'));
    await nest.init();
    app = nest;
  });
  afterAll(() => app.close());

  beforeEach(async () => {
    Object.assign(limits, { maxCustomerBytes: undefined });
    requestId = ids.next();
    tickets.outbox.length = 0;
    const opened = expectOk(Ticket.open(
      { number: expectOk(TicketNumber.of('IBU', 1042 + (counter += 1))), productId: PRODUCT, ownerTeamId: TEAM, statusId: STATUS, workflowVersion: 1, source: 'EMAIL', topicId: null, contactId: JANE,
        contact: { displayName: 'Jane Doe', email: 'jane@acme.example.com', companyId: null }, firstMessageId: ids.next(), firstMessageBody: 'Mi factura llegó con un error SECRETO' },
      new DefaultDomainContextFactory(clock, ids).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } }),
    ));
    ticketId = opened.id;
    expectOk(await tickets.save(Ticket.fromSnapshot({ ...opened.toSnapshot(), version: 0 })));
    tickets.outbox.length = 0;
    await ask();
  });

  const address = (token: string): string => `${FIELD_REQUEST_PATH}${encodeURIComponent(token)}`;
  const written = async (): Promise<Record<string, unknown>> => Object.fromEntries((await stored()).customFields.map((field) => [field.key, field.value]));

  it('answers one same page to every token that is not one and to every link that stopped working, and writes nothing', async () => {
    const good = await mint();
    const reference = (await server().get(address('garbage')).expect(200)).text;
    expect(reference).toContain('Este enlace ya no está disponible');
    expect(reference).not.toContain('LOGO');
    const refuses = async (name: string, token: string): Promise<void> => {
      const shown = await server().get(address(token));
      const sent = await server().post(address(token)).field('f.invoice', 'HACK').attach('f.photos', FILES.png, 'a.png');
      expect([name, shown.status, shown.text === reference, sent.status, sent.text === reference]).toEqual([name, 200, true, 200, true]);
    };
    await refuses('a survey token of the same key', await createSatisfactionSurveyTokenIssuer(config).issue({ surveyId: requestId, tenantId: TEST_TENANT_ID, expiresAt: LINK_WORKS_UNTIL }));
    await refuses('one of another installation', await createFieldRequestTokens(createKeyedHasher({ keyring: { activeKeyId: 'k1', keys: [{ id: 'k1', key: randomBytes(32) }] } }), new InMemoryFieldRequestLinkStore(), clock).issue({ requestId, tenantId: TEST_TENANT_ID, expiresAt: LINK_WORKS_UNTIL }));
    const [expired, unlinked] = [ids.next(), ids.next()];
    await ask({ id: expired, expiresAt: clock.now() });
    await refuses('an expired one', await mint({ requestId: expired }));
    await ask({ id: unlinked, expiresAt: null });
    await refuses('one of a request whose e-mail had no link', await mint({ requestId: unlinked }));
    await refuses('one of a request nobody made', await mint({ requestId: ids.next() }));
    await refuses('one of the same request in another organization', await mint({ tenantId: OTHER_TENANT_ID }));
    await refuses('the id of the request', requestId);
    await refuses('what the database keeps of it', [...links.entries.keys()][0] as string);
    await refuses('one with another letter', `${good.slice(0, -1)}${good.endsWith('A') ? 'Q' : 'A'}`);
    await refuses('one cut short', good.slice(0, -1));
    await refuses('one with something after', `${good}.`);

    await change({ state: { type: 'PRODUCT', statusId: SOLVED, statusCategory: StatusCategory.SOLVED, workflowVersion: 1 } });
    await refuses('a solved ticket', good);
    await change({ state: { type: 'DISCARDED', reason: 'SPAM', discardedAt: clock.now(), previous: { statusId: STATUS, statusCategory: StatusCategory.OPEN, workflowVersion: 1 } } });
    await refuses('a discarded ticket', good);
    await change({ state: { type: 'PRODUCT', statusId: STATUS, statusCategory: StatusCategory.OPEN, workflowVersion: 1 }, contactId: '00000000-0000-7000-8000-0000000000ca' });
    await refuses('a ticket of another contact', good);
    expect(await written()).toEqual({});
  });

  it('shows the fields the customer can answer and nothing else of the ticket', async () => {
    const page = await server().get(address(await mint())).expect(200);
    expect([...page.text.matchAll(/ name="([^"]+)"/g)].map((match) => match[1]).filter((name) => name?.startsWith('f.'))).toEqual(['f.invoice', 'f.note', 'f.photos', 'f.stopped', 'f.stopped', 'f.stopped']);
    for (const secret of ['SECRETO', 'Jane', 'jane@', 'acme', 'Obra', 'Empresa', 'Sugerido', 'Oculto']) expect(page.text).not.toContain(secret);
  });

  it('writes only the fields it offers, whatever else a request names, and changes nothing else of the ticket', async () => {
    const before = (await stored()).toSnapshot();
    const sent = server().post(address(await mint()));
    for (const [name, value] of [['f.invoice', 'F-1'], ['f.suggested', 'x'], ['f.projectId', 'x'], ['f.companyId', 'x'], ['f.hiddenOne', 'x'], ['f.constructor', 'x'], ['f.__proto__', 'x'], ['invoice', 'x'], ['f.note', 'n']] as const) sent.field(name, value);
    await sent.expect(303);
    expect(await written()).toEqual({ invoice: 'F-1', note: 'n' });
    expect(tickets.outbox.map((event) => [event.type, event.actor, (event.payload as { origin?: string }).origin])).toEqual([['ticketing.ticket-custom-fields-changed', expect.objectContaining({ type: 'CONTACT', id: JANE }), 'FIELD_REQUEST']]);
    const same = (snapshot: typeof before) => ({ ...snapshot, customFields: [], version: 0, updatedAt: null });
    expect(same((await stored()).toSnapshot())).toEqual(same(before));
  });

  it('takes the blank answer an optional yes or no starts with as no answer, and a no as a no', async () => {
    const url = address(await mint());
    await server().post(url).field('f.invoice', 'F-1').field('f.stopped', '').expect(303);
    expect(await written()).toEqual({ invoice: 'F-1' });
    await server().post(url).field('f.stopped', 'false').expect(303);
    expect(await written()).toEqual({ invoice: 'F-1', stopped: false });
  });

  it('takes a file as large as the installation lets a customer send, and says that limit (ADR-0162 §1)', async () => {
    Object.assign(limits, { maxCustomerBytes: 35 * 1024 * 1024 });
    const url = address(await mint());
    expect((await server().get(url).expect(200)).text).toContain('35 MB');
    const photo = Buffer.concat([FILES.png, Buffer.alloc(30 * 1024 * 1024)]);
    await server().post(url).field('f.invoice', 'F-1').attach('f.photos', photo, 'obra.png').expect(303);
    expect((await attachments.findInFields(ticketId)).map((file) => file.size)).toEqual([photo.length]);
  });

  it('asks to send a form with large files again, reading nothing, while there is no room for them, and still takes a small one (ADR-0162 §4)', async () => {
    const url = address(await mint());
    const all = await memory.reserve(100 * 1024 * 1024, Object.assign(new EventEmitter(), { destroyed: false }));
    try {
      const answer = await server().post(url).field('f.invoice', 'F-1').attach('f.document', Buffer.alloc(2 * 1024 * 1024), 'a.pdf').expect(200);
      expect(answer.text).toContain('role="alert"');
      expect(await written()).toEqual({});
      await server().post(url).field('f.invoice', 'F-1').expect(303);
    } finally {
      all?.release();
    }
  });

  it('keeps one answer and one file when the form is sent twice at once', async () => {
    const url = address(await mint());
    await Promise.all(['A', 'B'].map((answer) => server().post(url).field('f.invoice', answer).attach('f.photos', FILES.png, `${answer}.png`)));
    const { invoice, photos } = await written();
    expect(['A', 'B']).toContain(invoice);
    expect(photos).toHaveLength(1);
    expect(await attachments.findInFields(ticketId)).toHaveLength(1);
  });

  describe('after sending (ADR-0163 §8)', () => {
    const second = Buffer.concat([FILES.png, Buffer.from('second')]);

    it('lets the customer replace an answer and add a file from the page it ends in, and shows neither', async () => {
      const url = address(await mint());
      await server().post(url).field('f.invoice', 'F-SECRET-1').attach('f.photos', FILES.png, 'SECRET-a.png').expect(303);
      const [first] = (await written())['photos'] as string[];
      const page = (await server().get(`${url}?saved=1`).expect(200)).text;
      expect(page).toContain('name="r.invoice"');
      expect(page).toContain('Tienes hasta el');
      expect(page).not.toContain('SECRET');
      await server().post(url).field('r.invoice', 'F-2').attach('r.photos', second, 'SECRET-b.png').expect(303);
      const now = await written();
      expect(now['invoice']).toBe('F-2');
      expect(now['photos']).toHaveLength(1);
      expect(now['photos']).not.toContain(first);
    });

    it('keeps what an agent changed while the page was open, and says so', async () => {
      const url = address(await mint());
      await server().post(url).field('f.invoice', 'F-1').expect(303);
      await change({ customFields: (await stored()).customFields.map(({ fieldId, key, type, fill }) => ({ fieldId, key, type, fill, value: 'F-AGENT' })) });
      const answer = await server().post(url).field('r.invoice', 'F-2').expect(200);
      expect(answer.text).toContain('Este dato ya no se puede cambiar.');
      expect(answer.text).not.toMatch(/F-AGENT|r\.invoice/);
      expect(await written()).toEqual({ invoice: 'F-AGENT' });
    });

    it('leaves one file of a replacement sent twice at once', async () => {
      const url = address(await mint());
      await server().post(url).field('f.invoice', 'F-1').attach('f.photos', FILES.png, 'a.png').expect(303);
      await Promise.all([1, 2].map(() => server().post(url).attach('r.photos', second, 'b.png').expect(303)));
      expect((await written())['photos']).toHaveLength(1);
      expect(await attachments.findInFields(ticketId)).toHaveLength(1);
    });
  });

  const part = (disposition: string, value = 'v'): string => `--x\r\n${disposition}\r\n\r\n${value}\r\n`;
  const many = (count: number, disposition: (n: number) => string): string => Array.from({ length: count }, (_, n) => part(disposition(n))).join('');
  it.each<[string, string, string]>([
    ['has no boundary', 'multipart/form-data', 'abc'],
    ['has a broken part', 'multipart/form-data; boundary=x', `${part('Content-Disposition form-data; name="f.invoice"')}--x--\r\n`],
    ['has a part with no name', 'multipart/form-data; boundary=x', `${part('Content-Disposition: form-data')}--x--\r\n`],
    ['has another boundary', 'multipart/form-data; boundary=y', `${part('Content-Disposition: form-data; name="f.invoice"')}--x--\r\n`],
    ['has too many answers', 'multipart/form-data; boundary=x', `${many(1001, (n) => `Content-Disposition: form-data; name="f.k${String(n)}"`)}--x--\r\n`],
    ['has too many files', 'multipart/form-data; boundary=x', `${many(101, (n) => `Content-Disposition: form-data; name="f.photos"; filename="${String(n)}.png"`)}--x--\r\n`],
  ])('answers the page, never a failure, to a body that %s', async (_, type, body) => {
    const answer = await server().post(address(await mint())).set('Content-Type', type).send(body);
    expect([200, 303]).toContain(answer.status);
    expect(await written()).toEqual({});
  });
});
