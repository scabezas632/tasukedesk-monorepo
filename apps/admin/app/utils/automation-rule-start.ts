import type { AutomationAction, AutomationConditions } from '@tasuke/sdk';
import { AUTOMATION_EVENT_GROUPS, emptyRuleDraft, STARTING_TIME_TRIGGER } from './automation-rule-draft';
import type { AutomationEventName, RuleDraft, TriggerDraft } from './automation-rule-draft';

/** The rules most products need, ready but for what only the administrator knows. */
export const RULE_TEMPLATES = ['topicPriority', 'topicAssignee', 'slaNotice', 'waitingReminder', 'closeSolved', 'acknowledgement'] as const;
type RuleTemplate = (typeof RULE_TEMPLATES)[number];

/** What a rule can start from when it starts from nothing: every event, and a time in a status, by what they are about. */
export const TRIGGER_GROUPS: readonly { readonly id: (typeof AUTOMATION_EVENT_GROUPS)[number]['id']; readonly starts: readonly (AutomationEventName | 'TIME')[] }[] = AUTOMATION_EVENT_GROUPS.map(
  ({ id, events }) => ({ id, starts: id === 'deadlines' ? ['TIME', ...events] : events }),
);

/** A new rule as it starts, always off, and the step it opens at: the first one that still asks for something. */
export interface RuleStart {
  readonly draft: RuleDraft;
  readonly step: 'when' | 'if';
}

type Say = (key: string, params?: Readonly<Record<string, unknown>>) => string;

const START = 'config.automations.start.template';
const CREATED: TriggerDraft = { kind: 'EVENT', event: 'TICKET_CREATED' };
/** A condition on a topic still to be chosen: empty, where «without a topic» is `null`. */
const A_TOPIC: AutomationConditions['all'] = [{ field: 'TOPIC', operator: 'IS', value: '' }];

function templateOf(template: RuleTemplate, t: Say): { trigger: TriggerDraft; all?: AutomationConditions['all']; action: AutomationAction } {
  switch (template) {
    case 'topicPriority':
      return { trigger: CREATED, all: A_TOPIC, action: { type: 'SET_PRIORITY', priority: 'HIGH' } };
    case 'topicAssignee':
      return { trigger: CREATED, all: A_TOPIC, action: { type: 'SET_ASSIGNEE', agentId: '' } };
    case 'slaNotice':
      return { trigger: { kind: 'EVENT', event: 'SLA_BREACHED' }, action: { type: 'NOTIFY_AGENTS', recipients: { kind: 'ASSIGNEE' }, text: t(`${START}.slaNotice.writes`) } };
    case 'waitingReminder':
      return { trigger: { ...STARTING_TIME_TRIGGER, amount: 2, statusScope: 'WAITING_CUSTOMER' }, action: { type: 'ADD_INTERNAL_NOTE', note: { source: 'TEXT', text: t(`${START}.waitingReminder.writes`) } } };
    case 'closeSolved':
      return { trigger: { ...STARTING_TIME_TRIGGER, amount: 4, statusScope: 'SOLVED' }, action: { type: 'SET_STATUS_CATEGORY', category: 'CLOSED' } };
    case 'acknowledgement':
      return { trigger: CREATED, action: { type: 'SEND_CUSTOMER_NOTICE', template: t(`${START}.acknowledgement.writes`, { number: '{{ticket.number}}', product: '{{product.name}}' }) } };
  }
}

/** The rule a start stands for: a template, or a trigger and nothing else. `undefined` when there is no such start. */
export function ruleStart(id: string, t: Say): RuleStart | undefined {
  const template = RULE_TEMPLATES.find((one) => one === id);
  if (template !== undefined) {
    const { trigger, all = [], action } = templateOf(template, t);
    return { step: all.length > 0 ? 'if' : 'when', draft: { ...emptyRuleDraft(), name: t(`${START}.${template}.title`), trigger, conditions: { all, any: [] }, actions: [action] } };
  }
  const start = TRIGGER_GROUPS.flatMap(({ starts }) => starts).find((one) => one === id);
  if (start === undefined) return undefined;
  const blank = { ...emptyRuleDraft(), actions: [] };
  return start === 'TIME' ? { step: 'when', draft: { ...blank, trigger: STARTING_TIME_TRIGGER } } : { step: 'if', draft: { ...blank, trigger: { kind: 'EVENT', event: start } } };
}
