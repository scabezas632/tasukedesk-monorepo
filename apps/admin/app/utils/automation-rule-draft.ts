import type {
  AutomationAction,
  AutomationCondition,
  AutomationRule,
  AutomationTrigger,
  CreateAutomationRuleRequest,
  UpdateAutomationRuleRequest,
} from '@tasuke/sdk';
import { customFieldConditionInvalid } from './automation-rule-custom-fields';
import { isStatusAction } from './automation-status-check';

/** The events by what they are about, as they are offered. */
export const AUTOMATION_EVENT_GROUPS = [
  { id: 'ticket', events: ['TICKET_CREATED', 'STATUS_CHANGED', 'ASSIGNEE_CHANGED', 'PRIORITY_CHANGED', 'TOPIC_CHANGED', 'CUSTOM_FIELDS_CHANGED'] },
  { id: 'customer', events: ['CUSTOMER_REPLIED'] },
  { id: 'deadlines', events: ['SLA_BREACHED', 'ESCALATION_CREATED', 'ESCALATED_TO_TEAM'] },
  { id: 'otherProduct', events: ['TICKET_CREATED_BY_MOVE', 'TICKET_CREATED_BY_SPLIT_TO_PRODUCT', 'INTERNAL_REQUEST_OPENED', 'ORIGIN_TICKET_ENDED'] },
] as const satisfies readonly { id: string; events: readonly Extract<AutomationTrigger, { type: 'EVENT' }>['event'][] }[];
export type AutomationEventName = (typeof AUTOMATION_EVENT_GROUPS)[number]['events'][number];

/** Status categories a time rule may name (ADR-0085 §1: never `CLOSED`). */
export const TIME_RULE_STATUS_CATEGORIES = ['NEW', 'OPEN', 'WAITING_CUSTOMER', 'ON_HOLD', 'SOLVED'] as const;

/** Legacy scopes the API may still return; the editor does not offer them for new rules. */
export const TIME_LEGACY_STATUS_SCOPES = ['CLOSED'] as const;

export type TimeStatusScope =
  | 'any'
  | (typeof TIME_RULE_STATUS_CATEGORIES)[number]
  | (typeof TIME_LEGACY_STATUS_SCOPES)[number];

export type TimeUnit = 'MINUTES' | 'HOURS' | 'DAYS';

const MINUTES_PER_UNIT: Readonly<Record<TimeUnit, number>> = { MINUTES: 1, HOURS: 60, DAYS: 24 * 60 };
/** The units the editor offers, largest first. */
const UNITS_LARGEST_FIRST: readonly TimeUnit[] = ['DAYS', 'HOURS', 'MINUTES'];

/** The same duration in the largest unit that divides it exactly (96 hours is 4 days; 90 minutes stays 90 minutes). */
export function largestExactUnit(amount: number, unit: TimeUnit): { amount: number; unit: TimeUnit } {
  const minutes = amount * MINUTES_PER_UNIT[unit];
  const largest = UNITS_LARGEST_FIRST.find((candidate) => minutes % MINUTES_PER_UNIT[candidate] === 0) ?? unit;
  return { amount: minutes / MINUTES_PER_UNIT[largest], unit: largest };
}

export type TriggerDraft =
  | { kind: 'EVENT'; event: AutomationEventName }
  | {
      kind: 'TIME';
      amount: number;
      unit: TimeUnit;
      statusScope: TimeStatusScope;
      /** When the rule names one status of the category; `null` means any status in the category. */
      statusId: string | null;
    };

/** What a time rule waits until it is said otherwise. */
export const STARTING_TIME_TRIGGER = { kind: 'TIME', amount: 4, unit: 'DAYS', statusScope: 'any', statusId: null } as const satisfies TriggerDraft;

export interface RuleDraft {
  name: string;
  stopProcessing: boolean;
  enabled: boolean;
  trigger: TriggerDraft;
  conditions: AutomationRule['conditions'];
  actions: AutomationAction[];
}

export function emptyRuleDraft(): RuleDraft {
  return {
    name: '',
    stopProcessing: false,
    enabled: false,
    trigger: { kind: 'EVENT', event: 'TICKET_CREATED' },
    conditions: { all: [], any: [] },
    actions: [{ type: 'SET_PRIORITY', priority: 'NORMAL' }],
  };
}

export function ruleToDraft(rule: AutomationRule): RuleDraft {
  return {
    name: rule.name,
    stopProcessing: rule.stopProcessing,
    enabled: rule.enabled,
    trigger: triggerToDraft(rule.trigger),
    conditions: { all: [...rule.conditions.all], any: [...rule.conditions.any] },
    actions: [...rule.actions],
  };
}

export function triggerToDraft(trigger: AutomationTrigger): TriggerDraft {
  if (trigger.type === 'EVENT') return { kind: 'EVENT', event: trigger.event };
  const category = trigger.status?.category;
  return {
    kind: 'TIME',
    ...largestExactUnit(trigger.after.amount, trigger.after.unit),
    statusScope: category === undefined || category === null ? 'any' : category,
    statusId: category === undefined || category === null ? null : (trigger.status?.statusId ?? null),
  };
}

export function draftToTrigger(draft: TriggerDraft): AutomationTrigger {
  if (draft.kind === 'EVENT') return { type: 'EVENT', event: draft.event };
  const status =
    draft.statusScope === 'any'
      ? null
      : { category: draft.statusScope, statusId: draft.statusId };
  return { type: 'TIME', after: { amount: draft.amount, unit: draft.unit }, status };
}

export function draftToCreate(draft: RuleDraft): CreateAutomationRuleRequest {
  return {
    name: draft.name.trim(),
    trigger: draftToTrigger(draft.trigger),
    conditions: draft.conditions,
    actions: draft.actions,
    stopProcessing: draft.stopProcessing,
    enabled: draft.enabled ? true : undefined,
  };
}

export function draftToUpdate(draft: RuleDraft, expectedVersion: number): UpdateAutomationRuleRequest {
  return {
    name: draft.name.trim(),
    trigger: draftToTrigger(draft.trigger),
    conditions: draft.conditions,
    actions: draft.actions,
    stopProcessing: draft.stopProcessing,
    expectedVersion,
  };
}

export type RuleDraftValidationIssue =
  | 'name'
  | 'actions'
  | 'timeAmount'
  | 'timeScopeClosed'
  | 'noteText'
  | 'noticeText'
  | 'agentNoticeText'
  | 'topic'
  | 'assignee'
  | 'status'
  | 'statusRepeated'
  | 'tag'
  | 'tagRepeated'
  | 'quickReply'
  | 'notifyTeam'
  | 'notifyAgents'
  | 'condition'
  | 'escalationTeamTrigger'
  | 'noticeWithEscalatedToTeam'
  | 'internalRequestProductTrigger'
  | 'noticeWithInternalRequestOpened'
  | 'originStateTrigger'
  | 'noticeWithOriginTicketEnded';

const conditionInvalid = (condition: AutomationCondition): boolean => {
  if (condition.field === 'CUSTOM_FIELD') return customFieldConditionInvalid(condition);
  if (condition.field === 'TOPIC' || condition.field === 'OWNER_TEAM' || condition.field === 'ESCALATION_TEAM' || condition.field === 'INTERNAL_REQUEST_PRODUCT' || condition.field === 'STATUS' || condition.field === 'TICKET_TAG' || condition.field === 'COMPANY_TAG' || condition.field === 'ALIAS') return condition.value === '';
  return false;
};

/** The part of the form an issue is about, the one that has to change: the name, a field of the trigger, one condition, the list of actions or one action. */
export type RuleDraftPlace = 'name' | 'timeScope' | 'timeAmount' | 'actions' | `condition-${'all' | 'any'}-${number}` | `action-${number}`;

export interface RuleDraftIssue {
  readonly issue: RuleDraftValidationIssue;
  readonly place: RuleDraftPlace;
}

/** Whether the trigger is «Se deriva a un equipo» (ADR-0149). */
export const escalatesToTeam = (trigger: TriggerDraft): boolean => trigger.kind === 'EVENT' && trigger.event === 'ESCALATED_TO_TEAM';

/** The events whose rules never send a customer notice: it would tell the customer which team the ticket went to (ADR-0149 §3), that another product was asked (ADR-0151 §3), or the origin ticket ended for a request an agent made (ADR-0154 §5). */
const NOTICE_REFUSED_EVENTS: readonly string[] = ['ESCALATED_TO_TEAM', 'INTERNAL_REQUEST_OPENED', 'ORIGIN_TICKET_ENDED'];
export const refusesCustomerNotice = (event: string | undefined): boolean => event !== undefined && NOTICE_REFUSED_EVENTS.includes(event);

/** Whether the trigger is «Termina el ticket de origen» (ADR-0154). */
export const endsOriginTicket = (trigger: TriggerDraft): boolean => trigger.kind === 'EVENT' && trigger.event === 'ORIGIN_TICKET_ENDED';

/** Whether the trigger is «Se abre una solicitud interna» (ADR-0151). */
export const opensInternalRequest = (trigger: TriggerDraft): boolean => trigger.kind === 'EVENT' && trigger.event === 'INTERNAL_REQUEST_OPENED';

function actionIssues(action: AutomationAction): RuleDraftValidationIssue[] {
  const issues: RuleDraftValidationIssue[] = [];
  if (action.type === 'ADD_INTERNAL_NOTE') {
    if (action.note.source === 'TEXT' && action.note.text.trim() === '') issues.push('noteText');
    if (action.note.source === 'QUICK_REPLY' && action.note.quickReplyId === '') issues.push('quickReply');
  }
  if (action.type === 'SEND_CUSTOMER_NOTICE' && action.template.trim() === '') issues.push('noticeText');
  if (action.type === 'NOTIFY_AGENTS') {
    if (action.text.trim() === '') issues.push('agentNoticeText');
    if (action.recipients.kind === 'TEAM' && action.recipients.teamId === '') issues.push('notifyTeam');
    if (action.recipients.kind === 'AGENTS' && action.recipients.agentIds.length === 0) issues.push('notifyAgents');
  }
  if (action.type === 'SET_TOPIC' && action.topicId === '') issues.push('topic');
  if (action.type === 'SET_ASSIGNEE' && action.agentId === '') issues.push('assignee');
  if (action.type === 'SET_STATUS' && action.statusId === '') issues.push('status');
  if ((action.type === 'ADD_TICKET_TAG' || action.type === 'REMOVE_TICKET_TAG') && action.tagId === '') issues.push('tag');
  return issues;
}

/** Everything the draft needs before it can be saved, each issue with its place in the form. */
export function ruleDraftIssues(draft: RuleDraft): RuleDraftIssue[] {
  const issues: RuleDraftIssue[] = [];
  const { trigger } = draft;
  const onEscalatedToTeam = escalatesToTeam(trigger);
  const onInternalRequest = opensInternalRequest(trigger);
  const onOriginEnded = endsOriginTicket(trigger);
  if (draft.name.trim() === '') issues.push({ issue: 'name', place: 'name' });
  if (draft.actions.length === 0) issues.push({ issue: 'actions', place: 'actions' });
  if (trigger.kind === 'TIME' && trigger.statusScope === 'CLOSED') issues.push({ issue: 'timeScopeClosed', place: 'timeScope' });
  if (trigger.kind === 'TIME' && (!Number.isInteger(trigger.amount) || trigger.amount < 1)) issues.push({ issue: 'timeAmount', place: 'timeAmount' });
  for (const group of ['all', 'any'] as const) {
    draft.conditions[group].forEach((condition, index) => {
      if (conditionInvalid(condition)) issues.push({ issue: 'condition', place: `condition-${group}-${index}` });
      // ADR-0149 §2: «Equipo de la derivación» is only read on the trigger that carries an escalation; the API refuses it elsewhere.
      if (condition.field === 'ESCALATION_TEAM' && !onEscalatedToTeam) issues.push({ issue: 'escalationTeamTrigger', place: `condition-${group}-${index}` });
      // ADR-0151 §2: «Producto de la solicitud» is only read on the trigger that carries an internal request; the API refuses it elsewhere.
      if (condition.field === 'INTERNAL_REQUEST_PRODUCT' && !onInternalRequest) issues.push({ issue: 'internalRequestProductTrigger', place: `condition-${group}-${index}` });
      // ADR-0154 §4: «Estado del ticket de origen» is only read on the trigger that carries the end of an origin ticket; the API refuses it elsewhere.
      if (condition.field === 'ORIGIN_TICKET_STATE' && !onOriginEnded) issues.push({ issue: 'originStateTrigger', place: `condition-${group}-${index}` });
    });
  }
  // ADR-0091 §5 (L11): a rule names each tag once across its tag actions; the API refuses a repeat (DUPLICATE).
  const named = new Set<string>();
  const firstOnStatus = draft.actions.findIndex(isStatusAction);
  draft.actions.forEach((action, index) => {
    for (const issue of actionIssues(action)) issues.push({ issue, place: `action-${index}` });
    // ADR-0149 §3 (golden rule 1): the notice would tell the customer which team the ticket went to.
    if (action.type === 'SEND_CUSTOMER_NOTICE' && onEscalatedToTeam) issues.push({ issue: 'noticeWithEscalatedToTeam', place: `action-${index}` });
    // ADR-0151 §3: the notice would tell the customer that another product was asked.
    if (action.type === 'SEND_CUSTOMER_NOTICE' && onInternalRequest) issues.push({ issue: 'noticeWithInternalRequestOpened', place: `action-${index}` });
    // ADR-0154 §5: whoever asked for the request is an agent, never the customer.
    if (action.type === 'SEND_CUSTOMER_NOTICE' && onOriginEnded) issues.push({ issue: 'noticeWithOriginTicketEnded', place: `action-${index}` });
    // ADR-0144 §1: one action on the status, of either kind; the API refuses a second one (DUPLICATE).
    if (isStatusAction(action) && index !== firstOnStatus) issues.push({ issue: 'statusRepeated', place: `action-${index}` });
    if ((action.type !== 'ADD_TICKET_TAG' && action.type !== 'REMOVE_TICKET_TAG') || action.tagId === '') return;
    if (named.has(action.tagId)) issues.push({ issue: 'tagRepeated', place: `action-${index}` });
    named.add(action.tagId);
  });
  return issues;
}

/** The first thing the draft needs before it can be saved, if any. */
export function ruleDraftValidationIssue(draft: RuleDraft): RuleDraftValidationIssue | undefined {
  return ruleDraftIssues(draft)[0]?.issue;
}

export function validateRuleDraft(draft: RuleDraft): boolean {
  return ruleDraftValidationIssue(draft) === undefined;
}
