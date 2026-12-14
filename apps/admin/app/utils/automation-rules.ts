import type { AutomationRule, AutomationTrigger } from '@tasuke/sdk';
import { largestExactUnit } from './automation-rule-draft';

type Translate = (key: string, params?: Record<string, string | number>) => string;

/** What triggers the rule, in a few words (ADR-0085 §1). `statusName` names the exact status a time rule waits in; without it, its category is said. */
export function describeAutomationTrigger(trigger: AutomationTrigger, t: Translate, statusName?: (id: string) => string): string {
  if (trigger.type === 'EVENT') return t(`config.automations.trigger.event.${trigger.event}`);
  const after = largestExactUnit(trigger.after.amount, trigger.after.unit);
  const unit = Number.isFinite(after.amount)
    ? t(`config.automations.trigger.timeUnit.${after.unit}`, { count: after.amount })
    : `${t('config.automations.sentence.gap')} ${t(`config.automations.editor.timeUnitOption.${after.unit}`).toLocaleLowerCase()}`; // still to be typed in the editor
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

/** The rules that run in one pass: those of one event, or every rule by time, which are checked together once an hour. */
export interface AutomationRuleGroup<Rule extends AutomationRule = AutomationRule> {
  readonly trigger: Extract<AutomationTrigger, { type: 'EVENT' }>['event'] | 'TIME';
  readonly rules: Rule[];
}

/** The list by what triggers each rule: the order of a product only counts between the rules of one group. The groups come in the order their first rule has in the list. */
export function groupAutomationRules<Rule extends AutomationRule>(rules: readonly Rule[]): AutomationRuleGroup<Rule>[] {
  const groups = new Map<AutomationRuleGroup['trigger'], Rule[]>();
  for (const rule of rules) {
    const trigger = rule.trigger.type === 'TIME' ? 'TIME' : rule.trigger.event;
    groups.set(trigger, [...(groups.get(trigger) ?? []), rule]);
  }
  return [...groups].map(([trigger, inGroup]) => ({ trigger, rules: inGroup }));
}

/** The ids of the whole list with two rules swapped, which is how one moves past the other: the API takes the order of every rule of the product. */
export const withRulesSwapped = (rules: readonly Pick<AutomationRule, 'id'>[], one: string, other: string): string[] => rules.map(({ id }) => (id === one ? other : id === other ? one : id));

/** Whether a ticket in the status one rule by time waits in can be in the status of the other. */
function shareStatus(one: AutomationTrigger, other: AutomationTrigger): boolean {
  if (one.type !== 'TIME' || other.type !== 'TIME' || one.status === null || other.status === null) return true;
  return one.status.category === other.status.category && (one.status.statusId === null || other.status.statusId === null || one.status.statusId === other.status.statusId);
}

/** The rules a ticket may go through after the rule `ruleId` of their group: the ones turned on below it. */
export function rulesAfter(group: readonly AutomationRule[], ruleId: string): AutomationRule[] {
  const at = group.findIndex((rule) => rule.id === ruleId);
  const one = group[at];
  return one === undefined ? [] : group.slice(at + 1).filter((rule) => rule.enabled && shareStatus(one.trigger, rule.trigger));
}

/** The rules of its group that a ticket does not go through once the rule `ruleId` applied to it: the ones after a rule that is on and stops there. */
export function rulesLeftOut(group: readonly AutomationRule[], ruleId: string): AutomationRule[] {
  const stops = group.some((rule) => rule.id === ruleId && rule.enabled && rule.stopProcessing);
  return stops ? rulesAfter(group, ruleId) : [];
}
