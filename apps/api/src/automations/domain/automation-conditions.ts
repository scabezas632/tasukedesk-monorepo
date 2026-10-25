import type { SlaStanding } from '../../shared/kernel/sla-clock.js';
import type { StatusCategory } from '../../shared/kernel/status-category.js';
import type { AutomationChannel, AutomationCondition, AutomationConditions, AutomationPriority, AutomationSlaClock } from './automation-rule.js';

/**
 * What a rule's conditions look at in a ticket of its product (ADR-0085 §2), as ticketing answers it when the rule runs: ids and closed sets only. The status
 * by its id and its category, never its name (golden rule 5). `sla` is how each customer clock stands now (ADR-0058 §4), `null` for a clock the ticket does
 * not have (no SLA, or the product's SLA is off).
 */
export interface AutomationTicketFacts {
  readonly ticketId: string;
  readonly productId: string;
  readonly channel: AutomationChannel;
  readonly topicId: string | null;
  readonly priority: AutomationPriority;
  readonly assigneeId: string | null;
  readonly ownerTeamId: string;
  readonly companyId: string | null;
  readonly statusId: string;
  readonly statusCategory: StatusCategory;
  readonly sla: Readonly<Record<AutomationSlaClock, SlaStanding | null>>;
}

function valueOf(condition: AutomationCondition, facts: AutomationTicketFacts): unknown {
  switch (condition.field) {
    case 'CHANNEL':
      return facts.channel;
    case 'TOPIC':
      return facts.topicId;
    case 'PRIORITY':
      return facts.priority;
    case 'ASSIGNEE':
      return facts.assigneeId;
    case 'OWNER_TEAM':
      return facts.ownerTeamId;
    case 'COMPANY':
      return facts.companyId;
    case 'SLA':
      return facts.sla[condition.clock];
    case 'STATUS_CATEGORY':
      return facts.statusCategory;
    case 'STATUS':
      return facts.statusId;
  }
}

/** One condition: `IS` the value (`null` is "none"), or `IS_NOT`. A clock the ticket does not have IS no standing at all. */
export function holds(condition: AutomationCondition, facts: AutomationTicketFacts): boolean {
  const same = valueOf(condition, facts) === condition.value;
  return condition.operator === 'IS' ? same : !same;
}

/** ADR-0085 §2, as Zendesk: every condition of `all`, and at least one of `any` when it has some. */
export function matchesConditions(conditions: AutomationConditions, facts: AutomationTicketFacts): boolean {
  if (!conditions.all.every((condition) => holds(condition, facts))) return false;
  return conditions.any.length === 0 || conditions.any.some((condition) => holds(condition, facts));
}
