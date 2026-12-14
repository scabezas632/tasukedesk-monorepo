import type { SatisfactionSurveyTokenIssuer } from '../../application/ports/satisfaction-survey-token.js';
import { createPublicLinkTokens } from '../../../shared/infrastructure/links/public-link-token.js';
import type { SecretSealingConfig } from '../../../shared/infrastructure/secrets/secret-sealing.config.js';

export const SATISFACTION_SURVEY_TOKEN_AUDIENCE = 'tasuke-satisfaction-survey';
const PURPOSE = 'tasuke-satisfaction-survey-token-v1';

/** ADR-0086 §3: the token of a survey's link, one survey of one organization. */
export function createSatisfactionSurveyTokenIssuer(config: SecretSealingConfig): SatisfactionSurveyTokenIssuer {
  const tokens = createPublicLinkTokens(config, { audience: SATISFACTION_SURVEY_TOKEN_AUDIENCE, purpose: PURPOSE });
  return {
    available: tokens.available,
    issue: ({ surveyId, tenantId, expiresAt }) => tokens.issue({ subject: surveyId, tenantId, expiresAt }),
    verify: async (token) => {
      const verified = await tokens.verify(token);
      if (verified === undefined) return undefined;
      const { subject: surveyId, tenantId, expiresAt } = verified.claims;
      return { claims: { surveyId, tenantId, expiresAt }, status: verified.status };
    },
  };
}
