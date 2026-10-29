import { satisfactionEventSchemas } from '@tasuke/contracts';
import type { z } from 'zod';
import type { EventEnvelope } from '../../../shared/application/event-envelope.js';
import type { EventHandler } from '../../../shared/application/event-handler.js';
import { PermanentHandlerError } from '../../../shared/application/permanent-handler-error.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import type { TicketActivityStore } from '../../../ticketing/application/ports/ticket-activity.store.js';
import type { TicketActivityActor, TicketActivityEntry, TicketActivityFact } from '../../../ticketing/application/ticket-activity.js';
import { SatisfactionSurveySnapshotUnavailableError } from '../../application/satisfaction-survey-snapshot-unavailable.error.js';
import { SATISFACTION_SURVEY_PROJECTION_GRACE_MS, surveyForProjection } from '../../application/survey-for-projection.js';
import type { SatisfactionSurveySnapshot } from '../../domain/satisfaction-survey.js';
import type { SatisfactionSurveyRepository } from '../../domain/satisfaction-survey.repository.js';
import type { Clock } from '../../../shared/kernel/clock.js';

const schemas = satisfactionEventSchemas;
type EventType = keyof typeof schemas;
type Payload<T extends EventType> = z.infer<(typeof schemas)[T]>;

const EVENT_TYPES = ['satisfaction.survey-sent', 'satisfaction.survey-skipped', 'satisfaction.rated'] as const satisfies readonly EventType[];
type SatisfactionActivityEvent = (typeof EVENT_TYPES)[number];

const parse = <T extends EventType>(type: T, payload: unknown): Payload<T> => {
  const parsed = (schemas[type] as z.ZodType).safeParse(payload);
  if (!parsed.success) throw new PermanentHandlerError(`The payload of ${type} breaks its contract`, 'INVALID_PAYLOAD');
  return parsed.data as Payload<T>;
};

const actorOf = (event: EventEnvelope): TicketActivityActor =>
  event.actor.type === 'SYSTEM' ? { type: 'SYSTEM', id: null } : { type: event.actor.type, id: canonicalUuid(event.actor.id) ?? null };

/** ADR-0086 §8-§9: projects satisfaction outbox events into the ticket activity store (ADR-0067). */
export class SatisfactionTicketActivityHandler implements EventHandler {
  readonly consumer = 'ticket-activity-satisfaction';
  readonly eventTypes: readonly string[] = EVENT_TYPES;

  constructor(
    private readonly store: TicketActivityStore,
    private readonly surveys: SatisfactionSurveyRepository,
    private readonly clock: Clock,
  ) {}

  async handle(event: EventEnvelope): Promise<void> {
    if (!(EVENT_TYPES as readonly string[]).includes(event.type)) throw new PermanentHandlerError(`${event.type} is not a satisfaction activity event`, 'UNSUPPORTED_EVENT');
    const type = event.type as SatisfactionActivityEvent;
    const fact = await this.factOf(type, event.payload, event);
    const entry: TicketActivityEntry = { ticketId: fact.ticketId, eventId: event.id, occurredAt: event.occurredAt, actor: actorOf(event), fact: fact.fact };
    await this.store.append([entry]);
  }

  private async factOf(type: SatisfactionActivityEvent, payload: unknown, event: EventEnvelope): Promise<{ readonly ticketId: string; readonly fact: TicketActivityFact }> {
    switch (type) {
      case 'satisfaction.survey-sent': {
        const sent = parse(type, payload);
        return {
          ticketId: sent.ticketId,
          fact: { type: 'SATISFACTION_SURVEY_SENT', surveyId: sent.surveyId, resolutionCycle: sent.resolutionCycle, assigneeId: sent.assigneeId },
        };
      }
      case 'satisfaction.survey-skipped': {
        const skipped = parse(type, payload);
        return {
          ticketId: skipped.ticketId,
          fact: { type: 'SATISFACTION_SURVEY_SKIPPED', resolutionCycle: skipped.resolutionCycle, reason: skipped.reason },
        };
      }
      case 'satisfaction.rated': {
        const rated = parse(type, payload);
        const survey = surveyForProjection(await this.surveys.findById(rated.surveyId), rated.surveyId, event.occurredAt, this.clock.now(), 'activity');
        const snapshot = survey.toSnapshot();
        if (isOlderThan(snapshot, event.occurredAt) && !graceOver(event.occurredAt, this.clock.now())) throw new SatisfactionSurveySnapshotUnavailableError(rated.surveyId);
        const own = isStateOfThisRating(snapshot, rated, event.occurredAt);
        return {
          ticketId: rated.ticketId,
          fact: {
            type: 'SATISFACTION_RATED',
            surveyId: rated.surveyId,
            resolutionCycle: rated.resolutionCycle,
            rating: rated.rating,
            scale: snapshot.scale,
            reasonTexts: own ? snapshot.reasons.map((r) => r.text) : [],
            comment: own ? snapshot.comment : null,
          },
        };
      }
    }
  }
}

/**
 * Whether the survey read predates this rating (a lagging read). The activity store writes once per event id, so a line written from it would miss its reasons
 * and comment for good: the consumer retries within the grace window instead, and only a later edit (a newer read) or an exhausted window leaves them out.
 */
function isOlderThan(snapshot: SatisfactionSurveySnapshot, occurredAt: Date): boolean {
  return snapshot.ratedAt === null || snapshot.ratedAt.getTime() < occurredAt.getTime();
}

function graceOver(occurredAt: Date, now: Date): boolean {
  return now.getTime() - occurredAt.getTime() >= SATISFACTION_SURVEY_PROJECTION_GRACE_MS;
}

/**
 * Whether the survey still holds the state this rating wrote (ADR-0086 §5: the last POST wins, so a later edit replaces it). Only then are its captured reason
 * texts and comment this rating's; events carry ids and `hasComment` only (§8), so a line written after an edit omits them rather than show the edit's.
 */
function isStateOfThisRating(
  snapshot: SatisfactionSurveySnapshot,
  rated: { readonly rating: number; readonly reasonIds: readonly string[]; readonly hasComment: boolean },
  occurredAt: Date,
): boolean {
  const sameReasons = snapshot.reasonIds.length === rated.reasonIds.length && rated.reasonIds.every((id) => snapshot.reasonIds.includes(id));
  return (
    snapshot.ratedAt !== null &&
    snapshot.ratedAt.getTime() === occurredAt.getTime() &&
    snapshot.rating === rated.rating &&
    sameReasons &&
    (snapshot.comment !== null) === rated.hasComment
  );
}
