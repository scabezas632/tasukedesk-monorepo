import { productsEventSchemas } from '@tasuke/contracts';
import type { EventEnvelope } from '../../../shared/application/event-envelope.js';
import type { EventHandler } from '../../../shared/application/event-handler.js';
import { PermanentHandlerError } from '../../../shared/application/permanent-handler-error.js';
import type { Scheduler } from '../../../shared/application/scheduler.js';
import { recomputeSlaDueTaskOf } from '../../application/sla-recompute-task.js';

const EVENT = 'products.sla-configured';

/**
 * ADR-0059 §3: `products.sla-configured`, read from the outbox once the product's SLA changed, schedules the recompute of the due instants of the product's
 * running clocks, and (ADR-0058 §8) the walk that suspends or restores the clocks of its tickets when the SLA was turned off or on. The event says only that
 * the SLA changed, so it is scheduled for every change; the task does nothing when neither the calendar nor the switch changed. Scheduling joins the inbox transaction of this consumer, so a redelivered event schedules it once.
 */
export class SlaConfiguredHandler implements EventHandler {
  /** Part of the inbox key. Never rename it. */
  readonly consumer = 'ticketing-sla-calendar';
  readonly eventTypes = [EVENT] as const;

  constructor(private readonly scheduler: Scheduler) {}

  async handle(event: EventEnvelope): Promise<void> {
    const parsed = productsEventSchemas[EVENT].safeParse(event.payload);
    if (!parsed.success) throw new PermanentHandlerError('The payload of products.sla-configured breaks its contract', 'INVALID_PAYLOAD'); // never echoes it
    await this.scheduler.schedule(recomputeSlaDueTaskOf(parsed.data.productId, event.occurredAt));
  }
}
