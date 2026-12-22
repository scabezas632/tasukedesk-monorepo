import type { INestApplication } from '@nestjs/common';
import { DEFAULT_PUBLIC_PAGE_APPEARANCE } from '../../../../shared/kernel/public-page-appearance.js';
import { VersioningType } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { Ok } from '../../../../shared/kernel/result.js';
import { SatisfactionScale } from '../../../../shared/kernel/satisfaction-scale.js';
import { CLOCK } from '../../../../shared/shared.tokens.js';
import { GetSatisfactionSurveyPage } from '../../../application/get-satisfaction-survey-page.js';
import type { SatisfactionSurveyPageView } from '../../../application/get-satisfaction-survey-page.js';
import { SubmitSatisfactionSurveyRating } from '../../../application/submit-satisfaction-survey-rating.js';
import { PublicSatisfactionSurveyController } from '../public-satisfaction-survey.controller.js';
import { SatisfactionSurveyAddressGuard } from '../satisfaction-survey-address.guard.js';
import { SatisfactionSurveyTokenGuard } from '../satisfaction-survey-token.guard.js';

const VIEW: SatisfactionSurveyPageView = {
  state: 'form', locale: 'es', productName: 'Acme', ticketNumber: 'IBU-42', appearance: DEFAULT_PUBLIC_PAGE_APPEARANCE, scale: SatisfactionScale.THUMBS,
  selectedRating: null, lowRatingReasons: [], invalidRating: false, comment: null, changeableUntil: null,
};
const PAGE = '/v1/public/satisfaction-surveys/a-token';

/** ADR-0163 §6: the address of the survey carries its token, so every answer of the page is as closed as the one of the missing fields (ADR-0145 §9). */
describe('the headers of the survey page', () => {
  let app: INestApplication;
  const submit = { execute: vi.fn() };

  beforeAll(async () => {
    const allow = { canActivate: () => true };
    const module = await Test.createTestingModule({
      controllers: [PublicSatisfactionSurveyController],
      providers: [
        { provide: GetSatisfactionSurveyPage, useValue: { execute: () => Promise.resolve(VIEW) } },
        { provide: SubmitSatisfactionSurveyRating, useValue: submit },
        { provide: CLOCK, useValue: new FakeClock(new Date('2026-12-22T12:00:00.000Z')) },
      ],
    })
      .overrideGuard(SatisfactionSurveyAddressGuard).useValue(allow)
      .overrideGuard(SatisfactionSurveyTokenGuard).useValue(allow)
      .compile();
    app = module.createNestApplication();
    app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
    await app.init();
  });
  afterAll(() => app.close());
  beforeEach(() => submit.execute.mockReset());

  const expectClosed = (headers: Record<string, string>): void => {
    expect(headers['cache-control']).toBe('no-store');
    expect(headers['referrer-policy']).toBe('no-referrer');
    expect(headers['x-content-type-options']).toBe('nosniff');
    expect(headers['x-robots-tag']).toBe('noindex');
    const policy = headers['content-security-policy'];
    expect(policy).toContain("default-src 'none'");
    expect(policy).toContain("form-action 'self'");
    expect(policy).toContain("frame-ancestors 'none'");
    expect(policy).not.toContain('script-src');
  };

  it('closes the page when it is opened', async () => {
    const response = await request(app.getHttpServer()).get(PAGE).expect(200);
    expect(response.headers['content-type']).toBe('text/html; charset=utf-8');
    expectClosed(response.headers);
  });

  it('closes the page a low rating answers', async () => {
    submit.execute.mockResolvedValue(Ok('ASK_REASONS'));
    const response = await request(app.getHttpServer()).post(PAGE).type('form').send({ rating: '0' }).expect(200);
    expect(response.headers['content-type']).toBe('text/html; charset=utf-8');
    expectClosed(response.headers);
  });

  it('closes the redirect of a recorded rating', async () => {
    submit.execute.mockResolvedValue(Ok('THANKS'));
    const response = await request(app.getHttpServer()).post(PAGE).type('form').send({ rating: '1' }).expect(303);
    expect(response.headers['location']).toBe('./a-token?thanks=1');
    expectClosed(response.headers);
  });
});
