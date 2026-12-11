import type { ScheduleTask } from '../../shared/application/scheduler.js';

/** ADR-0142 §5: the scheduler task that advances a pass of the tickets of a product to the current version of its workflow. Its payload is the pass's id: never a ticket. */
export const TICKET_MIGRATION_TASK = 'ticketing.migrate-tickets';

export interface TicketMigrationTaskPayload {
  readonly migrationId: string;
}

/** One task per pass at a time (dedupe key): scheduling it again while it is pending or running changes nothing. */
export const ticketMigrationTaskKeyOf = (migrationId: string): string => `${TICKET_MIGRATION_TASK}:${migrationId}`;

/** The first run of the pass `migrationId`, due at `runAt` (at once): scheduled in the unit of work that saves the pass, so both commit or neither does. */
export const ticketMigrationTaskOf = (migrationId: string, runAt: Date): ScheduleTask => ({
  type: TICKET_MIGRATION_TASK,
  payload: { migrationId } satisfies TicketMigrationTaskPayload,
  runAt,
  dedupeKey: ticketMigrationTaskKeyOf(migrationId),
});
