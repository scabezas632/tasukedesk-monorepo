import { satisfactionEventSchemas } from '@tasuke/contracts';
import type { EventEnvelope } from '../../../shared/application/event-envelope.js';
import type { EventHandler } from '../../../shared/application/event-handler.js';
import { PermanentHandlerError } from '../../../shared/application/permanent-handler-error.js';
import { isLowRating } from '../../../shared/kernel/satisfaction-scale.js';
import type { ReplySettingsDirectory } from '../../../ticketing/application/ports/reply-settings.directory.js';
import type { NotifyAgents } from '../../../notifications/application/notify-agents.js';
import { SatisfactionSurveySnapshotUnavailableError } from '../../application/satisfaction-survey-snapshot-unavailable.error.js';
import type { SatisfactionSurveyRepository } from '../../domain/satisfaction-survey.repository.js';

const RATED = 'satisfaction.rated';
const REASON = 'satisfaction-low-rating';

/** ADR-0086 §7: bell notice to the assignee at send time when the rating is low and the product keeps the bell on. */
export class SatisfactionLowRatingNotificationsHandler implements EventHandler {
  readonly consumer = 'notifications-satisfaction';
  readonly eventTypes = [RATED] as const;

  constructor(
    private readonly notify: NotifyAgents,
    private readonly products: ReplySettingsDirectory,
    private readonly surveys: SatisfactionSurveyRepository,
  ) {}

  async handle(event: EventEnvelope): Promise<void> {
    const payload = satisfactionEventSchemas[RATED].safeParse(event.payload);
    if (!payload.success) throw new PermanentHandlerError(`The payload of ${RATED} breaks its contract`, 'INVALID_PAYLOAD');
    const rated = payload.data;
    if (rated.assigneeId === null) return;
    const settings = await this.products.replySettingsFor(rated.productId);
    if (settings.isNone() || !settings.unwrap().satisfactionSurvey.lowRatingBellEnabled) return;
    const found = await this.surveys.findById(rated.surveyId);
    if (found.isNone()) throw new SatisfactionSurveySnapshotUnavailableError(rated.surveyId);
    const scale = found.unwrap().toSnapshot().scale;
    if (!isLowRating(scale, rated.rating)) return;
    const result = await this.notify.execute({
      actor: { type: 'SYSTEM', tenantId: event.tenantId, reason: REASON },
      sourceEventId: event.id,
      trigger: { kind: 'SATISFACTION_LOW_RATING', ticketId: rated.ticketId, assigneeId: rated.assigneeId, rating: rated.rating },
    });
    if (result.isErr()) throw result.unwrapErr();
  }
}
