import { reactive } from 'vue';
import type { TicketListItem } from '@tasuke/sdk';
import type { Lookup } from './directory';
import { problemCode, problemReason } from './problem';
import { transitionsFrom } from './transitions';
import type { Move, MoveRefusal } from './transitions';
import type { WorkflowVersions } from './workflow-versions';

/** What a move needs of a card: the ticket, where it is, and the workflow version it lives in (`null` outside a workflow, ADR-0064 §5). */
export type MovableTicket = Pick<TicketListItem, 'id' | 'number' | 'productId' | 'statusId' | 'workflowVersion'>;

/** What the board says aloud after a move: it went through, or the API refused it with a code (and a reason, when it names one). `id` changes every time, so the same words said twice are announced twice. */
export type MoveAnnouncement =
  | { readonly id: number; readonly kind: 'moved'; readonly ticketId: string; readonly number: string; readonly status: string }
  | ({ readonly id: number; readonly kind: 'refused'; readonly ticketId: string; readonly number: string; readonly status: string } & MoveRefusal);

export interface KanbanMovesState {
  /** The cards whose move waits for the API, by ticket id, with the status they were sent to. */
  moving: Record<string, string>;
  /** The last refused move of a card, by ticket id, with the code and reason of the refusal; cleared when that card is moved again. */
  failures: Record<string, { readonly statusId: string } & MoveRefusal>;
  /** The workflow versions the board asked for, by `productId:number`. */
  versions: Record<string, 'loading' | 'ready' | 'error'>;
  announcement: MoveAnnouncement | undefined;
}

export interface KanbanMovesDeps {
  readonly workflows: WorkflowVersions;
  readonly lookup: () => Lookup;
  /** `POST /api/tickets/:id/transitions`: the same route and use case as the detail (golden rule 9). */
  readonly transition: (ticketId: string, statusId: string) => Promise<unknown>;
  /** Reads the given columns again, and the counts. */
  readonly refresh: (statusIds: readonly string[]) => Promise<void>;
}

/** A copy of a record without one key. */
const without = <V>(record: Record<string, V>, key: string): Record<string, V> => Object.fromEntries(Object.entries(record).filter(([entry]) => entry !== key));

/**
 * The moves of the cards of the kanban board (ADR-0064 §4, §7). The destinations of a card are the edges of ITS OWN workflow version that leave its status, to a status that is not
 * archived (`transitionsFrom`, as in the detail); a card outside a workflow has none. A move asks the API and waits for it: the card is «moving» until it answers, then the two
 * columns are read again; a refusal leaves the card where it was, with the code of the reason. The conditions and validators of an edge are never weighed here: the API does that.
 */
export function createKanbanMoves({ workflows, lookup, transition, refresh }: KanbanMovesDeps) {
  const state = reactive<KanbanMovesState>({ moving: {}, failures: {}, versions: {}, announcement: undefined });
  let said = 0;
  const keyOf = (item: MovableTicket): string => `${item.productId}:${String(item.workflowVersion)}`;
  const movable = (item: MovableTicket): boolean => item.workflowVersion !== null;

  /** Reads the workflow versions of the movable cards that are not read or being read yet; one that failed is asked for again. */
  async function prepare(items: readonly MovableTicket[]): Promise<void> {
    const loads: Promise<void>[] = [];
    for (const item of items) {
      const number = item.workflowVersion;
      const key = keyOf(item);
      if (number === null || state.versions[key] === 'loading' || state.versions[key] === 'ready') continue;
      state.versions[key] = 'loading';
      loads.push(
        workflows.load(item.productId, number).then(
          () => void (state.versions[key] = 'ready'),
          () => void (state.versions[key] = 'error'),
        ),
      );
    }
    await Promise.all(loads);
  }

  /** The destinations of a card, or `undefined` while its workflow version is not read. */
  function targets(item: MovableTicket): Move[] | undefined {
    if (item.workflowVersion === null) return [];
    if (state.versions[keyOf(item)] !== 'ready') return undefined; // read through the reactive state, so a screen follows the load
    const workflow = workflows.peek(item.productId, item.workflowVersion);
    return workflow === undefined ? undefined : transitionsFrom(workflow, item.statusId, lookup()).filter((move) => move.statusId !== item.statusId);
  }

  function announce(announcement: Omit<Extract<MoveAnnouncement, { kind: 'moved' }>, 'id'> | Omit<Extract<MoveAnnouncement, { kind: 'refused' }>, 'id'>): void {
    said += 1;
    state.announcement = { ...announcement, id: said };
  }

  /** Moves a card to one of its destinations; answers whether the API took it. A card on its way, or a status that is not a destination of it, asks nothing. */
  async function move(item: MovableTicket, statusId: string): Promise<boolean> {
    const target = targets(item)?.find((candidate) => candidate.statusId === statusId);
    if (target === undefined || state.moving[item.id] !== undefined) return false;
    state.failures = without(state.failures, item.id);
    state.moving = { ...state.moving, [item.id]: statusId };
    try {
      await transition(item.id, statusId);
    } catch (error) {
      const refusal: MoveRefusal = { code: problemCode(error), reason: problemReason(error) };
      state.failures = { ...state.failures, [item.id]: { statusId, ...refusal } };
      announce({ kind: 'refused', ticketId: item.id, number: item.number, status: target.name, ...refusal });
      settle(item.id);
      return false;
    }
    announce({ kind: 'moved', ticketId: item.id, number: item.number, status: target.name });
    try {
      await refresh([item.statusId, statusId]); // the card stays «moving» until it shows in its new column
    } catch {
      // The move went through; the columns catch up on the next refresh.
    }
    settle(item.id);
    return true;
  }

  function settle(ticketId: string): void {
    state.moving = without(state.moving, ticketId);
  }

  return {
    state,
    movable,
    prepare,
    targets,
    /** The workflow version of the card could not be read: its destinations are unknown. */
    targetsFailed: (item: MovableTicket): boolean => item.workflowVersion !== null && state.versions[keyOf(item)] === 'error',
    move,
  };
}

export type KanbanMoves = ReturnType<typeof createKanbanMoves>;
