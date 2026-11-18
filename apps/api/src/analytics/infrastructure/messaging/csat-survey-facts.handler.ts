import { satisfactionEventSchemas } from '@tasuke/contracts';
import type { z } from 'zod';
import type { EventEnvelope } from '../../../shared/application/event-envelope.js';
import type { EventHandler } from '../../../shared/application/event-handler.js';
import { PermanentHandlerError } from '../../../shared/application/permanent-handler-error.js';
import type { CsatSurveyFactStore, CsatSurveyFacts } from '../../application/ports/csat-survey-fact.store.js';

const SENT = 'satisfaction.survey-sent';
const RATED = 'satisfaction.rated';
const EVENT_TYPES = [SENT, RATED] as const;

type Sent = z.infer<(typeof satisfactionEventSchemas)[typeof SENT]>;
type Rated = z.infer<(typeof satisfactionEventSchemas)[typeof RATED]>;

const parse = <T>(schema: z.ZodType<T>, type: string, payload: unknown): T => {
  const parsed = schema.safeParse(payload);
  if (!parsed.success) throw new PermanentHandlerError(`The payload of ${type} breaks its contract`, 'INVALID_PAYLOAD');
  return parsed.data;
};

/** The survey facts of either event; a fact a schemaVersion 1 payload lacks stays `undefined`, so the store keeps what it has (ADR-0089 §1). */
const factsOf = (payload: Sent | Rated): CsatSurveyFacts => ({
  surveyId: payload.surveyId,
  productId: payload.productId,
  ticketId: payload.ticketId,
  resolutionCycle: payload.resolutionCycle,
  assigneeId: payload.assigneeId,
  ownerTeamId: payload.ownerTeamId,
  scale: payload.scale,
  source: payload.source,
  topicId: payload.topicId,
  groupId: payload.groupId,
  aliasId: payload.aliasId,
});

/**
 * ADR-0089 §1: feeds `csat_survey_facts` from the survey events. It runs inside the inbox transaction of its consumer name, and every write is an
 * idempotent upsert by survey, so a redelivery or a reordering converges on the same row: the sending sets `sentAt`, a rating applies only over an older
 * one (by the survey's `aggregateVersion`), and a rating that arrives first is kept until its sending arrives.
 *
 * It never reads the survey: events of schemaVersion 1 lack scale, source and topic (and the rating lacks the owner team). The ones written before the
 * upgrade are covered by the backfill migration, which seeded those facts from the surveys; the store never erases a fact an event does not carry.
 */
export class CsatSurveyFactsHandler implements EventHandler {
  readonly consumer = 'analytics-csat-survey-facts';
  readonly eventTypes: readonly string[] = EVENT_TYPES;

  constructor(private readonly facts: CsatSurveyFactStore) {}

  async handle(event: EventEnvelope): Promise<void> {
    switch (event.type) {
      case SENT: {
        const sent = parse(satisfactionEventSchemas[SENT], event.type, event.payload);
        await this.facts.recordSent({ ...factsOf(sent), sentAt: event.occurredAt });
        return;
      }
      case RATED: {
        const rated = parse(satisfactionEventSchemas[RATED], event.type, event.payload);
        await this.facts.recordRating({ ...factsOf(rated), rating: rated.rating, ratedAt: event.occurredAt, reasonIds: rated.reasonIds, version: event.aggregateVersion });
        return;
      }
      default:
        throw new PermanentHandlerError(`${event.type} is not a CSAT survey event`, 'UNSUPPORTED_EVENT');
    }
  }
}
