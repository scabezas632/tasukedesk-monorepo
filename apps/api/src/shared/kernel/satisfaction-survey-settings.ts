import type { Result } from './result.js';
import { Err, Ok } from './result.js';
import { characterCount } from './text.js';
import { isCanonicalUuid } from './uuid.js';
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
const MAX_REASONS = 20;
const MAX_REASON_TEXT = 120;

export interface SatisfactionLowRatingReason {
  readonly id: string;
  readonly text: string;
}

export interface SatisfactionSurveySettings {
  readonly enabled: boolean;
  readonly delayHours: number;
  readonly frequencyCapDays: number;
  readonly scale: SatisfactionScale;
  readonly lowRatingReasons: readonly SatisfactionLowRatingReason[];
  readonly lowRatingBellEnabled: boolean;
  /** ADR-0089 §3: the least role in the product that sees the CSAT report; a product choice, not a security boundary (every role reads the tickets, ADR-0063). */
  readonly reportMinimumRole: ProductRole;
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
  | 'TEMPLATE_REQUIRED';

export interface SatisfactionSurveySettingsInput {
  readonly enabled: boolean;
  readonly delayHours: number;
  readonly frequencyCapDays: number;
  readonly scale: string;
  readonly lowRatingReasons: readonly { readonly id: string; readonly text: string }[];
  readonly lowRatingBellEnabled: boolean;
  /** Left out: the default (PRODUCT_ADMIN). The product passes its current value so a client that predates ADR-0089 keeps it. */
  readonly reportMinimumRole?: string | undefined;
  readonly template: string | null;
}

function parseReason(raw: { readonly id: string; readonly text: string }): Result<SatisfactionLowRatingReason, 'INVALID_REASON'> {
  if (!isCanonicalUuid(raw.id)) return Err('INVALID_REASON');
  const text = raw.text.trim().normalize('NFC');
  if (text === '' || characterCount(text) > MAX_REASON_TEXT) return Err('INVALID_REASON');
  return Ok({ id: raw.id, text });
}

/** Normalizes and validates product satisfaction settings (ADR-0086 §1, §5, §7). */
export function parseSatisfactionSurveySettings(input: SatisfactionSurveySettingsInput): Result<SatisfactionSurveySettings, SatisfactionSurveySettingsProblem> {
  if (!Number.isInteger(input.delayHours) || input.delayHours < 1 || input.delayHours > MAX_DELAY_HOURS) return Err('INVALID_DELAY');
  if (!Number.isInteger(input.frequencyCapDays) || input.frequencyCapDays < 0 || input.frequencyCapDays > MAX_FREQUENCY_CAP_DAYS) return Err('INVALID_FREQUENCY_CAP');
  if (!isSatisfactionScale(input.scale)) return Err('INVALID_SCALE');
  if (input.lowRatingReasons.length > MAX_REASONS) return Err('TOO_MANY_REASONS');
  const reasons: SatisfactionLowRatingReason[] = [];
  for (const raw of input.lowRatingReasons) {
    const reason = parseReason(raw);
    if (reason.isErr()) return reason;
    if (reasons.some((r) => r.id === reason.unwrap().id)) return Err('INVALID_REASON');
    reasons.push(reason.unwrap());
  }
  const reportMinimumRole = input.reportMinimumRole ?? DEFAULT_SATISFACTION_SURVEY_SETTINGS.reportMinimumRole;
  if (!isProductRole(reportMinimumRole)) return Err('INVALID_REPORT_MINIMUM_ROLE');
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
    template: template.unwrap(),
  });
}

export function defaultSatisfactionTemplate(language: CustomerLanguage): string {
  return DEFAULT_SATISFACTION_SURVEY_TEMPLATES[language];
}

export type SatisfactionSurveySettingsField = 'enabled' | 'delayHours' | 'frequencyCapDays' | 'scale' | 'lowRatingReasons' | 'reportMinimumRole' | 'template';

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
    case 'TEMPLATE_REQUIRED':
    case 'SURVEY_LINK_REQUIRED':
    case 'UNKNOWN_FIELD':
    case 'MALFORMED':
    case 'TOO_LONG':
      return ['template', reason];
  }
}
