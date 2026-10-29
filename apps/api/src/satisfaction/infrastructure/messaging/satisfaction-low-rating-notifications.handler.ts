import { createHash } from 'node:crypto';
import { satisfactionEventSchemas } from '@tasuke/contracts';
import type { AppLogger } from '../../../shared/application/app-logger.js';
import type { EventEnvelope } from '../../../shared/application/event-envelope.js';
import type { EventHandler } from '../../../shared/application/event-handler.js';
import { PermanentHandlerError } from '../../../shared/application/permanent-handler-error.js';
import { isLowRating } from '../../../shared/kernel/satisfaction-scale.js';
import type { ReplySettingsDirectory } from '../../../ticketing/application/ports/reply-settings.directory.js';
import type { NotifyAgents } from '../../../notifications/application/notify-agents.js';
import { surveyForProjection } from '../../application/survey-for-projection.js';
import type { SatisfactionSurveyRepository } from '../../domain/satisfaction-survey.repository.js';
import type { Clock } from '../../../shared/kernel/clock.js';

const RATED = 'satisfaction.rated';
const REASON = 'satisfaction-low-rating';

/**
 * The dedupe key of a survey's low-rating notice: one per survey (one survey per resolution cycle) and recipient, whatever number of `satisfaction.rated`
 * events it records. Sending the optional reasons, or a refreshed page, re-rates the survey (ADR-0086 §5) and must not tell the assignee again. A UUID derived
 * from the survey id (version 8, RFC 9562), so it fits the notices' `sourceEventId` and never equals an event id.
 */
export function lowRatingNoticeKeyOf(surveyId: string): string {
  const bytes = createHash('sha256').update(`satisfaction-low-rating:${surveyId.toLowerCase()}`).digest().subarray(0, 16);
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x80;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** ADR-0086 §7: bell notice to the assignee at send time when the rating is low and the product keeps the bell on; at most one per survey. */
export class SatisfactionLowRatingNotificationsHandler implements EventHandler {
  readonly consumer = 'notifications-satisfaction';
  readonly eventTypes = [RATED] as const;

  constructor(
    private readonly notify: NotifyAgents,
    private readonly products: ReplySettingsDirectory,
    private readonly surveys: SatisfactionSurveyRepository,
    private readonly clock: Clock,
    private readonly logger: AppLogger,
  ) {}

  async handle(event: EventEnvelope): Promise<void> {
    const payload = satisfactionEventSchemas[RATED].safeParse(event.payload);
    if (!payload.success) throw new PermanentHandlerError(`The payload of ${RATED} breaks its contract`, 'INVALID_PAYLOAD');
    const rated = payload.data;
    if (rated.assigneeId === null) return;
    const settings = await this.products.replySettingsFor(rated.productId);
    if (settings.isNone() || !settings.unwrap().satisfactionSurvey.lowRatingBellEnabled) return;
    const survey = surveyForProjection(await this.surveys.findById(rated.surveyId), rated.surveyId, event.occurredAt, this.clock.now(), 'bell');
    if (survey === null) {
      this.logger.warn('satisfaction_low_rating_survey_missing', { surveyId: rated.surveyId });
      return;
    }
    const scale = survey.toSnapshot().scale;
    if (!isLowRating(scale, rated.rating)) return;
    const result = await this.notify.execute({
      actor: { type: 'SYSTEM', tenantId: event.tenantId, reason: REASON },
      sourceEventId: lowRatingNoticeKeyOf(rated.surveyId),
      trigger: { kind: 'SATISFACTION_LOW_RATING', ticketId: rated.ticketId, assigneeId: rated.assigneeId, rating: rated.rating, scale },
    });
    if (result.isErr()) throw result.unwrapErr();
  }
}

/** How `SatisfactionModule` builds the handler: keeps Nest wiring and the logger port in one place. */
export function createSatisfactionLowRatingNotificationsHandler(
  notify: NotifyAgents,
  products: ReplySettingsDirectory,
  surveys: SatisfactionSurveyRepository,
  clock: Clock,
  logger: AppLogger,
): SatisfactionLowRatingNotificationsHandler {
  return new SatisfactionLowRatingNotificationsHandler(notify, products, surveys, clock, logger);
}
