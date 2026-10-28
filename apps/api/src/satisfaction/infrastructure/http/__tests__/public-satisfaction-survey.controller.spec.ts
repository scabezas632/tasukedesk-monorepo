import { describe, expect, it, vi } from 'vitest';
import { SatisfactionScale } from '../../../../shared/kernel/satisfaction-scale.js';
import type { GetSatisfactionSurveyPage } from '../../../application/get-satisfaction-survey-page.js';
import type { SubmitSatisfactionSurveyRating } from '../../../application/submit-satisfaction-survey-rating.js';
import { PublicSatisfactionSurveyController } from '../public-satisfaction-survey.controller.js';
import {
  SATISFACTION_SURVEY_CLAIMS_KEY,
  SATISFACTION_SURVEY_TOKEN_STATUS_KEY,
  type SatisfactionSurveyHttpRequest,
} from '../satisfaction-survey-request.js';

describe('PublicSatisfactionSurveyController (ADR-0086 §3)', () => {
  const formView = {
    state: 'form' as const,
    locale: 'en' as const,
    productName: 'Acme',
    ticketNumber: 'IBU-42',
    accentColor: '#1e3a8a',
    scale: SatisfactionScale.ONE_TO_FIVE,
    selectedRating: null,
    lowRatingReasons: [],
    showReasons: false,
    invalidRating: false,
  };

  it('builds the form action from the path token object (Zod param schema)', async () => {
    const page: Pick<GetSatisfactionSurveyPage, 'execute'> = {
      execute: vi.fn().mockResolvedValue(formView),
    };
    const controller = new PublicSatisfactionSurveyController(page as GetSatisfactionSurveyPage, {} as SubmitSatisfactionSurveyRating, { now: () => new Date('2026-10-27T12:00:00.000Z') });
    const token = 'eyJhbGciOiJIUzI1NiJ9.payload.sig';
    const request: SatisfactionSurveyHttpRequest = {
      [SATISFACTION_SURVEY_CLAIMS_KEY]: { surveyId: '00000000-0000-7000-8000-0000000000a1', tenantId: '00000000-0000-7000-a000-000000000001', expiresAt: new Date('2026-12-01') },
      [SATISFACTION_SURVEY_TOKEN_STATUS_KEY]: 'active',
      headers: { 'accept-language': 'en' },
    };
    const html = await controller.show({ token }, {}, request);
    expect(html).toContain(`action="/v1/public/satisfaction-surveys/${encodeURIComponent(token)}"`);
    expect(page.execute).toHaveBeenCalledOnce();
  });
});
