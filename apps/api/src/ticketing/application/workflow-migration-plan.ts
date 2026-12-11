import { StatusCategory } from '../../shared/kernel/status-category.js';
import type { InvalidStatusMappingReason } from '../domain/ticket-migration.errors.js';
import type { MigrationStatus, WorkflowMigrationSource } from './ports/workflow-migration.directory.js';

/** ADR-0142 §1: a status needs a destination when it is archived or has no way out in the current version of the workflow. */
export const needsDestination = (status: MigrationStatus): boolean => status.archived || !status.hasExit;

/**
 * ADR-0142 §4: why `destination` cannot take the tickets of `origin`, or `undefined` when it can: an active status with a way out in the current version, never
 * CLOSED (a closed ticket is immutable) and SOLVED only from a SOLVED one (a pass does not resolve tickets).
 */
export function destinationRefusal(origin: MigrationStatus, destination: MigrationStatus | undefined): InvalidStatusMappingReason | undefined {
  if (destination === undefined) return 'STATUS_UNKNOWN';
  if (destination.archived) return 'DESTINATION_ARCHIVED';
  if (!destination.hasExit) return 'DESTINATION_WITHOUT_EXIT';
  if (destination.category === StatusCategory.CLOSED) return 'DESTINATION_CLOSED';
  if (destination.category === StatusCategory.SOLVED && origin.category !== StatusCategory.SOLVED) return 'DESTINATION_SOLVED_FROM_OTHER_CATEGORY';
  return undefined;
}

export const statusOf = (source: WorkflowMigrationSource, statusId: string): MigrationStatus | undefined => source.statuses.find((status) => status.statusId === statusId);
