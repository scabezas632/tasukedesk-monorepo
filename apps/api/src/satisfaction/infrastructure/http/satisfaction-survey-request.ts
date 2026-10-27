import type { SatisfactionSurveyTokenClaims } from '../../application/ports/satisfaction-survey-token.js';

/** Where `SatisfactionSurveyTokenGuard` leaves verified claims on the HTTP request. */
export const SATISFACTION_SURVEY_CLAIMS_KEY = 'tasukeSatisfactionSurveyClaims';

export type SatisfactionSurveyHttpRequest = {
  [SATISFACTION_SURVEY_CLAIMS_KEY]?: SatisfactionSurveyTokenClaims;
  headers?: { 'accept-language'?: string };
};
