import type { SlaStanding } from '../../shared/kernel/sla-clock.js';
import { StatusCategory } from '../../shared/kernel/status-category.js';
import { thresholdMinutesOf } from './automation-rule.js';
import { customFieldConditionFits } from './automation-rule.js';
import type { AutomationChannel, AutomationCondition, AutomationCustomFieldConditionType, AutomationOrigin, AutomationConditions, AutomationCustomerRequiredFields, AutomationPriority, AutomationSlaClock, AutomationTimeTrigger, OriginTicketState } from './automation-rule.js';

/**
 * ADR-0118 §13: one custom field of the ticket's product a condition may test, and the ticket's value for it (`null`: none). Only an active field that may decide
 * (a SELECT, CHECKBOX, NUMBER or MULTI_SELECT; never a CONTEXT field with trust PAGE) is in the facts, so a condition on any other never holds. Values only
 * ever compared, never logged (golden rule 7).
 */
export interface AutomationCustomFieldFact {
  readonly fieldId: string;
  readonly type: AutomationCustomFieldConditionType;
  readonly value: string | number | boolean | readonly string[] | null;
}

/**
 * What a rule's conditions look at in a ticket of its product (ADR-0085 §2), as ticketing answers it when the rule runs: ids and closed sets only. The status
 * by its id and its category, never its name (golden rule 5). `sla` is how each customer clock stands now (ADR-0058 §4), `null` for a clock of a ticket that
 * has no SLA at all (the product's SLA is off, or the ticket never got clocks). A clock the ticket does not measure (ADR-0135 §3: the first response of a
 * product that does not measure it, or suspended on the ticket) is ABSENT from `sla`, so a condition on it never holds, not even `IS_NOT`.
 */
export interface AutomationTicketFacts {
  readonly ticketId: string;
  readonly productId: string;
  readonly channel: AutomationChannel;
  readonly origin: AutomationOrigin;
  readonly topicId: string | null;
  readonly priority: AutomationPriority;
  readonly assigneeId: string | null;
  readonly ownerTeamId: string;
  readonly companyId: string | null;
  readonly statusId: string;
  readonly statusCategory: StatusCategory;
  readonly sla: Readonly<Partial<Record<AutomationSlaClock, SlaStanding | null>>>;
  /** When the ticket entered its current status (ADR-0085 §1, clarification of 2026-10-24): a reopening or any other change of status starts it again. */
  readonly statusEnteredAt: Date;
  /** ADR-0091 §2: the tags of the ticket, by id. */
  readonly tagIds: readonly string[];
  /**
   * ADR-0091 §5: the tags the ticket's company has in the ticket's product NOW, as the products context keeps them, never the inbox's read field (§4), so a
   * rule never depends on its lag. Empty for a ticket without company.
   */
  readonly companyTagIds: readonly string[];
  /** ADR-0116 §8, §14: the alias of a product group the ticket entered through, as the ticket stored it; `null` for a ticket that entered without one. */
  readonly aliasId: string | null;
  /** ADR-0118 §13: every custom field of the product a condition may test, with the ticket's value. */
  readonly customFields: readonly AutomationCustomFieldFact[];
  /** ADR-0145 §1: whether the ticket misses a required field the customer is asked for, with its topic and its values as they are now. */
  readonly customerRequiredFields: AutomationCustomerRequiredFields;
  /**
   * ADR-0149 §2: the team the ticket reached in the event that runs the rule («Derivación a un equipo»), or the one a trial names. Not the ticket's: absent on
   * any other event, so «Equipo de la derivación» never holds there, not even IS_NOT.
   */
  readonly escalationTeamId?: string;
  /**
   * ADR-0151 §2: the product the internal request that runs the rule was opened to, or the one a trial names. Not the ticket's: absent on any other event, so
   * «Producto de la solicitud» never holds there, not even IS_NOT.
   */
  readonly internalRequestProductId?: string;
  /**
   * ADR-0154 §4: the state the origin ticket ended in, in the event that runs the rule, or the one a trial names. Not the ticket's: absent on any other event, so
   * «Estado del ticket de origen» never holds there, not even IS_NOT.
   */
  readonly originTicketState?: OriginTicketState;
}

const tagsOf = (field: 'TICKET_TAG' | 'COMPANY_TAG', facts: AutomationTicketFacts): readonly string[] => (field === 'TICKET_TAG' ? facts.tagIds : facts.companyTagIds);

/** A checkbox without value is unchecked. */
const customFieldValueOf = (fact: AutomationCustomFieldFact): AutomationCustomFieldFact['value'] => (fact.type === 'CHECKBOX' ? (fact.value ?? false) : fact.value);

type CustomFieldCondition = Extract<AutomationCondition, { readonly field: 'CUSTOM_FIELD' }>;

/**
 * ADR-0118 §13: a field the facts do not carry (archived, unknown, PAGE) never holds, not even `IS_NOT`; nor an operator or a value its type does not take. A
 * checkbox without value is unchecked; any other field without value IS nothing and IS_NOT anything. A NUMBER compares as a number, a MULTI_SELECT CONTAINS an
 * option among its chosen ones.
 */
function customFieldHolds(condition: CustomFieldCondition, facts: AutomationTicketFacts): boolean {
  const fact = facts.customFields.find((field) => field.fieldId === condition.fieldId);
  if (fact === undefined || !customFieldConditionFits(fact.type, condition.operator, condition.value)) return false;
  const value = customFieldValueOf(fact);
  switch (condition.operator) {
    case 'IS':
      return value === condition.value;
    case 'IS_NOT':
      return value !== condition.value;
    case 'CONTAINS':
      return Array.isArray(value) && value.includes(condition.value);
    case 'GT':
      return typeof value === 'number' && value > (condition.value as number);
    case 'LT':
      return typeof value === 'number' && value < (condition.value as number);
  }
}

function valueOf(condition: Exclude<AutomationCondition, { readonly field: 'TICKET_TAG' | 'COMPANY_TAG' | 'CUSTOM_FIELD' }>, facts: AutomationTicketFacts): string | null | undefined {
  switch (condition.field) {
    case 'CHANNEL':
      return facts.channel;
    case 'ORIGIN':
      return facts.origin;
    case 'TOPIC':
      return facts.topicId;
    case 'PRIORITY':
      return facts.priority;
    case 'ASSIGNEE':
      return facts.assigneeId;
    case 'OWNER_TEAM':
      return facts.ownerTeamId;
    case 'ESCALATION_TEAM':
      return facts.escalationTeamId;
    case 'INTERNAL_REQUEST_PRODUCT':
      return facts.internalRequestProductId;
    case 'ORIGIN_TICKET_STATE':
      return facts.originTicketState;
    case 'COMPANY':
      return facts.companyId;
    case 'SLA':
      return facts.sla[condition.clock];
    case 'STATUS_CATEGORY':
      return facts.statusCategory;
    case 'STATUS':
      return facts.statusId;
    case 'ALIAS':
      return facts.aliasId;
    case 'CUSTOMER_REQUIRED_FIELDS':
      return facts.customerRequiredFields;
  }
}

/** The ticket's value a condition looks at, by id or code: every tag for a condition on tags, `null` for none. */
export type AutomationConditionActual = string | number | boolean | readonly string[] | null;

/**
 * What the ticket has where a condition looks (ADR-0148 §4), or `undefined` when it does not have it at all, so the condition never holds: a clock it does not
 * measure (ADR-0135 §3), or a custom field the facts do not carry (ADR-0118 §13).
 */
export function actualOf(condition: AutomationCondition, facts: AutomationTicketFacts): AutomationConditionActual | undefined {
  if (condition.field === 'CUSTOM_FIELD') {
    const fact = facts.customFields.find((field) => field.fieldId === condition.fieldId);
    return fact === undefined ? undefined : customFieldValueOf(fact);
  }
  if (condition.field === 'TICKET_TAG' || condition.field === 'COMPANY_TAG') return tagsOf(condition.field, facts);
  return valueOf(condition, facts);
}

/** One condition: `IS` the value (`null` is "none"), or `IS_NOT`. A clock of a ticket with no SLA IS no standing at all; one the ticket does not measure never holds (ADR-0135 §3). A tag condition `IS` "has the tag". */
export function holds(condition: AutomationCondition, facts: AutomationTicketFacts): boolean {
  if (condition.field === 'CUSTOM_FIELD') return customFieldHolds(condition, facts);
  if (condition.field === 'SLA' && !(condition.clock in facts.sla)) return false; // ADR-0135 §3: a clock the ticket does not measure never holds, not even IS_NOT
  if (condition.field === 'ESCALATION_TEAM' && facts.escalationTeamId === undefined) return false; // ADR-0149 §2: no escalation reached a team
  if (condition.field === 'INTERNAL_REQUEST_PRODUCT' && facts.internalRequestProductId === undefined) return false; // ADR-0151 §2: no request was opened
  if (condition.field === 'ORIGIN_TICKET_STATE' && facts.originTicketState === undefined) return false; // ADR-0154 §4: no origin ticket ended
  const same = condition.field === 'TICKET_TAG' || condition.field === 'COMPANY_TAG' ? tagsOf(condition.field, facts).includes(condition.value) : valueOf(condition, facts) === condition.value;
  return condition.operator === 'IS' ? same : !same;
}

/** ADR-0085 §2, as Zendesk: every condition of `all`, and at least one of `any` when it has some. */
export function matchesConditions(conditions: AutomationConditions, facts: AutomationTicketFacts): boolean {
  if (!conditions.all.every((condition) => holds(condition, facts))) return false;
  return conditions.any.length === 0 || conditions.any.some((condition) => holds(condition, facts));
}

const MINUTE_MS = 60_000;

/** ADR-0085 §1: a ticket that entered its current status before this instant has been in it for MORE than the rule's threshold at `now`. */
export const timeRuleCutoffOf = (trigger: AutomationTimeTrigger, now: Date): Date => new Date(now.getTime() - thresholdMinutesOf(trigger.after) * MINUTE_MS);

/**
 * ADR-0085 §1: what of a rule by time does not change while the ticket does not: it is not closed (discarded and triage tickets have no facts at all), and it
 * is in the status the rule names (a category and, optionally, one status of it by id), or in any status when it names none.
 */
export function inTimeRuleScope(trigger: AutomationTimeTrigger, facts: Pick<AutomationTicketFacts, 'statusId' | 'statusCategory'>): boolean {
  if (facts.statusCategory === StatusCategory.CLOSED) return false;
  const { status } = trigger;
  if (status === null) return true;
  return facts.statusCategory === status.category && (status.statusId === null || facts.statusId === status.statusId);
}

/** ADR-0085 §1: the trigger of a rule by time holds on the ticket at `now`: in its scope, and in its current status for more than the threshold. */
export const timeTriggerHolds = (trigger: AutomationTimeTrigger, facts: AutomationTicketFacts, now: Date): boolean =>
  inTimeRuleScope(trigger, facts) && facts.statusEnteredAt < timeRuleCutoffOf(trigger, now);
