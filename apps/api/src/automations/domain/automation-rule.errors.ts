import { DomainError } from '../../shared/kernel/domain-error.js';

/** The input of an automation rule the API names when it refuses it (ADR-0085 §1-§3). */
export type AutomationRuleField = 'productId' | 'name' | 'trigger' | 'conditions' | 'actions' | 'stopProcessing' | 'enabled';

/**
 * Why: missing, too long, not of an allowed form, out of its range, too many, a field set twice, a `{{ … }}` outside the allowed set of a customer notice
 * (golden rule 1), or a broken one.
 */
export type AutomationRuleFieldReason = 'REQUIRED' | 'TOO_LONG' | 'INVALID' | 'OUT_OF_RANGE' | 'TOO_MANY' | 'DUPLICATE' | 'UNKNOWN_FIELD' | 'MALFORMED';

/** ADR-0085: a rule breaks a rule of its own shape. Names the part and a fixed reason, never what was typed (golden rule 7). */
export class InvalidAutomationRuleError extends DomainError {
  readonly code = 'INVALID_AUTOMATION_RULE';
  constructor(
    readonly field: AutomationRuleField,
    readonly reason: AutomationRuleFieldReason,
  ) {
    super(`Invalid automation rule: ${field} (${reason})`, { problemField: { field, reason } });
  }
}

/** ADR-0085 §7: a new order of the rules must hold every rule of the product exactly once, and nothing else. */
export class AutomationRuleOrderMismatchError extends DomainError {
  readonly code = 'AUTOMATION_RULE_ORDER_MISMATCH';
  constructor() {
    super('The order must list every automation rule of the product exactly once', { problemField: { field: 'ruleIds' } });
  }
}

/** ADR-0085 §7: no such rule in that product (or one of another product: a 404 either way, nobody learns it exists). */
export class AutomationRuleNotFoundError extends DomainError {
  readonly code = 'AUTOMATION_RULE_NOT_FOUND';
  constructor() {
    super('No such automation rule');
  }
}

/**
 * ADR-0148 §4: no ticket with that number a rule of the product could be tried on: an unknown one, one of another product, one the admin does not read, or a
 * discarded one. The same 404 for all of them, so nobody learns which.
 */
export class AutomationTrialTicketNotFoundError extends DomainError {
  readonly code = 'AUTOMATION_TRIAL_TICKET_NOT_FOUND';
  constructor() {
    super('No such ticket to try the automation rule on', { problemField: { field: 'ticketNumber' } });
  }
}

/** Where a rule names a reference the product does not have: its trigger, a condition or an action. */
export type AutomationRuleReferencePart = 'trigger' | 'conditions' | 'actions';

/** A topic the rule names is not a topic of its product, or an archived one it would set (ADR-0042: an archived topic takes no ticket). */
export class AutomationRuleTopicUnavailableError extends DomainError {
  readonly code = 'AUTOMATION_RULE_TOPIC_UNAVAILABLE';
  constructor(readonly part: AutomationRuleReferencePart) {
    super('The automation rule names a topic its product cannot use there', { problemField: { field: part } });
  }
}

/** A status the rule names is not a status of its product, or not of the category its time trigger names (golden rule 5). */
export class AutomationRuleStatusUnavailableError extends DomainError {
  readonly code = 'AUTOMATION_RULE_STATUS_UNAVAILABLE';
  constructor(readonly part: AutomationRuleReferencePart) {
    super('The automation rule names a status its product cannot use there', { problemField: { field: part } });
  }
}

/** An agent the rule names (an assignee or someone to notify) is not an active agent with a role in its product (ADR-0063 §3). */
export class AutomationRuleAgentUnavailableError extends DomainError {
  readonly code = 'AUTOMATION_RULE_AGENT_UNAVAILABLE';
  constructor(readonly part: AutomationRuleReferencePart) {
    super('The automation rule names an agent who is not an active agent of its product', { problemField: { field: part } });
  }
}

/** A team the rule names is not a team of its product. */
export class AutomationRuleTeamUnavailableError extends DomainError {
  readonly code = 'AUTOMATION_RULE_TEAM_UNAVAILABLE';
  constructor(readonly part: AutomationRuleReferencePart) {
    super('The automation rule names a team of another product', { problemField: { field: part } });
  }
}

/** ADR-0085 §3: a note of a rule takes only an active PRODUCT quick reply of its product (ADR-0080), never a team's or a personal one. */
export class AutomationRuleQuickReplyUnavailableError extends DomainError {
  readonly code = 'AUTOMATION_RULE_QUICK_REPLY_UNAVAILABLE';
  constructor(readonly part: AutomationRuleReferencePart) {
    super('The automation rule names a quick reply that is not an active product reply of its product', { problemField: { field: part } });
  }
}

/**
 * ADR-0091 §5: a tag the rule names is not a tag of its product's catalog, or an archived one an action would add or remove (a condition may still name it: a
 * ticket or a company may keep it).
 */
export class AutomationRuleTagUnavailableError extends DomainError {
  readonly code = 'AUTOMATION_RULE_TAG_UNAVAILABLE';
  constructor(readonly part: AutomationRuleReferencePart) {
    super('The automation rule names a tag its product cannot use there', { problemField: { field: part } });
  }
}

/** ADR-0116 §14: an alias the rule names is not an alias of the organization's product groups that points at its product. */
export class AutomationRuleAliasUnavailableError extends DomainError {
  readonly code = 'AUTOMATION_RULE_ALIAS_UNAVAILABLE';
  constructor(readonly part: AutomationRuleReferencePart) {
    super('The automation rule names an alias that does not point at its product', { problemField: { field: part } });
  }
}

/**
 * ADR-0118 §13: a custom field a condition names is not a field of its product's catalog, or one no condition may test: a CONTEXT field the page reports (unsigned,
 * it never decides, §8), or a type no operator compares (TEXT, DATE). Archived fields are taken: a ticket may still keep their value.
 */
export class AutomationRuleCustomFieldUnavailableError extends DomainError {
  readonly code = 'AUTOMATION_RULE_CUSTOM_FIELD_UNAVAILABLE';
  constructor(readonly part: AutomationRuleReferencePart) {
    super('The automation rule names a custom field its product cannot use there', { problemField: { field: part } });
  }
}
