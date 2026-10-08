import type { WorkflowVersion } from '@tasuke/sdk';
import type { Lookup } from './directory';

export interface Move {
  readonly statusId: string;
  readonly name: string;
  readonly category: string;
}

/** What the API answers when the workflow says no to a move: the edge's conditions, its validators, or no edge at all. A move refused with one of these is shown blocked, with its reason. */
export const BLOCKING_CODES: ReadonlySet<string> = new Set(['TRANSITION_NOT_ALLOWED', 'TRANSITION_VALIDATION_FAILED', 'INVALID_TRANSITION']);

const CATEGORY_ORDER = ['NEW', 'OPEN', 'WAITING_CUSTOMER', 'ON_HOLD', 'SOLVED', 'CLOSED'];

/**
 * The moves of a ticket: the edges of ITS OWN workflow version (a ticket keeps the version it was created with) that leave its current status, to a status that is not archived.
 * The conditions of an edge are not weighed here: the API does that when the move is asked for.
 */
export function transitionsFrom(workflow: WorkflowVersion | undefined, statusId: string, lookup: Lookup): Move[] {
  if (workflow === undefined) return [];
  const moves = new Map<string, Move>();
  for (const edge of workflow.transitions) {
    if (edge.fromStatusId !== statusId || moves.has(edge.toStatusId)) continue;
    const target = lookup.status(edge.toStatusId);
    if (target === undefined || target.archived) continue;
    moves.set(target.id, { statusId: target.id, name: target.name, category: target.category });
  }
  return [...moves.values()].sort((a, b) => CATEGORY_ORDER.indexOf(a.category) - CATEGORY_ORDER.indexOf(b.category) || a.name.localeCompare(b.name));
}
