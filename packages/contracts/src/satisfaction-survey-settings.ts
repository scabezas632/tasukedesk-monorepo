import { z } from 'zod';

const id = z.uuid();

export const satisfactionScaleSchema = z.enum(['THUMBS', 'ONE_TO_THREE', 'ONE_TO_FIVE']).meta({ id: 'SatisfactionScale' });
export type SatisfactionScale = z.infer<typeof satisfactionScaleSchema>;

/** ADR-0086 §2: the body of the satisfaction survey notice, in CHARACTERS (code points of the trimmed NFC text), as the domain counts. */
export const MAX_SATISFACTION_SURVEY_TEMPLATE_LENGTH = 2000;

const satisfactionSurveyTemplate = z.string().trim().normalize('NFC').max(MAX_SATISFACTION_SURVEY_TEMPLATE_LENGTH);

const reasonText = z.string().trim().normalize('NFC').min(1).max(120);

/** ADR-0089 §2: reasons are archived, never removed. An archived reason is no longer offered on the survey page; the CSAT report still names it. */
const satisfactionLowRatingReasonSchema = z
  .object({
    id,
    text: reasonText,
    archived: z.boolean(),
  })
  .meta({ id: 'SatisfactionLowRatingReason' });
export type SatisfactionLowRatingReason = z.infer<typeof satisfactionLowRatingReasonSchema>;

/** A reason as the PUT takes it: `archived` left out keeps the stored mark of a reason the product has, and makes a new one active. */
const configureSatisfactionLowRatingReasonSchema = z
  .object({
    id,
    text: reasonText,
    archived: z.boolean().optional(),
  })
  .strict()
  .meta({ id: 'ConfigureSatisfactionLowRatingReason' });

/** ADR-0089 §2: the stored list, archived reasons included; the API also keeps at most 20 active ones (422 `INVALID_SATISFACTION_SURVEY_SETTINGS`, `TOO_MANY_REASONS`). */
export const MAX_SATISFACTION_LOW_RATING_REASONS = 100;

/** ADR-0089 §3: the least product role that sees the CSAT report, from the least to the most privileged (`ProductRole`). PRODUCT_ADMIN until a PRODUCT_ADMIN changes it. */
const reportMinimumRole = z.enum(['AGENT', 'SUPERVISOR', 'PRODUCT_ADMIN']);

const satisfactionSurveySettingsCoreSchema = z.object({
  enabled: z.boolean(),
  delayHours: z.number().int().min(1).max(24 * 30),
  frequencyCapDays: z.number().int().min(0).max(365),
  scale: satisfactionScaleSchema,
  lowRatingReasons: z.array(satisfactionLowRatingReasonSchema).max(MAX_SATISFACTION_LOW_RATING_REASONS),
  lowRatingBellEnabled: z.boolean(),
  reportMinimumRole,
  template: z.string().nullable(),
});

/**
 * `GET /v1/products/:productId/satisfaction-survey` (ADR-0086 §1): whether the product sends a satisfaction survey after a resolution (off until a PRODUCT_ADMIN turns it on),
 * its settings and the suggested text in the language of the product's customer. Configuration, not personal data.
 */
export const satisfactionSurveySettingsSchema = satisfactionSurveySettingsCoreSchema
  .extend({ defaultTemplate: z.string() })
  .meta({ id: 'SatisfactionSurveySettings' });
export type SatisfactionSurveySettings = z.infer<typeof satisfactionSurveySettingsSchema>;

/**
 * `PUT /v1/products/:productId/satisfaction-survey`: the PRODUCT_ADMIN replaces it. STRICT. Turning it on needs a template that includes `{{survey.link}}` (422
 * `INVALID_SATISFACTION_SURVEY_SETTINGS`); an empty template is none. `reportMinimumRole` (ADR-0089 §3) may be left out: a client that predates it keeps the
 * product's current minimum role. A reason the product already has cannot be left out (422 `SATISFACTION_REASON_REMOVAL_NOT_ALLOWED`, ADR-0089 §2): it is archived
 * instead.
 */
export const configureSatisfactionSurveyRequestSchema = satisfactionSurveySettingsCoreSchema
  .extend({
    lowRatingReasons: z.array(configureSatisfactionLowRatingReasonSchema).max(MAX_SATISFACTION_LOW_RATING_REASONS),
    reportMinimumRole: reportMinimumRole.optional(),
    template: satisfactionSurveyTemplate.nullable(),
  })
  .strict()
  .meta({ id: 'ConfigureSatisfactionSurveyRequest' });
export type ConfigureSatisfactionSurveyRequest = z.infer<typeof configureSatisfactionSurveyRequestSchema>;
