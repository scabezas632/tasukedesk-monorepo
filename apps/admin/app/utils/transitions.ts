import type { WorkflowVersion } from '@tasuke/sdk';
import type { Lookup } from './directory';
import { problemMessageKey } from './problem';

export interface Move {
  readonly statusId: string;
  readonly name: string;
  readonly category: string;
}

/** What the API answers when the workflow says no to a move: the edge's conditions, its validators, or no edge at all. A move refused with one of these is shown blocked, with its reason. */
export const BLOCKING_CODES: ReadonlySet<string> = new Set(['TRANSITION_NOT_ALLOWED', 'TRANSITION_VALIDATION_FAILED', 'INVALID_TRANSITION']);

/** Why the API refused a move: the code of the problem and, when it names one, its reason (the validator that refused it, ADR-0064 §4). */
export interface MoveRefusal {
  readonly code: string;
  readonly reason?: string | undefined;
}

/**
 * The words of a refused move: the open escalations when the validator NO_OPEN_ESCALATIONS refused it (golden rule 6), else the words of its code. The API names the validator, so the
 * screen never infers it from the category of the target or from the escalations it knows of.
 */
export function refusalMessageKey(refusal: MoveRefusal, hasMessage: (key: string) => boolean): string {
  if (refusal.code === 'TRANSITION_VALIDATION_FAILED' && refusal.reason === 'NO_OPEN_ESCALATIONS') return 'escalations.panel.solvedBlocked';
  return problemMessageKey(refusal.code, hasMessage);
}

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
