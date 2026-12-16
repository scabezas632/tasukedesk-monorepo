import type { AutomationCondition, AutomationConditionTrial, AutomationRule, AutomationRuleTrial } from '@tasuke/sdk';
import { sayActionResult } from './automation-rule-runs';
import type { RunWords, SaidAction } from './automation-rule-runs';
import { automationRuleSteps, referenceName } from './automation-rule-sentence';
import type { RuleNames } from './automation-rule-sentence';
import { formatRecentDateTime } from './format';
import { aliasName } from './report-entry-filters';

const TRIAL = 'config.automations.trial';

/** One thing the rule asks of a ticket: the words of the rule, whether the ticket has it, and what it has there. `stops`: the rule does not apply because of it, which an alternative does only when no other holds. */
export interface SaidCheck {
  readonly holds: boolean;
  readonly stops: boolean;
  readonly text: string;
  readonly actual: string;
}
/** A trial in words (ADR-0148 §4). `supposes` is what it takes for granted: the event of the rule, which has not happened to the ticket. */
export interface SaidTrial {
  readonly checks: SaidCheck[];
  readonly actions: SaidAction[];
  readonly supposes?: string;
}

/** What the ticket has where a condition looks, by name. Only its ids and codes come from the API. */
function sayActual(condition: AutomationCondition, actual: AutomationConditionTrial['actual'], { lookup, aliases, customFields, products }: RuleNames, { t, locale }: RunWords): string {
  if (actual === undefined) return t(`${TRIAL}.absent`);
  const gone = t('config.automations.sentence.gone');
  const list = (names: string[]): string => new Intl.ListFormat(locale, { type: 'conjunction' }).format(names);
  if (condition.field === 'CUSTOM_FIELD') {
    if (actual === null || (Array.isArray(actual) && actual.length === 0)) return t(`${TRIAL}.none.CUSTOM_FIELD`);
    if (typeof actual === 'boolean') return t(`config.automations.conditions.${actual ? 'checked' : 'unchecked'}`);
    const options = customFields?.find((field) => field.id === condition.fieldId)?.options ?? [];
    return list((Array.isArray(actual) ? actual : [actual]).map((value) => options.find((option) => option.value === value)?.label ?? String(value)));
  }
  if (Array.isArray(actual)) return actual.length === 0 ? t(`${TRIAL}.none.TAGS`) : list(actual.map((id) => referenceName('tag', id, lookup, t)));
  const held = actual === null ? undefined : String(actual);
  switch (condition.field) {
    case 'CHANNEL':
      return held === undefined ? gone : t(`tickets.activity.source.${held}`);
    case 'ORIGIN':
      return held === undefined ? gone : t(`config.automations.conditions.origin.${held}`);
    case 'PRIORITY':
      return held === undefined ? gone : t(`tickets.priority.${held}`);
    case 'STATUS_CATEGORY':
      return held === undefined ? gone : t(`config.automations.statusCategory.${held}`);
    case 'CUSTOMER_REQUIRED_FIELDS':
      return held === undefined ? gone : t(`config.automations.conditions.customerFields.${held}`);
    case 'SLA':
      return t(held === undefined ? `${TRIAL}.none.SLA` : `config.automations.conditions.sla.${held}`);
    case 'TOPIC':
      return held === undefined ? t('config.automations.conditions.noTopic') : referenceName('topic', held, lookup, t);
    case 'ASSIGNEE':
      return held === undefined ? t('config.automations.conditions.unassigned') : referenceName('agent', held, lookup, t);
    case 'COMPANY':
      return held === undefined ? t('config.automations.conditions.noCompany') : (lookup.companyName(held) ?? gone);
    case 'OWNER_TEAM':
    case 'ESCALATION_TEAM':
      return lookup.teamName(held) ?? gone;
    case 'INTERNAL_REQUEST_PRODUCT':
      return products?.find((product) => product.id === held)?.name ?? gone;
    case 'ORIGIN_TICKET_STATE':
      return held === undefined ? gone : t(`config.automations.conditions.originState.${held}`);
    case 'STATUS':
      return held === undefined ? gone : referenceName('status', held, lookup, t);
    case 'ALIAS': {
      if (held === undefined) return t(`${TRIAL}.none.ALIAS`);
      const alias = aliases?.find((candidate) => candidate.id === held);
      return alias === undefined ? gone : aliasName(alias, t);
    }
    default:
      return gone; // the API may know a field this panel does not yet
  }
}

/** What the trial of `rule` found on a ticket: each thing the rule asks, in its own words and its order, and what each action would do. */
export function sayTrial(rule: Pick<AutomationRule, 'trigger' | 'conditions' | 'actions'>, trial: AutomationRuleTrial, names: RuleNames, words: RunWords, now: number): SaidTrial {
  const { t, locale } = words;
  const said = automationRuleSteps(rule, names, words);
  const oneHolds = trial.conditions.any.some(({ holds }) => holds);
  const check = (group: 'all' | 'any', wording: (text: string) => string): SaidCheck[] =>
    rule.conditions[group].flatMap((condition, index) => {
      const found = trial.conditions[group][index];
      return found === undefined ? [] : [{ holds: found.holds, stops: !found.holds && !(group === 'any' && oneHolds), text: wording(said[group][index] ?? ''), actual: sayActual(condition, found.actual, names, words) }];
    });
  const { time } = trial;
  const status = time === null ? '' : referenceName('status', time.statusId, names.lookup, t);
  const waitedEnough = time !== null && time.inStatus && time.longEnough;
  const waited: SaidCheck[] =
    time === null
      ? []
      : [{ holds: waitedEnough, stops: !waitedEnough, text: said.when, actual: t(`${TRIAL}.since`, { status, when: formatRecentDateTime(time.statusEnteredAt, now, locale) }) }];
  return {
    checks: [...waited, ...check('all', (text) => text), ...check('any', (text) => t(`${TRIAL}.alternative`, { condition: text }))],
    actions: trial.actions.map((action, index) => {
      const result = sayActionResult(action, names.lookup, words, 'now');
      // Without two values to show, the rule's own words say more than the name of the action: «Agrega la etiqueta VIP».
      return action.change === undefined && rule.actions[index]?.type === action.type ? { ...result, what: said.actions[index] ?? result.what } : result;
    }),
    ...(rule.trigger.type === 'EVENT' ? { supposes: t(`${TRIAL}.supposes`, { event: said.when }) } : {}),
  };
}
