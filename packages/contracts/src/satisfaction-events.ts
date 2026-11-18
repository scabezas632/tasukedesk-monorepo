import { z } from 'zod';
import { satisfactionScaleSchema } from './satisfaction-survey-settings.js';

const id = z.uuid();

/** The channel of the ticket a survey was sent for (the survey's `source`, ADR-0086 §3). An internal request (`INTERNAL`, ADR-0110) is never surveyed. */
export const satisfactionSurveySourceSchema = z.enum(['EMAIL', 'WEB', 'API']);
export type SatisfactionSurveySource = z.infer<typeof satisfactionSurveySourceSchema>;

/**
 * ADR-0089 §1: what schemaVersion 2 adds for the CSAT projection of `analytics`, ids and closed values only. Required in the schemaVersion 2 contract
 * (`topicId` present, null when the ticket has no topic); optional in the contract of any version, which also parses the schemaVersion 1 rows still in
 * the outbox (retained, ADR-0021) that lack them.
 */
const v2ProjectionFacts = {
  scale: satisfactionScaleSchema,
  source: satisfactionSurveySourceSchema,
  topicId: id.nullable(),
};
const projectionFacts = {
  scale: v2ProjectionFacts.scale.optional(),
  source: v2ProjectionFacts.source.optional(),
  topicId: v2ProjectionFacts.topicId.optional(),
};

/**
 * ADR-0116 §15: the group and the alias the ticket entered through, ids only (never the alias label). Optional under every contract, so the rows written before
 * groups existed keep parsing; an event that carries them names both, or null for both when the ticket entered through no group.
 */
const entryFacts = {
  groupId: id.nullable().optional(),
  aliasId: id.nullable().optional(),
};

export const surveySkipReasonSchema = z.enum([
  'DISABLED',
  'TICKET_DISCARDED',
  'NOT_CUSTOMER_REQUESTER',
  'SURVEY_SUPPRESSED',
  'ALREADY_EXISTS',
  'CHANNEL_WITHOUT_SURVEY',
  'FREQUENCY_CAP',
  'CYCLE_STALE',
  'TICKET_NOT_RESOLVED',
  'SURVEY_LINK_UNAVAILABLE',
  'NOTICE_NOT_SENT',
  /** ADR-0086 §11: the company of the ticket's contact is on the product's exclusion list. */
  'EXCLUDED_COMPANY',
  /** ADR-0086 §11: the ticket's topic is on the product's exclusion list. */
  'EXCLUDED_TOPIC',
]);
export type SurveySkipReason = z.infer<typeof surveySkipReasonSchema>;

const surveySentFields = {
  ticketId: id,
  surveyId: id,
  productId: id,
  resolutionCycle: z.number().int().positive(),
  assigneeId: id.nullable(),
  ownerTeamId: id,
};
const surveySkipped = z.strictObject({
  ticketId: id,
  productId: id,
  resolutionCycle: z.number().int().positive(),
  reason: surveySkipReasonSchema,
});
const ratedFields = {
  ticketId: id,
  surveyId: id,
  productId: id,
  resolutionCycle: z.number().int().positive(),
  assigneeId: id.nullable(),
  rating: z.number().int(),
  reasonIds: z.array(id),
  hasComment: z.boolean(),
};

/**
 * ADR-0086 §9: satisfaction survey outbox events (ids and ratings only; never comment or reason text), as any version writes them: versions 1 and 2
 * (ADR-0089 §1). What a consumer parses.
 */
export const satisfactionEventSchemas = {
  'satisfaction.survey-sent': z.strictObject({ ...surveySentFields, ...projectionFacts, ...entryFacts }),
  'satisfaction.survey-skipped': surveySkipped,
  'satisfaction.rated': z.strictObject({ ...ratedFields, ownerTeamId: id.optional(), ...projectionFacts, ...entryFacts }),
} as const;

/** ADR-0089 §1: the same events as schemaVersion 2 writes them, every projection fact (and the owner team of a rating) required. */
export const satisfactionEventSchemasV2 = {
  'satisfaction.survey-sent': z.strictObject({ ...surveySentFields, ...v2ProjectionFacts, ...entryFacts }),
  'satisfaction.survey-skipped': surveySkipped,
  'satisfaction.rated': z.strictObject({ ...ratedFields, ownerTeamId: id, ...v2ProjectionFacts, ...entryFacts }),
} as const satisfies Record<keyof typeof satisfactionEventSchemas, z.ZodType>;

export type SatisfactionEventType = keyof typeof satisfactionEventSchemas;
