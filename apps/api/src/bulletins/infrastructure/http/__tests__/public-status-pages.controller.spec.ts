import { Logger, VersioningType } from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { BudgetRateLimiter } from '../../../../../test/fakes/fake-rate-limiter.js';
import { OTHER_TENANT_ID, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { ORGANIZATIONS_BY_SLUG } from '../../../../shared/infrastructure/directory/directory.tokens.js';
import { customerAddressMiddleware } from '../../../../shared/infrastructure/http/customer-address.middleware.js';
import { ProblemDetailsFilter } from '../../../../shared/infrastructure/http/problem-details.filter.js';
import { REQUEST_TENANT } from '../../../../shared/infrastructure/tenancy/tenancy.tokens.js';
import { DEFAULT_PUBLIC_PAGE_APPEARANCE } from '../../../../shared/kernel/public-page-appearance.js';
import { None, Some } from '../../../../shared/kernel/result.js';
import type { Option } from '../../../../shared/kernel/result.js';
import type { TenantId } from '../../../../shared/kernel/tenant-id.js';
import { GetStatusPage } from '../../../application/get-status-page.js';
import type { GetStatusPageQuery, StatusPageView } from '../../../application/get-status-page.js';
import { STATUS_PAGE_RATE_LIMITER } from '../../../bulletins.tokens.js';
import { PublicStatusPagesController } from '../public-status-pages.controller.js';

const PAGE: StatusPageView = {
  kind: 'PAGE', locale: 'es', appearance: DEFAULT_PUBLIC_PAGE_APPEARANCE, now: new Date('2026-12-27T13:42:00.000Z'), url: 'https://desk.test/v1/public/status/ibuilder',
  content: { name: 'iBuilder', systems: [{ name: 'iBuilder', components: [{ name: 'Ingreso', state: 'OPERATIONAL' }] }], open: [], scheduled: [], past: [] },
};

/** ADR-0173 §8: the route anybody opens, with its real guards and headers over a fake use case. */
describe('the public route of a status page', () => {
  let app: NestExpressApplication;
  let limiter: BudgetRateLimiter;
  const show = vi.fn<(query: GetStatusPageQuery) => Promise<StatusPageView>>();
  /** The organization of the installation, which there is only in single mode. */
  const alone = vi.fn<() => Option<TenantId>>();
  /** Those that a link may name. */
  const named = vi.fn((slug: string) => Promise.resolve(slug === 'acme' ? Some(OTHER_TENANT_ID) : None));
  const open = (path: string) => request(app.getHttpServer()).get(`/v1/public/status/${path}`);

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [PublicStatusPagesController],
      providers: [
        { provide: GetStatusPage, useValue: { execute: show } },
        { provide: STATUS_PAGE_RATE_LIMITER, useValue: { consume: (key: string) => limiter.consume(key) } },
        { provide: REQUEST_TENANT, useValue: { stamp: alone } },
        { provide: ORGANIZATIONS_BY_SLUG, useValue: { stamp: named } },
      ],
    }).compile();
    app = module.createNestApplication<NestExpressApplication>();
    app.use(customerAddressMiddleware({ customers: undefined, api: undefined, status: ['status.ibuilder.com'], academy: [] }));
    app.enableVersioning({ type: VersioningType.URI, prefix: 'v' });
    app.useGlobalFilters(new ProblemDetailsFilter(module.get(HttpAdapterHost), 'https://desk.example.com/problems'));
    await app.init();
  });
  afterAll(() => app.close());
  afterEach(() => vi.restoreAllMocks());
  beforeEach(() => {
    limiter = new BudgetRateLimiter(100, 60);
    named.mockClear();
    alone.mockReset().mockReturnValue(Some(TEST_TENANT_ID));
    show.mockReset().mockImplementation(({ tenantId }) => Promise.resolve(tenantId === undefined ? { kind: 'UNAVAILABLE', locale: 'es' } : PAGE));
  });

  it('answers the page of the address, in the language the browser asks for, out of caches, searches and frames, and with nothing that runs', async () => {
    const answer = await open('ibuilder').set('Accept-Language', 'es-CL').expect(200);
    expect(show).toHaveBeenCalledWith({ tenantId: TEST_TENANT_ID, address: { domain: null, slug: 'ibuilder' }, acceptLanguage: 'es-CL' });
    expect(answer.text).toContain('Estado de iBuilder');
    expect(answer.text).toContain('<meta property="og:url" content="https://desk.test/v1/public/status/ibuilder">');
    expect(answer.headers).toMatchObject({ 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', 'x-content-type-options': 'nosniff', 'x-robots-tag': 'noindex' });
    expect(answer.headers['content-security-policy']).toMatch(/^default-src 'none'; img-src 'self'; style-src 'unsafe-inline';.*frame-ancestors 'none'/);
    expect(answer.headers['set-cookie']).toBeUndefined();
  });

  it('asks for the page of a domain, alone there or with an ending, and for none where there is neither', async () => {
    const there = (path: string) => request(app.getHttpServer()).get(path).set('Host', 'status.ibuilder.com').expect(200);
    for (const answer of [await there('/'), await there('/compras')]) expect(answer.headers).toMatchObject({ 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex' });
    await open('').expect(200);
    expect(show.mock.calls.map(([{ tenantId, address }]) => [tenantId, address])).toEqual([
      [TEST_TENANT_ID, { domain: 'status.ibuilder.com', slug: null }],
      [TEST_TENANT_ID, { domain: 'status.ibuilder.com', slug: 'compras' }],
      [TEST_TENANT_ID, { domain: null, slug: null }],
    ]);
  });

  it('answers a 404 page that says neither why nor whose it is', async () => {
    show.mockResolvedValue({ kind: 'UNAVAILABLE', locale: 'en' });
    const answer = await open('otra').expect(404);
    expect(answer.text).toContain('This page is not available');
    expect(answer.headers).toMatchObject({ 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex' });
  });

  it('leads from the address that a page had to the one it has, without a browser keeping it', async () => {
    show.mockResolvedValue({ kind: 'MOVED', url: 'https://desk.test/v1/public/status/obras' });
    const answer = await open('ibuilder').expect(302);
    expect(answer.headers).toMatchObject({ location: 'https://desk.test/v1/public/status/obras', 'cache-control': 'no-store' });
    expect(answer.text).toBe('');
  });

  it('is of the organization that the address names where there are several, and of none for the rest', async () => {
    alone.mockReturnValue(None);
    await open('acme/ibuilder').expect(200);
    await open('otra/ibuilder').expect(404);
    await open('ibuilder').expect(404);
    expect(show.mock.calls.map(([{ tenantId, address }]) => [tenantId, address.slug])).toEqual([[OTHER_TENANT_ID, 'ibuilder'], [undefined, 'ibuilder'], [undefined, 'ibuilder']]);
    expect(named.mock.calls).toEqual([['acme'], ['otra']]);
  });

  it('never takes the organization of the installation for one that the address names and is not there', async () => {
    await open('otra/ibuilder').expect(404);
    expect(alone).not.toHaveBeenCalled();
  });

  // Whoever opens one just when something fails reads a page, not the body of an API.
  const PAGE_HEADERS = { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', 'x-robots-tag': 'noindex' };

  it('is asked for so many times by one address, and then says in a page to come back later, without reading anything', async () => {
    const warn = vi.spyOn(Logger.prototype, 'warn').mockReturnValue();
    limiter = new BudgetRateLimiter(1, 60);
    await open('ibuilder').expect(200);
    const refused = await open('acme/ibuilder').set('Accept-Language', 'en').expect(429);
    expect(refused.headers).toMatchObject({ ...PAGE_HEADERS, 'retry-after': '60' });
    expect(refused.headers['content-security-policy']).toMatch(/^default-src 'none'/);
    expect(refused.text).toContain('We cannot show the status right now');
    expect([alone.mock.calls.length, named.mock.calls.length, show.mock.calls.length]).toEqual([1, 0, 1]);
    expect(warn.mock.calls).toEqual([['status_page_rate_limited scope=address'], ['request_failed status=429 code=RATE_LIMITED']]);
  });

  it('says in that page too that a fault keeps it from being shown, and nothing of the fault, which the log has without its message', async () => {
    const error = vi.spyOn(Logger.prototype, 'error').mockReturnValue();
    show.mockRejectedValue(Object.assign(new TypeError('ana@example.com cannot be reached'), { code: 'ECONNREFUSED' }));
    const answer = await open('ibuilder').expect(500);
    expect(answer.headers).toMatchObject(PAGE_HEADERS);
    expect(answer.headers['retry-after']).toBeUndefined();
    expect(answer.text).toContain('No podemos mostrar el estado ahora');
    expect(answer.text).not.toMatch(/ana@|TypeError|ECONNREFUSED/);
    expect(error.mock.calls).toEqual([['request_failed status=500 error=TypeError errorCode=ECONNREFUSED', expect.stringMatching(/^\s+at /)]]);
    expect(String(error.mock.calls)).not.toContain('ana@');
  });
});
