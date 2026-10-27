/** ADR-0086 §3: the confirmation page URL embedded in `{{survey.link}}` (token is opaque to callers). */
export interface SatisfactionSurveyLink {
  linkFor(surveyId: string): string;
}
