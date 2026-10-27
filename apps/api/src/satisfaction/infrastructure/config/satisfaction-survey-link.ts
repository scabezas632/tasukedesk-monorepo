import type { SatisfactionSurveyLink } from '../../application/ports/satisfaction-survey-link.js';

/** ADR-0086 §3: public URL until the signed token page ships (chunk C). */
export class ConfigSatisfactionSurveyLink implements SatisfactionSurveyLink {
  constructor(private readonly publicApiBaseUrl: string) {}

  linkFor(surveyId: string): string {
    const base = this.publicApiBaseUrl.replace(/\/+$/, '');
    return `${base}/v1/public/satisfaction-surveys/${surveyId}`;
  }
}
