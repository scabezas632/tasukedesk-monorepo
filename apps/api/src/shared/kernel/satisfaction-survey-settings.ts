import type { Result } from './result.js';
import { Err, Ok } from './result.js';
import { characterCount } from './text.js';
import { canonicalUuid, isCanonicalUuid } from './uuid.js';
import { DEFAULT_SATISFACTION_SURVEY_TEMPLATES, parseSatisfactionSurveyTemplate } from './satisfaction-survey-template.js';
import type { SatisfactionSurveyTemplateProblem } from './satisfaction-survey-template.js';
import { isSatisfactionScale, SatisfactionScale } from './satisfaction-scale.js';
import type { CustomerLanguage } from './reply-settings.js';
import { isProductRole, ProductRole } from './actor-ref.js';

/** ADR-0086 §1: default wait before sending, in whole hours. */
export const DEFAULT_SATISFACTION_DELAY_HOURS = 24;

/** ADR-0086 §4: default cap — at most one survey per contact per product in this many days; 0 = no cap. */
export const DEFAULT_SATISFACTION_FREQUENCY_CAP_DAYS = 7;

/** ADR-0086 §5: survey link validity after send (fixed, not a product setting). */
export const SATISFACTION_SURVEY_EXPIRY_DAYS = 14;

const MAX_DELAY_HOURS = 24 * 30;
const MAX_FREQUENCY_CAP_DAYS = 365;
/** ADR-0089 §2: the reasons the survey offers at once; archived ones do not count. */
const MAX_ACTIVE_REASONS = 20;
/** ADR-0089 §2: reasons are archived, never deleted; this bounds the stored list, archived included. */
const MAX_REASONS = 100;
const MAX_REASON_TEXT = 120;
/** ADR-0086 §11: each exclusion list (companies, topics) holds at most this many ids. */
const MAX_EXCLUDED_IDS = 100;

export interface SatisfactionLowRatingReason {
  readonly id: string;
  /** The current name; the report shows it for every rating that chose the reason, so an archived reason keeps an editable name. */
  readonly text: string;
  /** ADR-0089 §2: no longer offered on the survey page, still named in the report. */
  readonly archived: boolean;
}

/** The reasons the public survey page offers and a rating may choose (ADR-0089 §2): the ones not archived. */
export const activeLowRatingReasons = (settings: Pick<SatisfactionSurveySettings, 'lowRatingReasons'>): SatisfactionLowRatingReason[] =>
  settings.lowRatingReasons.filter((reason) => !reason.archived);

export interface SatisfactionSurveySettings {
  readonly enabled: boolean;
  readonly delayHours: number;
  readonly frequencyCapDays: number;
  readonly scale: SatisfactionScale;
  readonly lowRatingReasons: readonly SatisfactionLowRatingReason[];
  readonly lowRatingBellEnabled: boolean;
  /** ADR-0089 §3: the least role in the product that sees the CSAT report; a product choice, not a security boundary (every role reads the tickets, ADR-0063). */
  readonly reportMinimumRole: ProductRole;
  /** ADR-0086 §11: a ticket whose contact belongs to one of these companies never receives the survey (organization ids, canonical, distinct). */
  readonly excludedCompanyIds: readonly string[];
  /** ADR-0086 §11: a ticket with one of these topics of the product never receives the survey (canonical, distinct). */
  readonly excludedTopicIds: readonly string[];
  readonly template: string | null;
}

export const DEFAULT_SATISFACTION_SURVEY_SETTINGS: SatisfactionSurveySettings = Object.freeze({
  enabled: false,
  delayHours: DEFAULT_SATISFACTION_DELAY_HOURS,
  frequencyCapDays: DEFAULT_SATISFACTION_FREQUENCY_CAP_DAYS,
  scale: SatisfactionScale.THUMBS,
  lowRatingReasons: [],
  lowRatingBellEnabled: true,
  reportMinimumRole: ProductRole.PRODUCT_ADMIN,
  excludedCompanyIds: [],
  excludedTopicIds: [],
  template: null,
});

export type SatisfactionSurveySettingsProblem =
  | SatisfactionSurveyTemplateProblem
  | 'INVALID_DELAY'
  | 'INVALID_FREQUENCY_CAP'
  | 'INVALID_SCALE'
  | 'INVALID_REASON'
  | 'TOO_MANY_REASONS'
  | 'INVALID_REPORT_MINIMUM_ROLE'
  | 'INVALID_EXCLUDED_COMPANY'
  | 'TOO_MANY_EXCLUDED_COMPANIES'
  | 'INVALID_EXCLUDED_TOPIC'
  | 'TOO_MANY_EXCLUDED_TOPICS'
  | 'TEMPLATE_REQUIRED';

export interface SatisfactionSurveySettingsInput {
  readonly enabled: boolean;
  readonly delayHours: number;
  readonly frequencyCapDays: number;
  readonly scale: string;
  /** `archived` left out reads as `false`; the product passes the stored mark of a reason it already has. */
  readonly lowRatingReasons: readonly SatisfactionLowRatingReasonInput[];
  readonly lowRatingBellEnabled: boolean;
  /** Left out: the default (PRODUCT_ADMIN). The product passes its current value so a client that predates ADR-0089 keeps it. */
  readonly reportMinimumRole?: string | undefined;
  /** Left out: none (ADR-0086 §11). The product passes its current lists so a client that predates them keeps them. */
  readonly excludedCompanyIds?: readonly string[] | undefined;
  readonly excludedTopicIds?: readonly string[] | undefined;
  readonly template: string | null;
}

export interface SatisfactionLowRatingReasonInput {
  readonly id: string;
  readonly text: string;
  readonly archived?: boolean | undefined;
}

function parseReason(raw: SatisfactionLowRatingReasonInput): Result<SatisfactionLowRatingReason, 'INVALID_REASON'> {
  if (!isCanonicalUuid(raw.id)) return Err('INVALID_REASON');
  const text = raw.text.trim().normalize('NFC');
  if (text === '' || characterCount(text) > MAX_REASON_TEXT) return Err('INVALID_REASON');
  return Ok({ id: raw.id, text, archived: raw.archived ?? false });
}

/** ADR-0086 §11: canonical, distinct ids in the order given. The length is bounded before anything is read, duplicates included. */
function parseExcludedIds<P>(raw: readonly string[], invalid: P, tooMany: P): Result<string[], P> {
  if (raw.length > MAX_EXCLUDED_IDS) return Err(tooMany);
  const ids: string[] = [];
  for (const value of raw) {
    const id = canonicalUuid(value);
    if (id === undefined) return Err(invalid);
    if (!ids.includes(id)) ids.push(id);
  }
  return Ok(ids);
}

/** Normalizes and validates product satisfaction settings (ADR-0086 §1, §5, §7): at most 20 active reasons and 100 in all (ADR-0089 §2). */
export function parseSatisfactionSurveySettings(input: SatisfactionSurveySettingsInput): Result<SatisfactionSurveySettings, SatisfactionSurveySettingsProblem> {
  if (!Number.isInteger(input.delayHours) || input.delayHours < 1 || input.delayHours > MAX_DELAY_HOURS) return Err('INVALID_DELAY');
  if (!Number.isInteger(input.frequencyCapDays) || input.frequencyCapDays < 0 || input.frequencyCapDays > MAX_FREQUENCY_CAP_DAYS) return Err('INVALID_FREQUENCY_CAP');
  if (!isSatisfactionScale(input.scale)) return Err('INVALID_SCALE');
  if (input.lowRatingReasons.length > MAX_REASONS) return Err('TOO_MANY_REASONS');
  if (input.lowRatingReasons.filter((r) => r.archived !== true).length > MAX_ACTIVE_REASONS) return Err('TOO_MANY_REASONS');
  const reasons: SatisfactionLowRatingReason[] = [];
  for (const raw of input.lowRatingReasons) {
    const reason = parseReason(raw);
    if (reason.isErr()) return reason;
    if (reasons.some((r) => r.id === reason.unwrap().id)) return Err('INVALID_REASON');
    reasons.push(reason.unwrap());
  }
  const reportMinimumRole = input.reportMinimumRole ?? DEFAULT_SATISFACTION_SURVEY_SETTINGS.reportMinimumRole;
  if (!isProductRole(reportMinimumRole)) return Err('INVALID_REPORT_MINIMUM_ROLE');
  const excludedCompanyIds = parseExcludedIds(input.excludedCompanyIds ?? [], 'INVALID_EXCLUDED_COMPANY' as const, 'TOO_MANY_EXCLUDED_COMPANIES' as const);
  if (excludedCompanyIds.isErr()) return excludedCompanyIds;
  const excludedTopicIds = parseExcludedIds(input.excludedTopicIds ?? [], 'INVALID_EXCLUDED_TOPIC' as const, 'TOO_MANY_EXCLUDED_TOPICS' as const);
  if (excludedTopicIds.isErr()) return excludedTopicIds;
  const template = parseSatisfactionSurveyTemplate(input.template ?? '');
  if (template.isErr()) return template;
  if (input.enabled && template.unwrap() === null) return Err('TEMPLATE_REQUIRED');
  return Ok({
    enabled: input.enabled,
    delayHours: input.delayHours,
    frequencyCapDays: input.frequencyCapDays,
    scale: input.scale,
    lowRatingReasons: reasons,
    lowRatingBellEnabled: input.lowRatingBellEnabled,
    reportMinimumRole,
    excludedCompanyIds: excludedCompanyIds.unwrap(),
    excludedTopicIds: excludedTopicIds.unwrap(),
    template: template.unwrap(),
  });
}

export function defaultSatisfactionTemplate(language: CustomerLanguage): string {
  return DEFAULT_SATISFACTION_SURVEY_TEMPLATES[language];
}

export type SatisfactionSurveySettingsField = 'enabled' | 'delayHours' | 'frequencyCapDays' | 'scale' | 'lowRatingReasons' | 'reportMinimumRole' | 'excludedCompanyIds' | 'excludedTopicIds' | 'template';

/** Maps a parse problem to the API field name and the reason code (products domain). */
export function fieldOfSatisfactionSettingsProblem(reason: SatisfactionSurveySettingsProblem): readonly [SatisfactionSurveySettingsField, string] {
  switch (reason) {
    case 'INVALID_DELAY':
      return ['delayHours', reason];
    case 'INVALID_FREQUENCY_CAP':
      return ['frequencyCapDays', reason];
    case 'INVALID_SCALE':
      return ['scale', reason];
    case 'INVALID_REASON':
    case 'TOO_MANY_REASONS':
      return ['lowRatingReasons', reason];
    case 'INVALID_REPORT_MINIMUM_ROLE':
      return ['reportMinimumRole', reason];
    case 'INVALID_EXCLUDED_COMPANY':
    case 'TOO_MANY_EXCLUDED_COMPANIES':
      return ['excludedCompanyIds', reason];
    case 'INVALID_EXCLUDED_TOPIC':
    case 'TOO_MANY_EXCLUDED_TOPICS':
      return ['excludedTopicIds', reason];
    case 'TEMPLATE_REQUIRED':
    case 'SURVEY_LINK_REQUIRED':
    case 'UNKNOWN_FIELD':
    case 'MALFORMED':
    case 'TOO_LONG':
      return ['template', reason];
  }
}
