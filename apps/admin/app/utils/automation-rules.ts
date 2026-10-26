import type { AutomationRule, AutomationTrigger } from '@tasuke/sdk';

type Translate = (key: string, params?: Record<string, string | number>) => string;

/** A short line for the list: what triggers the rule (ADR-0085 §1). */
export function describeAutomationTrigger(trigger: AutomationTrigger, t: Translate): string {
  if (trigger.type === 'EVENT') return t(`config.automations.trigger.event.${trigger.event}`);
  const unit = t(`config.automations.trigger.timeUnit.${trigger.after.unit}`, { count: trigger.after.amount });
  if (trigger.status === null) return t('config.automations.trigger.timeAny', { amount: trigger.after.amount, unit });
  const category = t(`config.automations.statusCategory.${trigger.status.category}`);
  return t('config.automations.trigger.timeInStatus', { amount: trigger.after.amount, unit, category });
}

/** How many actions the rule holds, for the list row. */
export function automationActionCount(rule: AutomationRule): number {
  return rule.actions.length;
}
