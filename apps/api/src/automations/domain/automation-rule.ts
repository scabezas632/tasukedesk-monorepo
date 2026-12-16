import { AggregateRoot } from '../../shared/kernel/aggregate-root.js';
import {
  AUTOMATION_NOTICE_FIELDS,
  AUTOMATION_NOTICE_FIELDS_AT_CREATION,
  AUTOMATION_NOTICE_FIELDS_ON_PRODUCT_CHANGE,
  customFieldPlaceholderKeysOf,
  parseAutomationNoticeTemplate,
  withCustomFieldPlaceholders,
} from '../../shared/kernel/automation-notice-template.js';
import type { DomainContext } from '../../shared/kernel/domain-context.js';
import { eventOf } from '../../shared/kernel/event-factory.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { SlaStanding } from '../../shared/kernel/sla-clock.js';
import { StatusCategory, isStatusCategory } from '../../shared/kernel/status-category.js';
import { characterCount } from '../../shared/kernel/text.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { InvalidAutomationRuleError } from './automation-rule.errors.js';
import type { AutomationRuleField, AutomationRuleFieldReason } from './automation-rule.errors.js';

/** ADR-0085 §1: what happens to a ticket that makes a rule by event look at it. */
export const AutomationEvent = {
  TICKET_CREATED: 'TICKET_CREATED',
  CUSTOMER_REPLIED: 'CUSTOMER_REPLIED',
  /** Any change of status, between two statuses of one category too, and the customer's reopening (clarification of 2026-10-24). */
  STATUS_CHANGED: 'STATUS_CHANGED',
  ASSIGNEE_CHANGED: 'ASSIGNEE_CHANGED',
  PRIORITY_CHANGED: 'PRIORITY_CHANGED',
  TOPIC_CHANGED: 'TOPIC_CHANGED',
  SLA_BREACHED: 'SLA_BREACHED',
  ESCALATION_CREATED: 'ESCALATION_CREATED',
  /** ADR-0095 section 6: a move opened the ticket in this product. «Ticket creado» never runs on it: the customer wrote nothing new. */
  TICKET_CREATED_BY_MOVE: 'TICKET_CREATED_BY_MOVE',
  /** ADR-0095 section 10: a split from another product opened the ticket in this product; «ticket creado» never runs on it either. */
  TICKET_CREATED_BY_SPLIT_TO_PRODUCT: 'TICKET_CREATED_BY_SPLIT_TO_PRODUCT',
  /** ADR-0118 §13 (Q6): «Campos modificados», any change of the ticket's custom field values, by an agent or by the customer (`TicketCustomFieldsChanged`). */
  CUSTOM_FIELDS_CHANGED: 'CUSTOM_FIELDS_CHANGED',
  /**
   * ADR-0149 §1: «Derivación a un equipo», each time the ticket reaches a team: an escalation opened with it, the ticket linked to an open escalation, or an
   * escalation of it redirected. Unlike «Derivación creada» (once per escalation window, ADR-0053 §4) it runs again for each one.
   */
  ESCALATED_TO_TEAM: 'ESCALATED_TO_TEAM',
  /**
   * ADR-0151 §1: «Se abre una solicitud interna», each time an internal request to another product is opened from a ticket of the rule's product. The rule acts
   * on that origin ticket, once per request.
   */
  INTERNAL_REQUEST_OPENED: 'INTERNAL_REQUEST_OPENED',
  /**
   * ADR-0154 §3: «Termina el ticket de origen», each time the origin ticket of an internal request is solved, closed or discarded. The rule runs in the product of
   * the DEPENDENT ticket and acts on it, once per open request. The exception to «sin encadenar» (ADR-0085 §4): it runs even when an automation changed the origin.
   */
  ORIGIN_TICKET_ENDED: 'ORIGIN_TICKET_ENDED',
} as const;
export type AutomationEvent = (typeof AutomationEvent)[keyof typeof AutomationEvent];

/** ADR-0154 §1: how the origin ticket of an internal request ends, which «Estado del ticket de origen» tests. */
export const OriginTicketState = { SOLVED: 'SOLVED', CLOSED: 'CLOSED', DISCARDED: 'DISCARDED' } as const;
export type OriginTicketState = (typeof OriginTicketState)[keyof typeof OriginTicketState];

export const AutomationTimeUnit = { MINUTES: 'MINUTES', HOURS: 'HOURS', DAYS: 'DAYS' } as const;
export type AutomationTimeUnit = (typeof AutomationTimeUnit)[keyof typeof AutomationTimeUnit];
const MINUTES_PER_UNIT = { MINUTES: 1, HOURS: 60, DAYS: 1440 } as const satisfies Record<AutomationTimeUnit, number>;

/** Not fixed by ADR-0085: a bound so that a threshold stays meaningful for a check that runs every hour. */
export const MAX_TIME_TRIGGER_MINUTES = 365 * 1440;

/** How long a ticket has been in its CURRENT status (ADR-0085 §1, clarification of 2026-10-24), as the admin wrote it. */
export interface AutomationThreshold {
  readonly amount: number;
  readonly unit: AutomationTimeUnit;
}

export const thresholdMinutesOf = (threshold: AutomationThreshold): number => threshold.amount * MINUTES_PER_UNIT[threshold.unit];

/** The status a time rule looks at (§2, golden rule 5): a category and, optionally, one status of it by id, never by name. */
export interface AutomationStatusFilter {
  readonly category: StatusCategory;
  readonly statusId: string | null;
}

/**
 * ADR-0085 §1: a rule runs when something happens to a ticket, or on the hourly check of the tickets that are not closed, discarded nor in triage, once they
 * have been in their current status for the threshold. `status` narrows the time rule to tickets in that status; `null` is any of them.
 */
export type AutomationTrigger =
  | { readonly type: 'EVENT'; readonly event: AutomationEvent }
  | { readonly type: 'TIME'; readonly after: AutomationThreshold; readonly status: AutomationStatusFilter | null };
export type AutomationTimeTrigger = Extract<AutomationTrigger, { readonly type: 'TIME' }>;

export const ConditionOperator = { IS: 'IS', IS_NOT: 'IS_NOT' } as const;
export type ConditionOperator = (typeof ConditionOperator)[keyof typeof ConditionOperator];

/**
 * ADR-0118 §13 (Q6 of 2026-11-20): how a condition tests a custom field. Which operators a field takes is its type's (`CUSTOM_FIELD_CONDITION_TYPES`): a SELECT
 * and a CHECKBOX `IS` / `IS_NOT`, a MULTI_SELECT `CONTAINS`, a NUMBER `IS`, `GT` (greater than) or `LT` (less than).
 */
export const AutomationCustomFieldOperator = { IS: 'IS', IS_NOT: 'IS_NOT', CONTAINS: 'CONTAINS', GT: 'GT', LT: 'LT' } as const;
export type AutomationCustomFieldOperator = (typeof AutomationCustomFieldOperator)[keyof typeof AutomationCustomFieldOperator];

/** The value a custom field condition compares with: an option value (≤100, as a HOST option's), a finite number or a checkbox's state. */
export type AutomationCustomFieldConditionValue = string | number | boolean;

/** The types of custom field a condition may test (ADR-0118 §13), the operators each takes and the kind of value it compares with. */
export const CUSTOM_FIELD_CONDITION_TYPES = {
  SELECT: { operators: ['IS', 'IS_NOT'], value: 'string' },
  CHECKBOX: { operators: ['IS', 'IS_NOT'], value: 'boolean' },
  NUMBER: { operators: ['IS', 'GT', 'LT'], value: 'number' },
  MULTI_SELECT: { operators: ['CONTAINS'], value: 'string' },
} as const satisfies Record<string, { readonly operators: readonly AutomationCustomFieldOperator[]; readonly value: 'string' | 'number' | 'boolean' }>;
export type AutomationCustomFieldConditionType = keyof typeof CUSTOM_FIELD_CONDITION_TYPES;

/** Whether a field of `type` takes `operator` with `value` (ADR-0118 §13). */
export function customFieldConditionFits(type: string, operator: AutomationCustomFieldOperator, value: AutomationCustomFieldConditionValue): type is AutomationCustomFieldConditionType {
  if (!Object.hasOwn(CUSTOM_FIELD_CONDITION_TYPES, type)) return false;
  const rule = CUSTOM_FIELD_CONDITION_TYPES[type as AutomationCustomFieldConditionType];
  return (rule.operators as readonly string[]).includes(operator) && typeof value === rule.value;
}

/** The longest option value (ADR-0118 §7: a HOST option's value is 1–100 characters; a static one is shorter). */
const MAX_CUSTOM_FIELD_CONDITION_TEXT = 100;

/** The channel a ticket came in by (the ticketing vocabulary, kept here: a context does not import another's domain); `INTERNAL`: an internal request (ADR-0110 §2). */
export const AutomationChannel = { WEB: 'WEB', EMAIL: 'EMAIL', API: 'API', INTERNAL: 'INTERNAL' } as const;
export type AutomationChannel = (typeof AutomationChannel)[keyof typeof AutomationChannel];

/**
 * Where a ticket came from (the ticketing vocabulary, kept here): a new request, the follow-up a customer message opens on a closed ticket, a ticket split out
 * of a message of another one (ADR-0035), a ticket a move to another product opened (ADR-0095 §4), or a ticket imported from another help desk (ADR-0078).
 */
export const AutomationOrigin = { NEW: 'NEW', FOLLOW_UP: 'FOLLOW_UP', SPLIT: 'SPLIT', MOVED: 'MOVED', IMPORTED: 'IMPORTED' } as const;
export type AutomationOrigin = (typeof AutomationOrigin)[keyof typeof AutomationOrigin];

/** The fixed priorities of a ticket (ADR-0020). */
export const AutomationPriority = { LOW: 'LOW', NORMAL: 'NORMAL', HIGH: 'HIGH', URGENT: 'URGENT' } as const;
export type AutomationPriority = (typeof AutomationPriority)[keyof typeof AutomationPriority];

/** The customer clocks of a ticket (ADR-0058 §1). */
export const AutomationSlaClock = { FIRST_RESPONSE: 'FIRST_RESPONSE', RESOLUTION: 'RESOLUTION' } as const;
export type AutomationSlaClock = (typeof AutomationSlaClock)[keyof typeof AutomationSlaClock];

/** ADR-0145 §1: whether the ticket misses a required field the customer is asked for, or none. */
export const AutomationCustomerRequiredFields = { MISSING: 'MISSING', COMPLETE: 'COMPLETE' } as const;
export type AutomationCustomerRequiredFields = (typeof AutomationCustomerRequiredFields)[keyof typeof AutomationCustomerRequiredFields];

/**
 * ADR-0085 §2: one test of a ticket. Every reference is an id: the status by its id and never by its name (golden rule 5), so a condition on a status name
 * cannot be written at all. `null` is "none": no topic, no assignee, no company. The SLA is how a clock stands, as its badge says it (ADR-0058 §4).
 */
export type AutomationCondition =
  | { readonly field: 'CHANNEL'; readonly operator: ConditionOperator; readonly value: AutomationChannel }
  | { readonly field: 'ORIGIN'; readonly operator: ConditionOperator; readonly value: AutomationOrigin }
  | { readonly field: 'TOPIC'; readonly operator: ConditionOperator; readonly value: string | null }
  | { readonly field: 'PRIORITY'; readonly operator: ConditionOperator; readonly value: AutomationPriority }
  | { readonly field: 'ASSIGNEE'; readonly operator: ConditionOperator; readonly value: string | null }
  | { readonly field: 'OWNER_TEAM'; readonly operator: ConditionOperator; readonly value: string }
  /** ADR-0149 §2: «Equipo de la derivación», the team the ticket reached in the event that ran the rule; only on «Derivación a un equipo». */
  | { readonly field: 'ESCALATION_TEAM'; readonly operator: ConditionOperator; readonly value: string }
  /** ADR-0151 §2: «Producto de la solicitud», the product the internal request that ran the rule was opened to; only on «Se abre una solicitud interna». */
  | { readonly field: 'INTERNAL_REQUEST_PRODUCT'; readonly operator: ConditionOperator; readonly value: string }
  /** ADR-0154 §4: «Estado del ticket de origen», the state the origin ticket ended in; only on «Termina el ticket de origen». */
  | { readonly field: 'ORIGIN_TICKET_STATE'; readonly operator: ConditionOperator; readonly value: OriginTicketState }
  | { readonly field: 'COMPANY'; readonly operator: ConditionOperator; readonly value: string | null }
  | { readonly field: 'SLA'; readonly operator: ConditionOperator; readonly clock: AutomationSlaClock; readonly value: SlaStanding }
  | { readonly field: 'STATUS_CATEGORY'; readonly operator: ConditionOperator; readonly value: StatusCategory }
  | { readonly field: 'STATUS'; readonly operator: ConditionOperator; readonly value: string }
  /** ADR-0091 §5: the ticket has (`IS`) or has not (`IS_NOT`) this tag of the product's catalog. */
  | { readonly field: 'TICKET_TAG'; readonly operator: ConditionOperator; readonly value: string }
  /** ADR-0091 §5: the ticket's company has (`IS`) or has not (`IS_NOT`) this tag in the rule's product, as it is now; a ticket without company has none. */
  | { readonly field: 'COMPANY_TAG'; readonly operator: ConditionOperator; readonly value: string }
  /** ADR-0116 §14: the ticket entered (`IS`) or not (`IS_NOT`) through this alias of a product group, by its id; one that points at the rule's product. */
  | { readonly field: 'ALIAS'; readonly operator: ConditionOperator; readonly value: string }
  /** ADR-0145 §1: the ticket misses a required field only the customer knows (`MISSING`), or none (`COMPLETE`). */
  | { readonly field: 'CUSTOMER_REQUIRED_FIELDS'; readonly operator: ConditionOperator; readonly value: AutomationCustomerRequiredFields }
  /**
   * ADR-0118 §13: a custom field of the rule's product, by id, never its key or label. The shape is checked here; whether the field exists, may decide (never a
   * CONTEXT field with trust PAGE) and takes the operator and value is the catalog's, checked when the rule is saved. A field archived later never matches.
   */
  | { readonly field: 'CUSTOM_FIELD'; readonly fieldId: string; readonly operator: AutomationCustomFieldOperator; readonly value: AutomationCustomFieldConditionValue };

/** ADR-0085 §2, as Zendesk: every condition of `all` holds, and at least one of `any` when it has some. Both empty: every ticket the trigger reaches. */
export interface AutomationConditions {
  readonly all: readonly AutomationCondition[];
  readonly any: readonly AutomationCondition[];
}

/** An internal note a rule leaves: written in the rule, or the text of a PRODUCT quick reply of its product (ADR-0080), which never reaches the customer. */
export type AutomationNote = { readonly source: 'TEXT'; readonly text: string } | { readonly source: 'QUICK_REPLY'; readonly quickReplyId: string };

/**
 * Who a rule's notice to agents goes to: the ticket's assignee, the members of the ticket's owner team (whichever it is when the rule runs) or of a named team of
 * the product (decision 2a of 2026-10-24), or some agents of it.
 */
export type AutomationNoticeRecipients =
  | { readonly kind: 'ASSIGNEE' }
  | { readonly kind: 'OWNER_TEAM' }
  | { readonly kind: 'TEAM'; readonly teamId: string }
  | { readonly kind: 'AGENTS'; readonly agentIds: readonly string[] };

/**
 * ADR-0085 §3: what a rule does, each through the same use case as the change by hand, with the rule's actor (§5). The status is set by CATEGORY (ADR-0084 §3)
 * or as one status by its id, never by its name (ADR-0144 §1, golden rule 5).
 * A topic is never removed (ADR-0042). The customer notice is a system notice whose template the admin writes with the allowed fields only (golden rule 1):
 * never `ReplyToCustomer`, never a quick reply.
 */
export type AutomationAction =
  | { readonly type: 'SET_ASSIGNEE'; readonly agentId: string | null }
  | { readonly type: 'SET_PRIORITY'; readonly priority: AutomationPriority }
  | { readonly type: 'SET_TOPIC'; readonly topicId: string }
  | { readonly type: 'SET_STATUS_CATEGORY'; readonly category: StatusCategory }
  | { readonly type: 'ADD_INTERNAL_NOTE'; readonly note: AutomationNote }
  | { readonly type: 'NOTIFY_AGENTS'; readonly recipients: AutomationNoticeRecipients; readonly text: string }
  | { readonly type: 'SEND_CUSTOMER_NOTICE'; readonly template: string }
  /** ADR-0091 §5: add or remove one tag of the product's catalog on the ticket, through `ChangeTicketTags`. Never a company's tags. */
  | { readonly type: 'ADD_TICKET_TAG'; readonly tagId: string }
  | { readonly type: 'REMOVE_TICKET_TAG'; readonly tagId: string }
  /** ADR-0144 §1: the ticket to one status of the product, of any category, along an edge of its workflow version that asks nothing of who moves. */
  | { readonly type: 'SET_STATUS'; readonly statusId: string };
export type AutomationActionType = AutomationAction['type'];

/** The actions a rule may hold once at most: two values for one field, or two notices to the customer, would contradict each other. */
const SINGLE_ACTIONS: ReadonlySet<AutomationActionType> = new Set(['SET_ASSIGNEE', 'SET_PRIORITY', 'SET_TOPIC', 'SET_STATUS_CATEGORY', 'SET_STATUS', 'SEND_CUSTOMER_NOTICE']);

/** The actions that change the status, by category or to one status (ADR-0144 §1). A rule has one of them at most: two would contradict each other. */
export type AutomationStatusAction = Extract<AutomationAction, { readonly type: 'SET_STATUS_CATEGORY' | 'SET_STATUS' }>;
export const isStatusAction = (action: AutomationAction): action is AutomationStatusAction => action.type === 'SET_STATUS_CATEGORY' || action.type === 'SET_STATUS';

/** The tag an action adds or removes (ADR-0091 §5): a rule names each tag once, since adding and removing it in one rule would contradict each other. */
const tagOf = (action: AutomationAction): string | undefined => (action.type === 'ADD_TICKET_TAG' || action.type === 'REMOVE_TICKET_TAG' ? action.tagId : undefined);

export const MAX_AUTOMATION_RULE_NAME = 100;
/** Not fixed by ADR-0085 (no limit of rules, §7): bounds so that one rule cannot grow a document without limit. */
export const MAX_AUTOMATION_CONDITIONS = 30;
export const MAX_AUTOMATION_ACTIONS = 10;
export const MAX_AUTOMATION_NOTE = 5000;
export const MAX_AUTOMATION_AGENT_NOTICE = 500;
export const MAX_AUTOMATION_NOTICE_AGENTS = 50;

/** What an admin writes: the same shape to create and to edit. Whether it runs (`enabled`) and where it is in the list are set apart. */
export interface AutomationRuleDefinition {
  readonly name: string;
  readonly trigger: AutomationTrigger;
  readonly conditions: AutomationConditions;
  readonly actions: readonly AutomationAction[];
  /** «No seguir con las demás» (§4): once this rule applied, the later rules of the list are not looked at. */
  readonly stopProcessing: boolean;
}

export interface CreateAutomationRuleInput extends AutomationRuleDefinition {
  readonly productId: string;
  readonly enabled: boolean;
}

export interface AutomationRuleSnapshot {
  id: string;
  version: number;
  productId: string;
  /** Configuration an admin wrote: never in an event, a log or the audit trail. */
  name: string;
  enabled: boolean;
  trigger: AutomationTrigger;
  conditions: AutomationConditions;
  /** The texts of its notes and notices are configuration too: never in an event, a log or the audit trail. */
  actions: AutomationAction[];
  stopProcessing: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export const AUTOMATION_RULE_CREATED = 'automations.rule-created';
export const AUTOMATION_RULE_UPDATED = 'automations.rule-updated';
export const AUTOMATION_RULE_ENABLED = 'automations.rule-enabled';
export const AUTOMATION_RULE_DISABLED = 'automations.rule-disabled';
export const AUTOMATION_RULE_DELETED = 'automations.rule-deleted';

type Parsed<T> = Result<T, InvalidAutomationRuleError>;

const invalid = (field: AutomationRuleField, reason: AutomationRuleFieldReason): Result<never, InvalidAutomationRuleError> => Err(new InvalidAutomationRuleError(field, reason));
const isOneOf = <T extends string>(values: Record<string, T>, value: unknown): value is T => typeof value === 'string' && (Object.values(values) as string[]).includes(value);
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

/** Trimmed and in one Unicode form (NFC), as it is stored; `undefined` for a value that is not text. */
const cleanText = (value: unknown): string | undefined => (typeof value === 'string' ? value.trim().normalize('NFC') : undefined);

/** A bounded text of an action: present, within its limit. */
function parseText(value: unknown, max: number): Parsed<string> {
  const text = cleanText(value);
  if (text === undefined) return invalid('actions', 'INVALID');
  if (text === '') return invalid('actions', 'REQUIRED');
  return characterCount(text) > max ? invalid('actions', 'TOO_LONG') : Ok(text);
}

function parseName(value: unknown): Parsed<string> {
  const name = cleanText(value);
  if (name === undefined || name === '') return invalid('name', 'REQUIRED');
  return characterCount(name) > MAX_AUTOMATION_RULE_NAME ? invalid('name', 'TOO_LONG') : Ok(name);
}

function parseTrigger(raw: AutomationTrigger): Parsed<AutomationTrigger> {
  const trigger: unknown = raw;
  if (!isRecord(trigger)) return invalid('trigger', 'INVALID');
  if (trigger.type === 'EVENT') return isOneOf(AutomationEvent, trigger.event) ? Ok({ type: 'EVENT', event: trigger.event }) : invalid('trigger', 'INVALID');
  if (trigger.type !== 'TIME' || !isRecord(trigger.after)) return invalid('trigger', 'INVALID');
  const { amount, unit } = trigger.after;
  if (!isOneOf(AutomationTimeUnit, unit)) return invalid('trigger', 'INVALID');
  if (typeof amount !== 'number' || !Number.isInteger(amount) || amount < 1 || amount * MINUTES_PER_UNIT[unit] > MAX_TIME_TRIGGER_MINUTES) return invalid('trigger', 'OUT_OF_RANGE');
  const after = { amount, unit };
  if (trigger.status === null) return Ok({ type: 'TIME', after, status: null });
  if (!isRecord(trigger.status)) return invalid('trigger', 'INVALID');
  const { category, statusId } = trigger.status;
  // §1: a time rule never looks at a closed ticket, so a filter on CLOSED would never match anything.
  if (typeof category !== 'string' || !isStatusCategory(category) || category === StatusCategory.CLOSED) return invalid('trigger', 'INVALID');
  if (statusId === null) return Ok({ type: 'TIME', after, status: { category, statusId: null } });
  const id = typeof statusId === 'string' ? canonicalUuid(statusId) : undefined;
  return id === undefined ? invalid('trigger', 'INVALID') : Ok({ type: 'TIME', after, status: { category, statusId: id } });
}

/** An id, or `null` where "none" is a value the condition asks about. */
const idOrNone = (value: unknown, nullable: boolean): string | null | undefined => (value === null ? (nullable ? null : undefined) : typeof value === 'string' ? canonicalUuid(value) : undefined);

/** ADR-0118 §13: the shape of a custom field condition: a field id, an operator and a value of the kind the operator compares with. */
function parseCustomFieldCondition(condition: Record<string, unknown>): AutomationCondition | undefined {
  const { operator, value } = condition;
  const fieldId = typeof condition.fieldId === 'string' ? canonicalUuid(condition.fieldId) : undefined;
  if (fieldId === undefined || !isOneOf(AutomationCustomFieldOperator, operator)) return undefined;
  const text = typeof value === 'string' && value !== '' && characterCount(value) <= MAX_CUSTOM_FIELD_CONDITION_TEXT;
  const number = typeof value === 'number' && Number.isFinite(value);
  switch (operator) {
    case 'CONTAINS':
      return text ? { field: 'CUSTOM_FIELD', fieldId, operator, value } : undefined;
    case 'GT':
    case 'LT':
      return number ? { field: 'CUSTOM_FIELD', fieldId, operator, value } : undefined;
    default:
      return text || number || typeof value === 'boolean' ? { field: 'CUSTOM_FIELD', fieldId, operator, value } : undefined;
  }
}

function parseCondition(raw: AutomationCondition): AutomationCondition | undefined {
  const condition: unknown = raw;
  if (isRecord(condition) && condition.field === 'CUSTOM_FIELD') return parseCustomFieldCondition(condition);
  if (!isRecord(condition) || !isOneOf(ConditionOperator, condition.operator)) return undefined;
  const { operator, value } = condition;
  switch (condition.field) {
    case 'CHANNEL':
      return isOneOf(AutomationChannel, value) ? { field: 'CHANNEL', operator, value } : undefined;
    case 'ORIGIN':
      return isOneOf(AutomationOrigin, value) ? { field: 'ORIGIN', operator, value } : undefined;
    case 'PRIORITY':
      return isOneOf(AutomationPriority, value) ? { field: 'PRIORITY', operator, value } : undefined;
    case 'STATUS_CATEGORY':
      return typeof value === 'string' && isStatusCategory(value) ? { field: 'STATUS_CATEGORY', operator, value } : undefined;
    case 'ORIGIN_TICKET_STATE':
      return isOneOf(OriginTicketState, value) ? { field: 'ORIGIN_TICKET_STATE', operator, value } : undefined;
    case 'CUSTOMER_REQUIRED_FIELDS':
      return isOneOf(AutomationCustomerRequiredFields, value) ? { field: 'CUSTOMER_REQUIRED_FIELDS', operator, value } : undefined;
    case 'SLA':
      return isOneOf(AutomationSlaClock, condition.clock) && isOneOf(SlaStanding, value) ? { field: 'SLA', operator, clock: condition.clock, value } : undefined;
    case 'TOPIC':
    case 'ASSIGNEE':
    case 'COMPANY': {
      const id = idOrNone(value, true);
      return id === undefined ? undefined : { field: condition.field, operator, value: id };
    }
    case 'OWNER_TEAM':
    case 'ESCALATION_TEAM':
    case 'INTERNAL_REQUEST_PRODUCT':
    case 'STATUS':
    case 'TICKET_TAG':
    case 'COMPANY_TAG':
    case 'ALIAS': {
      const id = idOrNone(value, false);
      return id === undefined || id === null ? undefined : { field: condition.field, operator, value: id };
    }
    default:
      return undefined;
  }
}

function parseConditionGroup(raw: unknown): Parsed<AutomationCondition[]> {
  if (!Array.isArray(raw)) return invalid('conditions', 'INVALID');
  if (raw.length > MAX_AUTOMATION_CONDITIONS) return invalid('conditions', 'TOO_MANY');
  const conditions: AutomationCondition[] = [];
  for (const item of raw as AutomationCondition[]) {
    const condition = parseCondition(item);
    if (condition === undefined) return invalid('conditions', 'INVALID');
    conditions.push(condition);
  }
  return Ok(conditions);
}

/** ADR-0149 §1: the trigger of a ticket that reached a team, the only one with an escalation whose team a condition can test. */
export const isEscalatedToTeam = (trigger: AutomationTrigger): boolean => trigger.type === 'EVENT' && trigger.event === AutomationEvent.ESCALATED_TO_TEAM;

/** ADR-0151 §1: the trigger of an internal request opened from a ticket, the only one with a product a condition can test. */
export const isInternalRequestOpened = (trigger: AutomationTrigger): boolean => trigger.type === 'EVENT' && trigger.event === AutomationEvent.INTERNAL_REQUEST_OPENED;

/** ADR-0154 §3: the trigger of the end of an internal request's origin ticket, the only one with a state a condition can test. */
export const isOriginTicketEnded = (trigger: AutomationTrigger): boolean => trigger.type === 'EVENT' && trigger.event === AutomationEvent.ORIGIN_TICKET_ENDED;

function parseConditions(raw: AutomationConditions, trigger: AutomationTrigger): Parsed<AutomationConditions> {
  if (!isRecord(raw)) return invalid('conditions', 'INVALID');
  const all = parseConditionGroup(raw.all);
  if (all.isErr()) return all;
  const any = parseConditionGroup(raw.any);
  if (any.isErr()) return any;
  // ADR-0149 §2: on any other trigger no escalation reached a team, so «Equipo de la derivación» could never hold.
  const onEscalationTeam = [...all.unwrap(), ...any.unwrap()].some((condition) => condition.field === 'ESCALATION_TEAM');
  if (onEscalationTeam && !isEscalatedToTeam(trigger)) return invalid('conditions', 'INVALID');
  // ADR-0151 §2: likewise, no other trigger opens a request to a product.
  const onRequestProduct = [...all.unwrap(), ...any.unwrap()].some((condition) => condition.field === 'INTERNAL_REQUEST_PRODUCT');
  if (onRequestProduct && !isInternalRequestOpened(trigger)) return invalid('conditions', 'INVALID');
  // ADR-0154 §4: likewise, no other trigger has an origin ticket that ended.
  const onOriginState = [...all.unwrap(), ...any.unwrap()].some((condition) => condition.field === 'ORIGIN_TICKET_STATE');
  if (onOriginState && !isOriginTicketEnded(trigger)) return invalid('conditions', 'INVALID');
  return Ok({ all: all.unwrap(), any: any.unwrap() });
}

function parseNote(raw: unknown): Parsed<AutomationNote> {
  if (!isRecord(raw)) return invalid('actions', 'INVALID');
  if (raw.source === 'TEXT') return parseText(raw.text, MAX_AUTOMATION_NOTE).map((text): AutomationNote => ({ source: 'TEXT', text }));
  const quickReplyId = raw.source === 'QUICK_REPLY' && typeof raw.quickReplyId === 'string' ? canonicalUuid(raw.quickReplyId) : undefined;
  return quickReplyId === undefined ? invalid('actions', 'INVALID') : Ok({ source: 'QUICK_REPLY', quickReplyId });
}

function parseRecipients(raw: unknown): Parsed<AutomationNoticeRecipients> {
  if (!isRecord(raw)) return invalid('actions', 'INVALID');
  if (raw.kind === 'ASSIGNEE') return Ok({ kind: 'ASSIGNEE' });
  if (raw.kind === 'OWNER_TEAM') return Ok({ kind: 'OWNER_TEAM' });
  if (raw.kind === 'TEAM') {
    const teamId = typeof raw.teamId === 'string' ? canonicalUuid(raw.teamId) : undefined;
    return teamId === undefined ? invalid('actions', 'INVALID') : Ok({ kind: 'TEAM', teamId });
  }
  if (raw.kind !== 'AGENTS' || !Array.isArray(raw.agentIds) || raw.agentIds.length === 0) return invalid('actions', 'INVALID');
  const agentIds: string[] = [];
  for (const value of raw.agentIds as unknown[]) {
    const agentId = typeof value === 'string' ? canonicalUuid(value) : undefined;
    if (agentId === undefined) return invalid('actions', 'INVALID');
    if (!agentIds.includes(agentId)) agentIds.push(agentId);
  }
  return agentIds.length > MAX_AUTOMATION_NOTICE_AGENTS ? invalid('actions', 'TOO_MANY') : Ok({ kind: 'AGENTS', agentIds });
}

/**
 * ADR-0050 §2, ADR-0053 §2: the subject is the sender's own only when the ticket was just created; a later rewrite of the help desk is internal. ADR-0095
 * sections 6 and 10: the previous ticket number only on a ticket a move or a split into another product opened.
 */
function noticeFieldsOf(trigger: AutomationTrigger): ReadonlySet<string> {
  if (trigger.type !== 'EVENT') return AUTOMATION_NOTICE_FIELDS;
  switch (trigger.event) {
    case AutomationEvent.TICKET_CREATED:
      return AUTOMATION_NOTICE_FIELDS_AT_CREATION;
    case AutomationEvent.TICKET_CREATED_BY_MOVE:
    case AutomationEvent.TICKET_CREATED_BY_SPLIT_TO_PRODUCT:
      return AUTOMATION_NOTICE_FIELDS_ON_PRODUCT_CHANGE;
    default:
      return AUTOMATION_NOTICE_FIELDS;
  }
}

function parseAction(raw: AutomationAction, trigger: AutomationTrigger): Parsed<AutomationAction> {
  const action: unknown = raw;
  if (!isRecord(action)) return invalid('actions', 'INVALID');
  switch (action.type) {
    case 'SET_ASSIGNEE': {
      const agentId = idOrNone(action.agentId, true);
      return agentId === undefined ? invalid('actions', 'INVALID') : Ok({ type: 'SET_ASSIGNEE', agentId });
    }
    case 'SET_PRIORITY':
      return isOneOf(AutomationPriority, action.priority) ? Ok({ type: 'SET_PRIORITY', priority: action.priority }) : invalid('actions', 'INVALID');
    case 'SET_TOPIC': {
      const topicId = idOrNone(action.topicId, false); // ADR-0042: a change of topic never removes it
      return topicId === undefined || topicId === null ? invalid('actions', 'INVALID') : Ok({ type: 'SET_TOPIC', topicId });
    }
    case 'SET_STATUS_CATEGORY':
      return typeof action.category === 'string' && isStatusCategory(action.category) ? Ok({ type: 'SET_STATUS_CATEGORY', category: action.category }) : invalid('actions', 'INVALID');
    case 'SET_STATUS': {
      const statusId = idOrNone(action.statusId, false);
      return statusId === undefined || statusId === null ? invalid('actions', 'INVALID') : Ok({ type: 'SET_STATUS', statusId });
    }
    case 'ADD_INTERNAL_NOTE':
      return parseNote(action.note).map((note): AutomationAction => ({ type: 'ADD_INTERNAL_NOTE', note }));
    case 'NOTIFY_AGENTS': {
      const recipients = parseRecipients(action.recipients);
      if (recipients.isErr()) return recipients;
      return parseText(action.text, MAX_AUTOMATION_AGENT_NOTICE).map((text): AutomationAction => ({ type: 'NOTIFY_AGENTS', recipients: recipients.unwrap(), text }));
    }
    case 'ADD_TICKET_TAG':
    case 'REMOVE_TICKET_TAG': {
      const tagId = idOrNone(action.tagId, false);
      return tagId === undefined || tagId === null ? invalid('actions', 'INVALID') : Ok({ type: action.type, tagId });
    }
    case 'SEND_CUSTOMER_NOTICE': {
      // ADR-0149 §3: a notice sent only when the ticket reaches some team would tell the customer which internal team it went to (golden rule 1).
      // ADR-0151 §3: nor one sent when an internal request is opened, which is an internal fact too. ADR-0154 §5: nor when its origin ticket ends.
      if (typeof action.template !== 'string' || isEscalatedToTeam(trigger) || isInternalRequestOpened(trigger) || isOriginTicketEnded(trigger)) return invalid('actions', 'INVALID');
      // ADR-0118 §13: and `{{ticket.fields.<key>}}`; which keys the customer may be shown is the catalog's, checked when the rule is saved.
      const template = parseAutomationNoticeTemplate(action.template, withCustomFieldPlaceholders(noticeFieldsOf(trigger)));
      return template.isErr() ? invalid('actions', template.unwrapErr()) : Ok({ type: 'SEND_CUSTOMER_NOTICE', template: template.unwrap() });
    }
    default:
      return invalid('actions', 'INVALID');
  }
}

function parseActions(raw: readonly AutomationAction[], trigger: AutomationTrigger): Parsed<AutomationAction[]> {
  const items: unknown = raw;
  if (!Array.isArray(items)) return invalid('actions', 'INVALID');
  if (items.length === 0) return invalid('actions', 'REQUIRED');
  if (items.length > MAX_AUTOMATION_ACTIONS) return invalid('actions', 'TOO_MANY');
  const actions: AutomationAction[] = [];
  for (const item of items as AutomationAction[]) {
    const action = parseAction(item, trigger);
    if (action.isErr()) return action;
    const { type } = action.unwrap();
    if (SINGLE_ACTIONS.has(type) && actions.some((kept) => kept.type === type)) return invalid('actions', 'DUPLICATE');
    if (isStatusAction(action.unwrap()) && actions.some(isStatusAction)) return invalid('actions', 'DUPLICATE');
    const tagId = tagOf(action.unwrap());
    if (tagId !== undefined && actions.some((kept) => tagOf(kept) === tagId)) return invalid('actions', 'DUPLICATE');
    actions.push(action.unwrap());
  }
  return Ok(actions);
}

/** The parts of a rule that decide from which statuses its status action works (ADR-0144 §3). */
export interface AutomationStatusScope {
  readonly trigger: AutomationTrigger;
  readonly conditions: AutomationConditions;
  readonly action: AutomationStatusAction;
}

/** ADR-0144 §4: those parts as a rule would keep them, refused as the ones of a rule: what the panel asks about before the rule is saved or turned on. */
export function parseStatusActionScope(raw: AutomationStatusScope): Parsed<AutomationStatusScope> {
  const trigger = parseTrigger(raw.trigger);
  if (trigger.isErr()) return trigger;
  const conditions = parseConditions(raw.conditions, trigger.unwrap());
  if (conditions.isErr()) return conditions;
  const action = parseAction(raw.action, trigger.unwrap());
  if (action.isErr()) return action;
  const parsed = action.unwrap();
  return isStatusAction(parsed) ? Ok({ trigger: trigger.unwrap(), conditions: conditions.unwrap(), action: parsed }) : invalid('actions', 'INVALID');
}

type ParsedDefinition = Pick<AutomationRuleSnapshot, 'name' | 'trigger' | 'conditions' | 'actions' | 'stopProcessing'>;

/** ADR-0085 §1-§4: the definition as it is stored, or the first rule it breaks, in the order the panel shows the parts. */
function parseDefinition(definition: AutomationRuleDefinition): Parsed<ParsedDefinition> {
  const name = parseName(definition.name);
  if (name.isErr()) return name;
  const trigger = parseTrigger(definition.trigger);
  if (trigger.isErr()) return trigger;
  const conditions = parseConditions(definition.conditions, trigger.unwrap());
  if (conditions.isErr()) return conditions;
  const actions = parseActions(definition.actions, trigger.unwrap());
  if (actions.isErr()) return actions;
  if (typeof definition.stopProcessing !== 'boolean') return invalid('stopProcessing', 'INVALID');
  return Ok({ name: name.unwrap(), trigger: trigger.unwrap(), conditions: conditions.unwrap(), actions: actions.unwrap(), stopProcessing: definition.stopProcessing });
}

/** Deep copies through JSON: the parts of a definition are plain data (strings, numbers, booleans, `null`, arrays and objects of them). */
const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const sameDefinition = (a: ParsedDefinition, b: ParsedDefinition): boolean =>
  JSON.stringify([a.name, a.trigger, a.conditions, a.actions, a.stopProcessing]) === JSON.stringify([b.name, b.trigger, b.conditions, b.actions, b.stopProcessing]);

/**
 * ADR-0085: a rule of ONE product, with its trigger, conditions and actions. Its own aggregate, versioned for optimistic concurrency; where it sits in the
 * product's list is the `AutomationRuleOrder`'s (one source of truth for the order, reordered as a whole). Events carry the rule and product ids only: never
 * its name, a note, a notice or a template (golden rule 7). Nothing runs it yet: the engine reads enabled rules in the list's order.
 */
export class AutomationRule extends AggregateRoot<string> {
  private deleted = false;

  private constructor(private state: AutomationRuleSnapshot) {
    super(state.id, state.version);
  }

  static create(input: CreateAutomationRuleInput, ctx: DomainContext): Result<AutomationRule, InvalidAutomationRuleError> {
    const productId = canonicalUuid(input.productId);
    if (productId === undefined) return invalid('productId', 'INVALID');
    if (typeof input.enabled !== 'boolean') return invalid('enabled', 'INVALID');
    const definition = parseDefinition(input);
    if (definition.isErr()) return definition;
    const rule = new AutomationRule({ id: ctx.nextId(), version: 0, productId, enabled: input.enabled, ...definition.unwrap(), createdAt: ctx.now, updatedAt: ctx.now });
    rule.emit(AUTOMATION_RULE_CREATED, ctx);
    return Ok(rule);
  }

  static fromSnapshot(snapshot: AutomationRuleSnapshot): AutomationRule {
    return new AutomationRule(copySnapshot(snapshot));
  }

  get productId(): string {
    return this.state.productId;
  }

  get enabled(): boolean {
    return this.state.enabled;
  }

  /** Configuration an admin wrote: what a note of the rule shows as its author (ADR-0085 §5), never in an event or a log. */
  get name(): string {
    return this.state.name;
  }

  get stopProcessing(): boolean {
    return this.state.stopProcessing;
  }

  get trigger(): AutomationTrigger {
    return copy(this.state.trigger);
  }

  get conditions(): AutomationConditions {
    return copy(this.state.conditions);
  }

  get actions(): AutomationAction[] {
    return copy(this.state.actions);
  }

  /** Set by `delete`: the repository removes the record (and writes its event) instead of saving it. */
  get isDeleted(): boolean {
    return this.deleted;
  }

  /** Replaces the whole definition. Changes nothing, and records nothing, when it is the same. */
  update(definition: AutomationRuleDefinition, ctx: DomainContext): Result<void, InvalidAutomationRuleError> {
    const parsed = parseDefinition(definition);
    if (parsed.isErr()) return parsed;
    const next = parsed.unwrap();
    if (sameDefinition(next, this.state)) return Ok(undefined);
    this.state = { ...this.state, ...next, updatedAt: ctx.now };
    this.emit(AUTOMATION_RULE_UPDATED, ctx);
    return Ok(undefined);
  }

  /** §7: the admin turns it on. Idempotent. */
  enable(ctx: DomainContext): void {
    if (this.state.enabled) return;
    this.state = { ...this.state, enabled: true, updatedAt: ctx.now };
    this.emit(AUTOMATION_RULE_ENABLED, ctx);
  }

  /** §7: the admin turns it off; it keeps its definition and its place in the list. Idempotent. */
  disable(ctx: DomainContext): void {
    if (!this.state.enabled) return;
    this.state = { ...this.state, enabled: false, updatedAt: ctx.now };
    this.emit(AUTOMATION_RULE_DISABLED, ctx);
  }

  /** ADR-0115 §2: whether the rule names the topic (its canonical id) in a `TOPIC` condition, of `all` or `any`, and in a `SET_TOPIC` action. */
  topicReference(topicId: string): { readonly byCondition: boolean; readonly byAction: boolean } {
    const { all, any } = this.state.conditions;
    return {
      byCondition: [...all, ...any].some((condition) => isTopicCondition(condition, topicId)),
      byAction: this.state.actions.some((action) => action.type === 'SET_TOPIC' && action.topicId === topicId),
    };
  }

  /**
   * ADR-0115 §2: a deleted topic leaves the rule: every `TOPIC` condition on it and its `SET_TOPIC` action are removed, and the rule is paused (`disable`), because it
   * no longer does what its author wrote (without conditions it would reach every ticket); an admin turns it on again by hand. The rest is kept as it is, even when
   * nothing valid is left (no action): the stored rule is not parsed again, so it stays storable and paused, and an edit must complete it. Nothing for a rule that does
   * not name the topic.
   */
  forgetTopic(topicId: string, ctx: DomainContext): void {
    const { byCondition, byAction } = this.topicReference(topicId);
    if (!byCondition && !byAction) return;
    const keep = (conditions: readonly AutomationCondition[]): AutomationCondition[] => conditions.filter((condition) => !isTopicCondition(condition, topicId));
    this.state = {
      ...this.state,
      conditions: { all: keep(this.state.conditions.all), any: keep(this.state.conditions.any) },
      actions: this.state.actions.filter((action) => !(action.type === 'SET_TOPIC' && action.topicId === topicId)),
      updatedAt: ctx.now,
    };
    this.emit(AUTOMATION_RULE_UPDATED, ctx);
    this.disable(ctx);
  }

  /** ADR-0116 §14: whether the rule names any of the aliases (canonical ids) in an `ALIAS` condition, of `all` or `any`. */
  namesAlias(aliasIds: readonly string[]): boolean {
    const { all, any } = this.state.conditions;
    return [...all, ...any].some((condition) => isAliasCondition(condition, aliasIds));
  }

  /**
   * ADR-0116 §14 with ADR-0115 §2: a removed alias (by hand, with its product leaving the group, or with its group, topic or product) leaves the rule as a deleted
   * topic does: every `ALIAS` condition on it is removed and the rule is paused, kept storable as it is. Nothing for a rule that names none of them.
   */
  forgetAliases(aliasIds: readonly string[], ctx: DomainContext): void {
    if (!this.namesAlias(aliasIds)) return;
    const keep = (conditions: readonly AutomationCondition[]): AutomationCondition[] => conditions.filter((condition) => !isAliasCondition(condition, aliasIds));
    this.state = { ...this.state, conditions: { all: keep(this.state.conditions.all), any: keep(this.state.conditions.any) }, updatedAt: ctx.now };
    this.emit(AUTOMATION_RULE_UPDATED, ctx);
    this.disable(ctx);
  }

  /**
   * ADR-0120 §5 «Unificar»: every `CUSTOM_FIELD` condition on the field `from`, of `all` and `any`, names the field `to` instead, with its operator and value; the
   * rule keeps running as it was (the organization field holds the same values). Answers whether it changed, recording the update; nothing for a rule without one.
   */
  repointCustomField(from: string, to: string, ctx: DomainContext): boolean {
    if (!this.customFieldIds().includes(from)) return false;
    const repoint = (conditions: readonly AutomationCondition[]): AutomationCondition[] =>
      conditions.map((condition) => (condition.field === 'CUSTOM_FIELD' && condition.fieldId === from ? { ...condition, fieldId: to } : condition));
    this.state = { ...this.state, conditions: { all: repoint(this.state.conditions.all), any: repoint(this.state.conditions.any) }, updatedAt: ctx.now };
    this.emit(AUTOMATION_RULE_UPDATED, ctx);
    return true;
  }

  /** ADR-0118 §13: the custom fields the rule's conditions name, of `all` and `any`, once each in the order they first appear. */
  customFieldIds(): string[] {
    const { all, any } = this.state.conditions;
    return [...new Set([...all, ...any].flatMap((condition) => (condition.field === 'CUSTOM_FIELD' ? [condition.fieldId] : [])))];
  }

  /**
   * ADR-0118 §13: the custom field keys the rule's templates name as `{{ticket.fields.<key>}}`, once each: in its customer notice (only fields the customer sees)
   * and in the text of its notes (any field but a PAGE context one).
   */
  customFieldPlaceholders(): { readonly notices: string[]; readonly notes: string[] } {
    const keysOf = (texts: string[]): string[] => [...new Set(texts.flatMap(customFieldPlaceholderKeysOf))];
    const { actions } = this.state;
    return {
      notices: keysOf(actions.flatMap((action) => (action.type === 'SEND_CUSTOMER_NOTICE' ? [action.template] : []))),
      notes: keysOf(actions.flatMap((action) => (action.type === 'ADD_INTERNAL_NOTE' && action.note.source === 'TEXT' ? [action.note.text] : []))),
    };
  }

  /** §7: the definitive delete, on or off. Idempotent once deleted. */
  delete(ctx: DomainContext): void {
    if (this.deleted) return;
    this.deleted = true;
    this.emit(AUTOMATION_RULE_DELETED, ctx);
  }

  toSnapshot(): AutomationRuleSnapshot {
    return copySnapshot({ ...this.state, version: this.version });
  }

  private emit(type: string, ctx: DomainContext): void {
    const { productId } = this.state;
    this.record(eventOf(type, { type: 'AutomationRule', id: this.id, productId }, { ruleId: this.id, productId }, ctx));
  }
}

const isTopicCondition = (condition: AutomationCondition, topicId: string): boolean => condition.field === 'TOPIC' && condition.value === topicId;
const isAliasCondition = (condition: AutomationCondition, aliasIds: readonly string[]): boolean => condition.field === 'ALIAS' && aliasIds.includes(condition.value);

function copySnapshot(snapshot: AutomationRuleSnapshot): AutomationRuleSnapshot {
  return {
    ...snapshot,
    trigger: copy(snapshot.trigger),
    conditions: copy(snapshot.conditions),
    actions: copy(snapshot.actions),
    createdAt: new Date(snapshot.createdAt),
    updatedAt: new Date(snapshot.updatedAt),
  };
}
