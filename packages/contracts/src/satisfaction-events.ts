import { z } from 'zod';
import { satisfactionScaleSchema } from './satisfaction-survey-settings.js';

const id = z.uuid();

/** The channel of the ticket a survey was sent for (the survey's `source`, ADR-0086 §3). */
export const satisfactionSurveySourceSchema = z.enum(['EMAIL', 'WEB', 'API']);
export type SatisfactionSurveySource = z.infer<typeof satisfactionSurveySourceSchema>;

/**
 * ADR-0089 §1: what schemaVersion 2 adds for the CSAT projection of `analytics`, ids and closed values only. Optional because the same contract parses
 * the schemaVersion 1 rows still in the outbox (retained, ADR-0021), which lack them; every event written from version 2 on carries them all.
 */
const projectionFacts = {
  scale: satisfactionScaleSchema.optional(),
  source: satisfactionSurveySourceSchema.optional(),
  topicId: id.nullable().optional(),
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
]);
export type SurveySkipReason = z.infer<typeof surveySkipReasonSchema>;

/** ADR-0086 §9: satisfaction survey outbox events (ids and ratings only; never comment or reason text). Versions 1 and 2 (ADR-0089 §1). */
export const satisfactionEventSchemas = {
  'satisfaction.survey-sent': z.strictObject({
    ticketId: id,
    surveyId: id,
    productId: id,
    resolutionCycle: z.number().int().positive(),
    assigneeId: id.nullable(),
    ownerTeamId: id,
    ...projectionFacts,
  }),
  'satisfaction.survey-skipped': z.strictObject({
    ticketId: id,
    productId: id,
    resolutionCycle: z.number().int().positive(),
    reason: surveySkipReasonSchema,
  }),
  'satisfaction.rated': z.strictObject({
    ticketId: id,
    surveyId: id,
    productId: id,
    resolutionCycle: z.number().int().positive(),
    assigneeId: id.nullable(),
    rating: z.number().int(),
    reasonIds: z.array(id),
    hasComment: z.boolean(),
    ownerTeamId: id.optional(),
    ...projectionFacts,
  }),
} as const;

export type SatisfactionEventType = keyof typeof satisfactionEventSchemas;
