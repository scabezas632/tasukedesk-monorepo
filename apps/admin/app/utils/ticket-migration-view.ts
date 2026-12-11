import type { Status, StatusCategory, WorkflowVersion } from '@tasuke/sdk';

/**
 * ADR-0142: passing the tickets that stayed on older versions of a product's workflow to the current one. These are the panel's own view models of the preview and of a pass (the shapes of ADR
 * section 8), so the dialog, the progress and the versions list can be built and tested by props alone; the container maps what the SDK returns onto them.
 */

/** The statuses that need a destination in the current version, each with its category and how many tickets sit there. */
export interface MigrationPreview {
  readonly toVersion: number;
  readonly ticketCount: number;
  readonly statusesToMap: ReadonlyArray<{ readonly statusId: string; readonly category: StatusCategory; readonly ticketCount: number }>;
}

export type MigrationState = 'RUNNING' | 'COMPLETED' | 'SUPERSEDED';

/** A ticket that could not pass, by its number, with the code of the reason. */
export interface RefusedTicket {
  readonly ticketId: string;
  readonly number: string;
  readonly code: string;
}

/** One pass: its state, its totals and (up to the first ones) the tickets that stayed. `refusedCount` can be larger than `refused`. */
export interface MigrationPass {
  readonly id: string;
  readonly toVersion: number;
  readonly state: MigrationState;
  readonly ticketCount: number;
  readonly passedCount: number;
  readonly statusChangedCount: number;
  readonly refusedCount: number;
  readonly refused: readonly RefusedTicket[];
  readonly requestedAt: string;
  readonly finishedAt: string | null;
}

export interface StartMigrationRequest {
  readonly toVersion: number;
  readonly statusMapping: ReadonlyArray<{ readonly fromStatusId: string; readonly toStatusId: string }>;
}

/** What the admin chose: the destination status id by origin status id. */
export type StatusMapping = Readonly<Record<string, string | undefined>>;

/**
 * The statuses a ticket of `originCategory` can be sent to (ADR-0142 section 4): active ones with a way out in the target version (a step that leaves them, or a sync role), never a CLOSED
 * one, and a SOLVED one only from a SOLVED origin. The API stays the authority; this only offers what it would accept.
 */
export function destinationOptions(originCategory: StatusCategory, statuses: readonly Status[], version: { readonly transitions: ReadonlyArray<Pick<WorkflowVersion['transitions'][number], 'fromStatusId'>> }): Status[] {
  const withStep = new Set(version.transitions.map((transition) => transition.fromStatusId));
  return statuses.filter(
    (status) =>
      !status.archived &&
      (withStep.has(status.id) || status.syncRole !== null) &&
      status.category !== 'CLOSED' &&
      (status.category !== 'SOLVED' || originCategory === 'SOLVED'),
  );
}

/** Whether every status that needs a destination has one. */
export const isMappingComplete = (preview: MigrationPreview, mapping: StatusMapping): boolean =>
  preview.statusesToMap.every((entry) => (mapping[entry.statusId] ?? '') !== '');

/** How many tickets would change category under the mapping: the ones in a status whose chosen destination is of another category. */
export function categoryChangeCount(preview: MigrationPreview, mapping: StatusMapping, statuses: readonly Status[]): number {
  return preview.statusesToMap.reduce((total, entry) => {
    const destination = statuses.find((status) => status.id === mapping[entry.statusId]);
    return destination !== undefined && destination.category !== entry.category ? total + entry.ticketCount : total;
  }, 0);
}

/** The request that starts the pass, with a pair for each status that has a destination, in the order of the preview. */
export const startRequestOf = (preview: MigrationPreview, mapping: StatusMapping): StartMigrationRequest => ({
  toVersion: preview.toVersion,
  statusMapping: preview.statusesToMap.flatMap((entry) => {
    const toStatusId = mapping[entry.statusId];
    return toStatusId === undefined || toStatusId === '' ? [] : [{ fromStatusId: entry.statusId, toStatusId }];
  }),
});
