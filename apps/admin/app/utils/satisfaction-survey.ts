import type { SatisfactionSurveySettings } from '@tasuke/sdk';
import { sortedCompanies } from './companies';
import type { Directory } from './directory';
import { fillTemplate, templateTooLong, unknownTemplateFields } from './template-fields';
import { topicRows } from './topic-tree';

export const SATISFACTION_SURVEY_FIELDS = ['ticket.number', 'product.name', 'contact.firstName', 'survey.link'] as const;
export type SatisfactionSurveyField = (typeof SATISFACTION_SURVEY_FIELDS)[number];

export const MAX_SATISFACTION_SURVEY_CHARACTERS = 2000;

/** ADR-0089 §2: the reasons the survey offers at once; archived ones do not count (the API keeps up to 100 in all). */
export const MAX_ACTIVE_SATISFACTION_REASONS = 20;

export const MIN_SATISFACTION_SURVEY_DELAY_HOURS = 1;
export const MAX_SATISFACTION_SURVEY_DELAY_HOURS = 24 * 30;
export const MIN_SATISFACTION_SURVEY_FREQUENCY_CAP_DAYS = 0;
export const MAX_SATISFACTION_SURVEY_FREQUENCY_CAP_DAYS = 365;
/** ADR-0086 §11: the API keeps at most this many companies, and as many topics, on the exclusion list. */
export const MAX_SATISFACTION_SURVEY_EXCLUDED_IDS = 100;

export const satisfactionSurveyDelayHoursValid = (value: number): boolean =>
  Number.isInteger(value) && value >= MIN_SATISFACTION_SURVEY_DELAY_HOURS && value <= MAX_SATISFACTION_SURVEY_DELAY_HOURS;

export const satisfactionSurveyFrequencyCapDaysValid = (value: number): boolean =>
  Number.isInteger(value) && value >= MIN_SATISFACTION_SURVEY_FREQUENCY_CAP_DAYS && value <= MAX_SATISFACTION_SURVEY_FREQUENCY_CAP_DAYS;

export const previewSatisfactionSurvey = (template: string, values: Readonly<Record<SatisfactionSurveyField, string>>): string => fillTemplate(template, values);

export const unknownSatisfactionSurveyFields = (template: string): string[] => unknownTemplateFields(template, SATISFACTION_SURVEY_FIELDS);

export const satisfactionSurveyTooLong = (text: string): boolean => templateTooLong(text, MAX_SATISFACTION_SURVEY_CHARACTERS);

export const satisfactionSurveyMissingLink = (template: string): boolean => template.trim() !== '' && !template.includes('{{survey.link}}');

export type { SatisfactionSurveySettings };

type ExclusionChoice = { readonly value: string; readonly label: string };

/**
 * ADR-0086 §11: what the exclusion list can name. Every company of the registry by name; the active topics of the product in the order of their tree, by path; and an archived topic
 * only when the list already names it (a ticket can still carry it), with `archivedLabel` around its path.
 */
export function satisfactionExclusionChoices(
  directory: Pick<Directory, 'companies' | 'topics'>,
  excludedTopicIds: readonly string[],
  archivedLabel: (name: string) => string,
): { companies: ExclusionChoice[]; topics: ExclusionChoice[] } {
  const rows = topicRows(directory.topics);
  const named = new Set(excludedTopicIds);
  return {
    companies: sortedCompanies(directory.companies).map((company) => ({ value: company.id, label: company.name })),
    topics: [
      ...rows.filter((row) => !row.topic.archived).map((row) => ({ value: row.topic.id, label: row.path.join(' › ') })),
      ...rows.filter((row) => row.topic.archived && named.has(row.topic.id)).map((row) => ({ value: row.topic.id, label: archivedLabel(row.path.join(' › ')) })),
    ],
  };
}
