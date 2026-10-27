import type { SatisfactionSurveyTokenClaims } from '../../application/ports/satisfaction-survey-token.js';

/** Where `SatisfactionSurveyTokenGuard` leaves verified token context on the HTTP request. */
export const SATISFACTION_SURVEY_CLAIMS_KEY = 'tasukeSatisfactionSurveyClaims';
export const SATISFACTION_SURVEY_TOKEN_STATUS_KEY = 'tasukeSatisfactionSurveyTokenStatus';

export type SatisfactionSurveyHttpRequest = {
  [SATISFACTION_SURVEY_CLAIMS_KEY]?: SatisfactionSurveyTokenClaims;
  [SATISFACTION_SURVEY_TOKEN_STATUS_KEY]?: 'active' | 'expired';
  headers?: { 'accept-language'?: string };
};
