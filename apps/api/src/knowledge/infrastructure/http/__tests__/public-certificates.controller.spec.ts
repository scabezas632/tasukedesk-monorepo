import { VersioningType } from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { BudgetRateLimiter } from '../../../../../test/fakes/fake-rate-limiter.js';
import { OTHER_TENANT_ID, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { TENANT_RESOLVER } from '../../../../shared/infrastructure/directory/directory.tokens.js';
import { ProblemDetailsFilter } from '../../../../shared/infrastructure/http/problem-details.filter.js';
import { DEFAULT_PUBLIC_PAGE_APPEARANCE } from '../../../../shared/kernel/public-page-appearance.js';
import { None, Some } from '../../../../shared/kernel/result.js';
import type { TenantId } from '../../../../shared/kernel/tenant-id.js';
import { GetCertificatePage } from '../../../application/get-certificate-page.js';
import type { CertificatePageView, GetCertificatePageQuery } from '../../../application/get-certificate-page.js';
import { CERTIFICATE_LINKS, CERTIFICATE_PAGE_RATE_LIMITER } from '../../../knowledge.tokens.js';
import { CryptoCertificateLinks } from '../../crypto-certificate-links.js';
import { PublicCertificatesController } from '../public-certificates.controller.js';

/** ADR-0170 §7: the route anybody opens, with its real guards and headers over a fake use case. */
describe('the public route of a certificate', () => {
  let app: NestExpressApplication;
  let limiter: BudgetRateLimiter;
  const links = new CryptoCertificateLinks(undefined, undefined);
  const show = vi.fn<(query: GetCertificatePageQuery) => Promise<CertificatePageView>>();
  /** What was entered; the other organization is suspended. */
  const enter = vi.fn((tenantId: TenantId) => Promise.resolve(tenantId === TEST_TENANT_ID ? Some(tenantId) : None));
  const open = (code: string) => request(app.getHttpServer()).get(`/v1/public/certificates/${code}`);
  const answering = links.codeFor(TEST_TENANT_ID);

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [PublicCertificatesController],
      providers: [
        { provide: GetCertificatePage, useValue: { execute: show } },
        { provide: CERTIFICATE_LINKS, useValue: links },
        { provide: CERTIFICATE_PAGE_RATE_LIMITER, useValue: { consume: (key: string) => limiter.consume(key) } },
        { provide: TENANT_RESOLVER, useValue: { stampFromPublicLink: enter } },
      ],
    }).compile();
    app = module.createNestApplication<NestExpressApplication>();
    app.enableVersioning({ type: VersioningType.URI, prefix: 'v' });
    app.useGlobalFilters(new ProblemDetailsFilter(module.get(HttpAdapterHost), 'https://desk.example.com/problems'));
    await app.init();
  });
  afterAll(() => app.close());
  beforeEach(() => {
    limiter = new BudgetRateLimiter(100, 60);
    enter.mockClear();
    show.mockReset().mockImplementation(({ code }) =>
      Promise.resolve({
        locale: 'es',
        appearance: DEFAULT_PUBLIC_PAGE_APPEARANCE,
        certificate: code === undefined ? null : { kind: 'ARTICLE', title: 'Entrar', academyName: 'Academia', examNumber: 1, earnedOn: '2027-01-03', name: 'Ana Pérez', annulledAt: null, design: { header: 'band', frame: 'classic', medal: true, title: { es: 'Certificado', en: 'Certificate' } }, signature: null, url: links.urlOf(code) },
      }),
    );
  });

  it('answers the page of the code, in the language the browser asks for, out of caches, searches and frames, and with nothing that runs', async () => {
    const answer = await open(answering).set('Accept-Language', 'es-CL').expect(200);
    expect(show).toHaveBeenCalledWith({ code: answering, acceptLanguage: 'es-CL' });
    expect(answer.text).toContain('Ana Pérez');
    expect(answer.headers).toMatchObject({ 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', 'x-content-type-options': 'nosniff', 'x-robots-tag': 'noindex' });
    expect(answer.headers['content-security-policy']).toMatch(/^default-src 'none'; img-src 'self'; style-src 'unsafe-inline';.*frame-ancestors 'none'/);
  });

  it('answers a 404 page, the same one, for what is no code, for an organization that is not active and for a code nobody has', async () => {
    const missing = links.codeFor(TEST_TENANT_ID);
    show.mockImplementation(() => Promise.resolve({ locale: 'es', appearance: DEFAULT_PUBLIC_PAGE_APPEARANCE, certificate: null }));
    const answers = [await open('nada').expect(404), await open(links.codeFor(OTHER_TENANT_ID)).expect(404), await open(missing).expect(404)];
    expect(new Set(answers.map(({ text }) => text)).size).toBe(1);
    expect(show.mock.calls.map(([{ code }]) => code)).toEqual([undefined, undefined, missing]); // in no organization, nothing of one is read
    expect(enter.mock.calls).toEqual([[OTHER_TENANT_ID], [TEST_TENANT_ID]]);
    for (const { headers } of answers) expect(headers).toMatchObject({ 'cache-control': 'no-store', 'x-robots-tag': 'noindex' });
  });

  it('is asked for so many times by one address, and then looks at no code', async () => {
    limiter = new BudgetRateLimiter(1, 60);
    await open(answering).expect(200);
    const refused = await open(answering).expect(429);
    expect(refused.headers).toMatchObject({ 'retry-after': '60', 'content-type': 'application/problem+json; charset=utf-8' });
    expect([enter.mock.calls.length, show.mock.calls.length]).toEqual([1, 1]);
  });
});
