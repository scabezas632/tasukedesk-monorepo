import type { CustomerLanguage } from './reply-settings.js';
import type { Result } from './result.js';
import { Err, Ok } from './result.js';
import { parseNoticeTemplate, renderNoticeTemplate } from './notice-template.js';
import type { NoticeTemplateProblem } from './notice-template.js';
import { contactFirstNameOf } from './escalation-notice-template.js';

/**
 * ADR-0086 §2: fields of the satisfaction survey notice. `{{survey.link}}` is mandatory in the saved template (the parser checks it). Never message content,
 * agent name or internal data (golden rule 1).
 */
export const SATISFACTION_SURVEY_FIELDS: ReadonlySet<string> = new Set(['ticket.number', 'product.name', 'contact.firstName', 'survey.link']);

/** ADR-0086 §2: plain-text body limit, same family as other system notices. */
export const MAX_SATISFACTION_SURVEY_TEMPLATE_LENGTH = 2000;

export type SatisfactionSurveyTemplateProblem = NoticeTemplateProblem | 'SURVEY_LINK_REQUIRED';

export interface SatisfactionSurveyTemplateValues {
  readonly ticketNumber: string;
  readonly productName: string;
  readonly contactFirstName: string;
  readonly surveyLink: string;
}

export function parseSatisfactionSurveyTemplate(raw: string): Result<string | null, SatisfactionSurveyTemplateProblem> {
  const parsed = parseNoticeTemplate(raw, SATISFACTION_SURVEY_FIELDS, MAX_SATISFACTION_SURVEY_TEMPLATE_LENGTH);
  if (parsed.isErr()) return parsed;
  const template = parsed.unwrap();
  if (template === null) return Ok(null);
  if (!template.includes('{{survey.link}}')) return Err('SURVEY_LINK_REQUIRED');
  return Ok(template);
}

export function renderSatisfactionSurveyTemplate(template: string, values: SatisfactionSurveyTemplateValues): string {
  return renderNoticeTemplate(template, {
    'ticket.number': values.ticketNumber,
    'product.name': values.productName,
    'contact.firstName': values.contactFirstName,
    'survey.link': values.surveyLink,
  });
}

/** Suggested starter text; the admin must keep `{{survey.link}}`. */
export const DEFAULT_SATISFACTION_SURVEY_TEMPLATES: Readonly<Record<CustomerLanguage, string>> = Object.freeze({
  es: ['Hola {{contact.firstName}},', '', '¿Cómo te atendimos con el ticket {{ticket.number}}?', '', 'Califícanos aquí: {{survey.link}}', '', '{{product.name}}'].join('\n'),
  en: ['Hi {{contact.firstName}},', '', 'How did we do on ticket {{ticket.number}}?', '', 'Rate us here: {{survey.link}}', '', '{{product.name}}'].join('\n'),
});

export { contactFirstNameOf };
