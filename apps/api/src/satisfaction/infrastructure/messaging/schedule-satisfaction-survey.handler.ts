import { ticketingEventSchemas } from '@tasuke/contracts';
import type { EventEnvelope } from '../../../shared/application/event-envelope.js';
import type { EventHandler } from '../../../shared/application/event-handler.js';
import { PermanentHandlerError } from '../../../shared/application/permanent-handler-error.js';
import type { Scheduler } from '../../../shared/application/scheduler.js';
import { StatusCategory } from '../../../shared/kernel/status-category.js';
import type { ReplySettingsDirectory } from '../../../ticketing/application/ports/reply-settings.directory.js';
import type { TicketRepository } from '../../../ticketing/domain/ticket.repository.js';
import { sendSurveyDedupeKey, sendSurveyTaskOf } from '../../application/send-survey-task.js';

const STATUS_CHANGED = 'ticketing.ticket-status-changed';
const IMPORTED = 'ticketing.ticket-imported';
const REOPENED = 'ticketing.ticket-reopened';

/**
 * ADR-0086 §1: entering `SOLVED` schedules `satisfaction.send-survey` after the product delay; reopen cancels the pending task for the current cycle.
 */
export class ScheduleSatisfactionSurveyHandler implements EventHandler {
  readonly consumer = 'satisfaction-schedule-survey';
  readonly eventTypes = [STATUS_CHANGED, IMPORTED, REOPENED] as const;

  constructor(
    private readonly scheduler: Scheduler,
    private readonly products: ReplySettingsDirectory,
    private readonly tickets: TicketRepository,
  ) {}

  async handle(event: EventEnvelope): Promise<void> {
    if (event.type === REOPENED) {
      const payload = ticketingEventSchemas[REOPENED].safeParse(event.payload);
      if (!payload.success) throw new PermanentHandlerError('The payload of ticketing.ticket-reopened breaks its contract', 'INVALID_PAYLOAD');
      const ticket = await this.tickets.findById(payload.data.ticketId);
      if (ticket.isNone()) return;
      await this.scheduler.cancelByKey(sendSurveyDedupeKey(payload.data.ticketId, ticket.unwrap().toSnapshot().resolutionCycle));
      return;
    }
    if (event.type === STATUS_CHANGED) {
      const payload = ticketingEventSchemas[STATUS_CHANGED].safeParse(event.payload);
      if (!payload.success) throw new PermanentHandlerError('The payload of ticketing.ticket-status-changed breaks its contract', 'INVALID_PAYLOAD');
      if (payload.data.to !== StatusCategory.SOLVED || payload.data.resolutionCycle === undefined) return;
      await this.schedule(payload.data.ticketId, payload.data.productId, payload.data.resolutionCycle, event.occurredAt);
      return;
    }
    const payload = ticketingEventSchemas[IMPORTED].safeParse(event.payload);
    if (!payload.success) throw new PermanentHandlerError('The payload of ticketing.ticket-imported breaks its contract', 'INVALID_PAYLOAD');
    if (payload.data.statusCategory !== StatusCategory.SOLVED || payload.data.resolutionCycle === undefined) return;
    await this.schedule(payload.data.ticketId, payload.data.productId, payload.data.resolutionCycle, event.occurredAt);
  }

  private async schedule(ticketId: string, productId: string, resolutionCycle: number, occurredAt: Date): Promise<void> {
    const settings = await this.products.replySettingsFor(productId);
    if (settings.isNone()) return;
    const { delayHours } = settings.unwrap().satisfactionSurvey;
    const runAt = new Date(occurredAt.getTime() + delayHours * 3_600_000);
    await this.scheduler.schedule(sendSurveyTaskOf({ ticketId, resolutionCycle }, runAt));
  }
}
