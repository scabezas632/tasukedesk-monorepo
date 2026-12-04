import { DomainError } from '../../shared/kernel/domain-error.js';

/** Personal notices are an agent's (SP-17): a customer, a service and anybody but the system writing them are refused. */
export class NotificationsNotAllowedError extends DomainError {
  readonly code = 'NOTIFICATIONS_NOT_ALLOWED';
  constructor() {
    super('Personal notifications are for agents only');
  }
}

/** A notice the caller may not see is one that does not exist: another agent's, one of a ticket they lost access to, an unknown id. */
export class NotificationNotFoundError extends DomainError {
  readonly code = 'NOTIFICATION_NOT_FOUND';
  constructor() {
    super('The notification does not exist');
  }
}

/** ADR-0140 §1: only an agent with a role in some product follows a contact or a company, and only for themself. */
export class SubscriptionNotAllowedError extends DomainError {
  readonly code = 'SUBSCRIPTION_NOT_ALLOWED';
  constructor() {
    super('Only an agent with a role in some product follows contacts and companies');
  }
}

/** ADR-0140 §1: what the agent cannot read does not exist for them: a contact or a company that is unknown, and one outside their products, answer the same. */
export class SubscriptionTargetNotFoundError extends DomainError {
  readonly code = 'SUBSCRIPTION_TARGET_NOT_FOUND';
  constructor() {
    super('The contact or company does not exist');
  }
}

/** ADR-0140 §1: an agent holds up to 200 subscriptions. */
export class SubscriptionLimitReachedError extends DomainError {
  readonly code = 'SUBSCRIPTION_LIMIT_REACHED';
  constructor(readonly limit: number) {
    super(`An agent follows at most ${String(limit)} contacts and companies`);
  }
}
