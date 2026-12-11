/**
 * ADR-0142 §6: the correlation of everything a pass of tickets to the current version of their workflow causes. The pass stamps it on every change it makes (a use
 * case copies its `DomainContext` for the moves it causes, such as the SLA clocks) and every handler passes the correlation of the event it handles on, so a consumer
 * that must not react to the pass (the rules by event of ADR-0085) recognises it from the envelope alone, without a dependency on the context that runs it.
 */
const WORKFLOW_MIGRATION_CORRELATION_PREFIX = 'workflow-migration:';

/** The reason of the SYSTEM actor of a pass: what the history and the audit trail show as the one who moved the tickets. */
export const WORKFLOW_MIGRATION_REASON = 'workflow-migration';

export const workflowMigrationCorrelationOf = (migrationId: string): string => `${WORKFLOW_MIGRATION_CORRELATION_PREFIX}${migrationId}`;

/** Whether an event was caused by a pass of tickets to the current workflow: it carries the pass's correlation. */
export const isCausedByWorkflowMigration = (event: { readonly correlationId: string }): boolean => event.correlationId.startsWith(WORKFLOW_MIGRATION_CORRELATION_PREFIX);
