import { DomainError } from '../../shared/kernel/domain-error.js';

// Messages name fields only: never a name, a label, a service or a word that arrived in a signal (golden rule 7).

/** A field of a connection that cannot be: names the field, never the value. */
export class InvalidMonitoringConnectionDataError extends DomainError {
  readonly code = 'INVALID_MONITORING_CONNECTION_DATA';
  constructor(readonly field: 'name' | 'serviceLabel') {
    super(`Invalid monitoring connection data: ${field}`, { problemField: { field } });
  }
}

export class MonitoringConnectionNotFoundError extends DomainError {
  readonly code = 'MONITORING_CONNECTION_NOT_FOUND';
  constructor() {
    super('The monitoring connection does not exist');
  }
}

/** Revoking cannot be undone: another connection takes its place. */
export class MonitoringConnectionRevokedError extends DomainError {
  readonly code = 'MONITORING_CONNECTION_REVOKED';
  constructor() {
    super('The monitoring connection is revoked');
  }
}

export class MonitoringConnectionLimitReachedError extends DomainError {
  readonly code = 'MONITORING_CONNECTION_LIMIT_REACHED';
  constructor(limit: number) {
    super(`An organization has at most ${limit} monitoring connections in use`);
  }
}

/** What of a service of the table cannot be, or of several added at once: names the field, never the value. */
export class InvalidMonitoredServiceDataError extends DomainError {
  readonly code = 'INVALID_MONITORED_SERVICE_DATA';
  constructor(readonly field: 'names' | 'componentIds') {
    super(`Invalid monitored service data: ${field}`, { problemField: { field } });
  }
}

export class MonitoredServiceNotFoundError extends DomainError {
  readonly code = 'MONITORED_SERVICE_NOT_FOUND';
  constructor() {
    super('The monitored service does not exist');
  }
}

export class MonitoredServiceLimitReachedError extends DomainError {
  readonly code = 'MONITORED_SERVICE_LIMIT_REACHED';
  constructor(limit: number) {
    super(`An organization has at most ${limit} monitored services`);
  }
}

/** ADR-0173 §6: a message over the limit is not read. */
export class MonitoringSignalTooLargeError extends DomainError {
  readonly code = 'MONITORING_SIGNAL_TOO_LARGE';
  constructor() {
    super('The signal is too large');
  }
}

/** ADR-0173 §9: who may not see the monitoring, or not change its connections or its services. */
export class MonitoringNotAllowedError extends DomainError {
  readonly code = 'MONITORING_NOT_ALLOWED';
  constructor() {
    super('The actor cannot do this with the monitoring');
  }
}
