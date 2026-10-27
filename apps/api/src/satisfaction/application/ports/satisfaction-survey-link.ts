import type { TenantId } from '../../../shared/kernel/tenant-id.js';

/** ADR-0086 §3: the confirmation page URL embedded in `{{survey.link}}` (token is opaque to callers). */
export interface SatisfactionSurveyLink {
  readonly canIssue: boolean;
  linkFor(input: { readonly surveyId: string; readonly tenantId: TenantId; readonly expiresAt: Date }): Promise<string | undefined>;
}
