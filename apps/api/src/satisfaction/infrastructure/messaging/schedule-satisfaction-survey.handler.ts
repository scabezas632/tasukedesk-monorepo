import { ticketingEventSchemas } from '@tasuke/contracts';
import type { EventEnvelope } from '../../../shared/application/event-envelope.js';
import type { EventHandler } from '../../../shared/application/event-handler.js';
import { PermanentHandlerError } from '../../../shared/application/permanent-handler-error.js';
import type { Scheduler } from '../../../shared/application/scheduler.js';
import { StatusCategory } from '../../../shared/kernel/status-category.js';
import type { ReplySettingsDirectory } from '../../../ticketing/application/ports/reply-settings.directory.js';
import { sendSurveyDedupeKey, sendSurveyTaskOf } from '../../application/send-survey-task.js';

const STATUS_CHANGED = 'ticketing.ticket-status-changed';
const REOPENED = 'ticketing.ticket-reopened';

/**
 * ADR-0086 §1: entering `SOLVED` schedules `satisfaction.send-survey` after the product delay; reopen cancels the pending task for that cycle.
 * Imported tickets (ADR-0078) do not schedule: historical SOLVED imports must not e-mail CSAT surveys.
 */
export class ScheduleSatisfactionSurveyHandler implements EventHandler {
  readonly consumer = 'satisfaction-schedule-survey';
  readonly eventTypes = [STATUS_CHANGED, REOPENED] as const;

  constructor(
    private readonly scheduler: Scheduler,
    private readonly products: ReplySettingsDirectory,
  ) {}

  async handle(event: EventEnvelope): Promise<void> {
    if (event.type === REOPENED) {
      const payload = ticketingEventSchemas[REOPENED].safeParse(event.payload);
      if (!payload.success) throw new PermanentHandlerError('The payload of ticketing.ticket-reopened breaks its contract', 'INVALID_PAYLOAD');
      await this.scheduler.cancelByKey(sendSurveyDedupeKey(payload.data.ticketId, payload.data.resolutionCycle));
      return;
    }
    const payload = ticketingEventSchemas[STATUS_CHANGED].safeParse(event.payload);
    if (!payload.success) throw new PermanentHandlerError('The payload of ticketing.ticket-status-changed breaks its contract', 'INVALID_PAYLOAD');
    // Only ENTERING SOLVED opens a cycle: a move within SOLVED (an event written before the domain stopped naming a cycle on it included) schedules nothing.
    const { from, to, resolutionCycle } = payload.data;
    if (to !== StatusCategory.SOLVED || from === StatusCategory.SOLVED || resolutionCycle === undefined) return;
    await this.schedule(payload.data.ticketId, payload.data.productId, resolutionCycle, event.occurredAt);
  }

  private async schedule(ticketId: string, productId: string, resolutionCycle: number, occurredAt: Date): Promise<void> {
    const settings = await this.products.replySettingsFor(productId);
    if (settings.isNone()) return;
    const { delayHours } = settings.unwrap().satisfactionSurvey;
    const runAt = new Date(occurredAt.getTime() + delayHours * 3_600_000);
    await this.scheduler.schedule(sendSurveyTaskOf({ ticketId, resolutionCycle }, runAt));
  }
}
