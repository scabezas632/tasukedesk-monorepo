import type { TenantId } from '../../../shared/kernel/tenant-id.js';

/** Verified claims of a survey link token (ADR-0086 §3; audience `tasuke-satisfaction-survey`, golden rule 10). */
export interface SatisfactionSurveyTokenClaims {
  readonly surveyId: string;
  readonly tenantId: TenantId;
  readonly expiresAt: Date;
}

export interface SatisfactionSurveyTokenVerification {
  readonly claims: SatisfactionSurveyTokenClaims;
  /** `expired`: signature valid but JWT past `exp` (show the expired page, not invalid). */
  readonly status: 'active' | 'expired';
}

export interface SatisfactionSurveyTokenIssuer {
  readonly available: boolean;
  issue(input: { readonly surveyId: string; readonly tenantId: TenantId; readonly expiresAt: Date }): Promise<string>;
  verify(token: string): Promise<SatisfactionSurveyTokenVerification | undefined>;
}
