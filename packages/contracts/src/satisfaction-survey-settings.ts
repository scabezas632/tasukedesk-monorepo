import { z } from 'zod';

const id = z.uuid();

export const satisfactionScaleSchema = z.enum(['THUMBS', 'ONE_TO_THREE', 'ONE_TO_FIVE']).meta({ id: 'SatisfactionScale' });
export type SatisfactionScale = z.infer<typeof satisfactionScaleSchema>;

/** ADR-0086 §2: the body of the satisfaction survey notice, in CHARACTERS (code points of the trimmed NFC text), as the domain counts. */
export const MAX_SATISFACTION_SURVEY_TEMPLATE_LENGTH = 2000;

const satisfactionSurveyTemplate = z.string().trim().normalize('NFC').max(MAX_SATISFACTION_SURVEY_TEMPLATE_LENGTH);

const satisfactionLowRatingReasonSchema = z
  .object({
    id,
    text: z.string().trim().normalize('NFC').min(1).max(120),
  })
  .meta({ id: 'SatisfactionLowRatingReason' });
export type SatisfactionLowRatingReason = z.infer<typeof satisfactionLowRatingReasonSchema>;

const satisfactionSurveySettingsCoreSchema = z.object({
  enabled: z.boolean(),
  delayHours: z.number().int().min(1).max(24 * 30),
  frequencyCapDays: z.number().int().min(0).max(365),
  scale: satisfactionScaleSchema,
  lowRatingReasons: z.array(satisfactionLowRatingReasonSchema).max(20),
  lowRatingBellEnabled: z.boolean(),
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
 * `INVALID_SATISFACTION_SURVEY_SETTINGS`); an empty template is none.
 */
export const configureSatisfactionSurveyRequestSchema = satisfactionSurveySettingsCoreSchema
  .extend({ template: satisfactionSurveyTemplate.nullable() })
  .strict()
  .meta({ id: 'ConfigureSatisfactionSurveyRequest' });
export type ConfigureSatisfactionSurveyRequest = z.infer<typeof configureSatisfactionSurveyRequestSchema>;
