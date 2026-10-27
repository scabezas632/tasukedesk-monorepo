import type { TenantId } from '../../../shared/kernel/tenant-id.js';
import type { SatisfactionSurveyLink } from '../../application/ports/satisfaction-survey-link.js';
import type { SatisfactionSurveyTokenIssuer } from '../../application/ports/satisfaction-survey-token.js';

/** ADR-0086 §3: signed token in the public confirmation page URL. */
export class ConfigSatisfactionSurveyLink implements SatisfactionSurveyLink {
  constructor(
    private readonly publicApiBaseUrl: string,
    private readonly tokens: SatisfactionSurveyTokenIssuer,
  ) {}

  get canIssue(): boolean {
    return this.tokens.available;
  }

  async linkFor(input: { readonly surveyId: string; readonly tenantId: TenantId; readonly expiresAt: Date }): Promise<string | undefined> {
    if (!this.canIssue) return undefined;
    const base = this.publicApiBaseUrl.replace(/\/+$/, '');
    const token = await this.tokens.issue(input);
    return `${base}/v1/public/satisfaction-surveys/${encodeURIComponent(token)}`;
  }
}
