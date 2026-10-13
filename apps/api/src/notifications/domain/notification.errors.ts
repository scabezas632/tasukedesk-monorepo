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
