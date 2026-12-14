import type { AutomationTrigger } from '@tasuke/sdk';
import { largestExactUnit } from './automation-rule-draft';

type Translate = (key: string, params?: Record<string, string | number>) => string;

/** What triggers the rule, in a few words (ADR-0085 §1). `statusName` names the exact status a time rule waits in; without it, its category is said. */
export function describeAutomationTrigger(trigger: AutomationTrigger, t: Translate, statusName?: (id: string) => string): string {
  if (trigger.type === 'EVENT') return t(`config.automations.trigger.event.${trigger.event}`);
  const after = largestExactUnit(trigger.after.amount, trigger.after.unit);
  const unit = t(`config.automations.trigger.timeUnit.${after.unit}`, { count: after.amount });
  if (trigger.status === null) return t('config.automations.trigger.timeAny', { unit });
  const { statusId } = trigger.status;
  const category = statusId !== null && statusName !== undefined ? statusName(statusId) : t(`config.automations.statusCategory.${trigger.status.category}`);
  return t('config.automations.trigger.timeInStatus', { unit, category });
}

/** The longest name the API takes, in characters (`MAX_AUTOMATION_RULE_NAME`). */
const MAX_RULE_NAME = 100;

/** The name of a copy of a rule, as `wording` says it: a name with no room for that loses its own end, never what tells the copy apart. */
export function copiedRuleName(name: string, wording: (name: string) => string): string {
  const characters = [...name];
  const excess = [...wording(name)].length - MAX_RULE_NAME;
  return excess <= 0 ? wording(name) : wording(characters.slice(0, Math.max(0, characters.length - excess)).join('').trimEnd());
}
