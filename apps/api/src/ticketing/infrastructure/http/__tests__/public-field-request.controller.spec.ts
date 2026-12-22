import { createHash } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { VersioningType } from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { FILES } from '../../../../../test/support/files.js';
import { BudgetRateLimiter } from '../../../../../test/fakes/fake-rate-limiter.js';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { ProblemDetailsFilter } from '../../../../shared/infrastructure/http/problem-details.filter.js';
import { TENANT_CONTEXT } from '../../../../shared/infrastructure/tenancy/tenancy.tokens.js';
import { TenantContext } from '../../../../shared/infrastructure/tenancy/tenant-context.js';
import { CompleteFieldRequest } from '../../../application/complete-field-request.js';
import type { CompleteFieldRequestCommand, CompleteFieldRequestOutcome } from '../../../application/complete-field-request.js';
import { GetFieldRequestPage } from '../../../application/get-field-request-page.js';
import type { FieldRequestPageView, GetFieldRequestPageQuery } from '../../../application/get-field-request-page.js';
import { DEFAULT_PUBLIC_PAGE_APPEARANCE } from '../../../../shared/kernel/public-page-appearance.js';
import { FIELD_REQUEST_RATE_LIMITER, FIELD_REQUEST_TOKENS } from '../../../ticketing.tokens.js';
import { attachmentsConfig } from '../../attachments/attachments.config.js';
import { FIELD_REQUEST_SCRIPT_SOURCE } from '../field-request-page.script.js';
import { PublicFieldRequestController } from '../public-field-request.controller.js';
import { UploadMemoryBudget } from '../upload-memory-budget.js';

const REQUEST = '00000000-0000-7000-8000-0000000000e1';
const CLAIMS = { requestId: REQUEST, tenantId: TEST_TENANT_ID };
/** The browser adds it to the address it has, so it keeps the path the proxy serves the API under, which the API does not see. */
const OWN_ADDRESS = './good.token';
const URL = '/v1/public/field-requests/good.token';

/** ADR-0145 §6, §9: the public route, with the real guards, body reader and headers over fake use cases. */
describe('the public route of a field request', () => {
  let app: INestApplication;
  let limiter: BudgetRateLimiter;
  const show = vi.fn<(query: GetFieldRequestPageQuery) => Promise<FieldRequestPageView>>();
  const complete = vi.fn<(command: CompleteFieldRequestCommand) => Promise<CompleteFieldRequestOutcome>>();
  const server = () => request(app.getHttpServer() as never);
  const tenants = new TenantContext();

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [PublicFieldRequestController],
      providers: [
        { provide: GetFieldRequestPage, useValue: { execute: show } },
        { provide: CompleteFieldRequest, useValue: { execute: complete } },
        { provide: FIELD_REQUEST_TOKENS, useValue: { verify: (token: string) => Promise.resolve(token === 'good.token' ? CLAIMS : undefined) } },
        { provide: FIELD_REQUEST_RATE_LIMITER, useValue: { consume: (key: string) => limiter.consume(key) } },
        { provide: TENANT_CONTEXT, useValue: tenants },
        { provide: UploadMemoryBudget, useValue: new UploadMemoryBudget() },
        { provide: attachmentsConfig.KEY, useValue: { limits: { maxFileBytes: 100, maxFieldBytes: 150, maxFieldFiles: 10 }, extraTypes: [] } },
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
  beforeEach(() => {
    limiter = new BudgetRateLimiter(100, 60);
    show.mockReset().mockImplementation((query) => Promise.resolve({
      state: query.claims === undefined ? 'UNAVAILABLE' : 'FORM', locale: 'es', productName: 'iBuilder', ticketNumber: 'IBU-1', appearance: DEFAULT_PUBLIC_PAGE_APPEARANCE, saved: query.saved, expiresAt: null, optional: [], received: [],
      required: [{ key: 'invoice', definition: { label: 'Factura', help: null, type: 'TEXT', options: [] }, problem: query.problems?.['invoice'] ?? null, typed: query.typed?.['invoice'] ?? [] }],
    }));
    complete.mockReset().mockResolvedValue({ kind: 'ANSWERED', saved: true, problems: {} });
  });

  it('shows the page of the token, in the language the browser asks for, and completes nothing', async () => {
    const answer = await server().get(URL).set('Accept-Language', 'es-CL').expect(200);
    expect(answer.headers['content-type']).toBe('text/html; charset=utf-8');
    expect(answer.text).toContain(`action="${OWN_ADDRESS}"`);
    expect(show).toHaveBeenCalledWith({ claims: CLAIMS, acceptLanguage: 'es-CL', saved: false });
    expect(complete).not.toHaveBeenCalled();
    await server().get(`${URL}?saved=1`).expect(200);
    expect(show).toHaveBeenLastCalledWith(expect.objectContaining({ saved: true }));
  });

  it.each([['GET'], ['POST']])('keeps the token out of caches, referrers, frames and other sites on %s', async (method) => {
    complete.mockResolvedValue({ kind: 'ANSWERED', saved: false, problems: { invoice: 'REQUIRED' } });
    const answer = await (method === 'GET' ? server().get(URL) : server().post(URL).field('f.invoice', '')).expect(200);
    expect(answer.headers).toMatchObject({ 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', 'x-content-type-options': 'nosniff', 'x-robots-tag': 'noindex' });
    expect(answer.headers['content-security-policy']).toBe(`default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'; script-src ${FIELD_REQUEST_SCRIPT_SOURCE}; connect-src 'self'`);
  });

  it('lets the browser run the script it sends, by its hash, and no other (ADR-0163 §9)', async () => {
    show.mockResolvedValue({ state: 'FORM', locale: 'es', productName: 'iBuilder', ticketNumber: 'IBU-1', appearance: DEFAULT_PUBLIC_PAGE_APPEARANCE, saved: false, expiresAt: null, optional: [], received: [],
      required: [{ key: 'photos', definition: { label: 'Fotos', help: null, type: 'FILE', options: [] }, problem: null, typed: [] }] });
    const { text, headers } = await server().get(URL).expect(200);
    const scripts = [...text.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)].map(([, code = '']) => `'sha256-${createHash('sha256').update(code).digest('base64')}'`);
    expect(scripts).toHaveLength(1);
    expect(/script-src ([^;]+)/.exec(headers['content-security-policy'] ?? '')?.[1]).toBe(scripts[0]);
  });

  it('gives the use case the answers and the files by field, and sends the browser to the page after saving', async () => {
    const answer = await server().post(URL).field('f.invoice', 'F-1').field('f.areas', 'a').field('f.areas', 'b').field('other', 'x').attach('f.photos', FILES.png.subarray(0, 40), 'Año 1.png').expect(303);
    expect(answer.headers['location']).toBe(`${OWN_ADDRESS}?saved=1`);
    const [command] = complete.mock.calls[0] as [CompleteFieldRequestCommand];
    expect(command.claims).toEqual(CLAIMS);
    expect(command.answers).toEqual({ invoice: ['F-1'], areas: ['a', 'b'] });
    expect(command.files).toHaveLength(1);
    expect(command.files[0]).toMatchObject({ key: 'photos', filename: 'Año 1.png' });
    expect(Buffer.from(command.files[0]?.content as Uint8Array).equals(FILES.png.subarray(0, 40))).toBe(true);
  });

  it('does not thank for an empty form', async () => {
    complete.mockResolvedValue({ kind: 'ANSWERED', saved: false, problems: {} });
    expect((await server().post(URL).field('f.invoice', '').expect(303)).headers['location']).toBe(OWN_ADDRESS);
  });

  it('shows the page again with what was refused and what was typed in it', async () => {
    complete.mockResolvedValue({ kind: 'ANSWERED', saved: true, problems: { invoice: 'TOO_LONG' } });
    const answer = await server().post(URL).field('f.invoice', 'muy largo').expect(200);
    expect(show).toHaveBeenCalledWith({ claims: CLAIMS, acceptLanguage: undefined, saved: false, problems: { invoice: 'TOO_LONG' }, typed: { invoice: ['muy largo'] }, replacing: [] });
    expect(answer.text).toContain('value="muy largo"');
    expect(answer.text).toContain('Guardamos lo demás');
  });

  it('tells the answers that replace another from the ones that fill a field, texts and files (ADR-0163 §8)', async () => {
    complete.mockResolvedValue({ kind: 'ANSWERED', saved: false, problems: { invoice: 'TOO_LONG' } });
    const { status } = await server().post(URL).field('f.note', 'n').field('r.invoice', 'F-2').field('r.', 'x').field('rf.invoice', 'x').attach('f.photos', FILES.png.subarray(0, 40), 'a.png').attach('r.photos', FILES.png.subarray(0, 40), 'b.png');
    expect(status).toBe(200);
    const [command] = complete.mock.calls[0] as [CompleteFieldRequestCommand];
    expect(command).toMatchObject({ answers: { note: ['n'] }, replacements: { invoice: ['F-2'] } });
    expect(Object.keys(command.replacements ?? {})).toEqual(['invoice']);
    expect(command.files.map(({ key, filename, replaces }) => [key, filename, replaces])).toEqual([['photos', 'a.png', false], ['photos', 'b.png', true]]);
    expect(show).toHaveBeenCalledWith(expect.objectContaining({ typed: { note: ['n'], invoice: ['F-2'] }, replacing: ['invoice', 'photos'] }));
  });

  it('marks the files past the limits instead of losing the other answers, and keeps none of their bytes', async () => {
    await server().post(URL).field('f.invoice', 'F-1').attach('f.big', Buffer.alloc(101), 'big.png').attach('f.a', Buffer.alloc(90, 1), 'a.png').attach('f.b', Buffer.alloc(90, 1), 'b.png').attach('f.c', Buffer.alloc(50, 1), 'c.png').expect(303);
    const [command] = complete.mock.calls[0] as [CompleteFieldRequestCommand];
    expect(command.answers).toEqual({ invoice: ['F-1'] });
    expect(command.files.map((file) => [file.key, typeof file.content === 'string' ? file.content : file.content.length])).toEqual([['big', 'TOO_LARGE'], ['a', 90], ['b', 'OVER_TOTAL'], ['c', 50]]);
  });

  it('leaves out the file inputs sent with no file', async () => {
    const body = ['--x', 'Content-Disposition: form-data; name="f.photos"; filename=""', 'Content-Type: application/octet-stream', '', '', '--x--', ''].join('\r\n');
    await server().post(URL).set('Content-Type', 'multipart/form-data; boundary=x').send(body).expect(303);
    expect(complete.mock.calls[0]?.[0]).toEqual({ claims: CLAIMS, answers: {}, replacements: {}, files: [] });
  });

  it.each<[string, string]>([
    ['a text longer than any the page sends', ['--x', 'Content-Disposition: form-data; name="f.invoice"', '', 'x'.repeat(5000), '--x--', ''].join('\r\n')],
    ['a body cut halfway', ['--x', 'Content-Disposition: form-data; name="f.invoice"', '', 'F-1'].join('\r\n')],
  ])('asks to send it again for %s, and saves nothing', async (_, body) => {
    const answer = await server().post(URL).set('Content-Type', 'multipart/form-data; boundary=x').send(body).expect(200);
    expect(answer.text).toContain('No pudimos leer lo que enviaste');
    expect(complete).not.toHaveBeenCalled();
  });

  it('answers the same page for a token that does not verify, and never reads what it sends', async () => {
    const answer = await server().post('/v1/public/field-requests/bad.token').field('f.invoice', 'F-1').expect(200);
    expect(answer.text).toContain('Este enlace ya no está disponible');
    expect(complete).not.toHaveBeenCalled();
    expect((await server().get('/v1/public/field-requests/bad.token').expect(200)).text).toContain('Este enlace ya no está disponible');
  });

  it('says it is not available when the link stopped working while the form was open', async () => {
    complete.mockResolvedValue({ kind: 'UNAVAILABLE' });
    show.mockResolvedValue({ state: 'UNAVAILABLE', locale: 'es', productName: '', ticketNumber: null, appearance: DEFAULT_PUBLIC_PAGE_APPEARANCE, required: [], optional: [], received: [], saved: false, expiresAt: null });
    expect((await server().post(URL).field('f.invoice', 'F-1').expect(200)).text).toContain('Este enlace ya no está disponible');
  });

  it('refuses a flood from one address before it looks at the token', async () => {
    limiter = new BudgetRateLimiter(1, 42);
    await server().get(URL).expect(200);
    const answer = await server().get(URL).expect(429);
    expect(answer.headers['retry-after']).toBe('42');
    expect(show).toHaveBeenCalledTimes(1);
  });
});
