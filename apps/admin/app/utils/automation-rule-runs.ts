import type { AutomationRuleListItem, AutomationRuleRun, AutomationRuleRunActionsItem } from '@tasuke/sdk';
import { referenceName } from './automation-rule-sentence';
import type { RuleWords } from './automation-rule-sentence';
import type { Lookup } from './directory';
import { formatRecentDateTime } from './format';
import { problemMessageKey } from './problem';

/** The words of the panel and whether it has some for a code the API may add one day. */
export interface RunWords extends RuleWords {
  readonly te: (key: string) => boolean;
}

const RUNS = 'config.automations.runs';

/** What triggered a run; `null` is the hourly check of a rule by time. */
export function runEventLabel(event: AutomationRuleRun['event'], { t, te }: RunWords): string {
  if (event === null) return t(`${RUNS}.timeCheck`);
  const key = `config.automations.trigger.event.${event}`;
  return te(key) ? t(key) : t(`${RUNS}.unknownEvent`);
}

/** Why an action of a rule could not be done: the words of the rules for that code, else those of the panel. */
export function sayRefusal(code: string, { t, te }: RunWords): string {
  const own = `config.automations.refusal.${code}`;
  if (te(own)) return t(own);
  const key = problemMessageKey(code, te);
  return t(key === 'errors.UNKNOWN' ? 'config.automations.refusal.OTHER' : key);
}

/** The field an action sets; an action on a category moves the ticket to a status, so it is the status that changes (ADR-0148 §1). */
const FIELDS: Readonly<Partial<Record<AutomationRuleRunActionsItem['type'], 'priority' | 'assignee' | 'topic' | 'status'>>> = {
  SET_PRIORITY: 'priority',
  SET_ASSIGNEE: 'assignee',
  SET_TOPIC: 'topic',
  SET_STATUS: 'status',
  SET_STATUS_CATEGORY: 'status',
};

/** What an action did, or would do in a trial: the field and its two values («Prioridad», «Normal», «Alta»), or one phrase when there are no two values to show. */
export interface SaidAction {
  readonly what: string;
  readonly change?: { readonly from: string; readonly to: string };
  readonly outcome: AutomationRuleRunActionsItem['outcome'];
  readonly reason?: string;
}

/** `tense`: what a run did is past («ya era Alta»), what a trial finds is now («ya es Alta»). */
export function sayActionResult(action: AutomationRuleRunActionsItem, lookup: Lookup, words: RunWords, tense: 'past' | 'now' = 'past'): SaidAction {
  const { t, te } = words;
  const { outcome, change } = action;
  const field = FIELDS[action.type];
  if (change !== undefined && field !== undefined) {
    const value = (held: string | null): string => {
      if (held === null) return t(`config.automations.conditions.${field === 'topic' ? 'noTopic' : 'unassigned'}`);
      return field === 'priority' ? t(`tickets.priority.${held}`) : referenceName(field === 'assignee' ? 'agent' : field, held, lookup, t);
    };
    if (outcome === 'DONE') return { what: t(`${RUNS}.field.${field}`), change: { from: value(change.from), to: value(change.to) }, outcome };
    if (outcome === 'UNCHANGED') return { what: t(`${RUNS}.already.${tense}.${change.to === null ? 'unassigned' : field}`, { value: value(change.to) }), outcome };
  }
  const key = `${RUNS}.action.${action.type}`;
  const what = te(key) ? t(key) : t(`${RUNS}.unknownAction`);
  return outcome === 'REFUSED' && action.code !== undefined ? { what, outcome, reason: sayRefusal(action.code, words) } : { what, outcome };
}

/** How long the history keeps a run (ADR-0085 §7), and so how far back the last time is known (ADR-0148 §3). */
const DAYS_KEPT = 90;

/** When a rule last applied. «Never» is said only of a rule younger than what the history keeps: of an older one, nothing is known before that. */
export function sayLastRan(rule: Pick<AutomationRuleListItem, 'lastRanAt' | 'createdAt'>, now: number, { t, locale }: RuleWords): string {
  if (rule.lastRanAt != null) return t(`${RUNS}.last.at`, { when: formatRecentDateTime(rule.lastRanAt, now, locale) });
  return t(`${RUNS}.last.${now - Date.parse(rule.createdAt) < DAYS_KEPT * 24 * 60 * 60 * 1000 ? 'never' : 'none'}`, { days: DAYS_KEPT });
}
