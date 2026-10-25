import type { EventEnvelope } from '../../../shared/application/event-envelope.js';
import type { EventHandler } from '../../../shared/application/event-handler.js';
import type { Scheduler } from '../../../shared/application/scheduler.js';
import { AUTOMATION_RULE_CREATED, AUTOMATION_RULE_ENABLED, AUTOMATION_RULE_UPDATED } from '../../domain/automation-rule.js';
import type { AutomationRuleRepository } from '../../domain/automation-rule.repository.js';
import { timeRulesTaskOf } from '../../application/run-time-rules.js';

/**
 * ADR-0085 §4: a product whose rule by time was created, edited or enabled, and is enabled now, gets the hourly check of its rules by time, due at once (one
 * per product: the dedupe key leaves a pending one as it is). The check itself decides: it runs again every hour while the product has an enabled rule by time
 * and ends once it has none, so a disabled or deleted rule needs nothing here, and a disabled one (the example every product gets) schedules nothing. Inside
 * the inbox of its consumer: the task commits with the inbox row.
 */
export class AutomationTimeRulesScheduleHandler implements EventHandler {
  /** Part of the inbox key. Never rename it. */
  readonly consumer = 'automations-time-rules-schedule';
  readonly eventTypes = [AUTOMATION_RULE_CREATED, AUTOMATION_RULE_UPDATED, AUTOMATION_RULE_ENABLED];

  constructor(
    private readonly scheduler: Pick<Scheduler, 'schedule'>,
    private readonly rules: Pick<AutomationRuleRepository, 'findById'>,
  ) {}

  async handle(event: EventEnvelope): Promise<void> {
    const found = await this.rules.findById(event.aggregateId);
    if (found.isNone()) return; // deleted since
    const rule = found.unwrap();
    if (!rule.enabled || rule.trigger.type !== 'TIME') return;
    await this.scheduler.schedule(timeRulesTaskOf(rule.productId, event.occurredAt));
  }
}
