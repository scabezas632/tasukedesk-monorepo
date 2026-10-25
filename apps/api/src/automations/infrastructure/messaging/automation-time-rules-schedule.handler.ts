import type { EventEnvelope } from '../../../shared/application/event-envelope.js';
import type { EventHandler } from '../../../shared/application/event-handler.js';
import type { Scheduler } from '../../../shared/application/scheduler.js';
import { AUTOMATION_RULE_CREATED, AUTOMATION_RULE_ENABLED, AUTOMATION_RULE_UPDATED } from '../../domain/automation-rule.js';
import { timeRulesTaskOf } from '../../application/run-time-rules.js';

/**
 * ADR-0085 §4: a product whose rules were created, edited or enabled gets the hourly check of its rules by time, due at once (one per product: the dedupe key
 * leaves a pending one as it is). The check itself decides: it runs again every hour while the product has an enabled rule by time and ends once it has none,
 * so a disabled or deleted rule needs nothing here. Inside the inbox of its consumer: the task commits with the inbox row.
 */
export class AutomationTimeRulesScheduleHandler implements EventHandler {
  /** Part of the inbox key. Never rename it. */
  readonly consumer = 'automations-time-rules-schedule';
  readonly eventTypes = [AUTOMATION_RULE_CREATED, AUTOMATION_RULE_UPDATED, AUTOMATION_RULE_ENABLED];

  constructor(private readonly scheduler: Pick<Scheduler, 'schedule'>) {}

  async handle(event: EventEnvelope): Promise<void> {
    if (event.productId === null) return; // a rule always belongs to a product
    await this.scheduler.schedule(timeRulesTaskOf(event.productId, event.occurredAt));
  }
}
