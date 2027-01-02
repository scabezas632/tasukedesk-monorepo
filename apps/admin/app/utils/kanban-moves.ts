import { reactive } from 'vue';
import type { TicketListItem } from '@tasuke/sdk';
import type { Lookup } from './directory';
import { problemCode, problemOpenDependencies, problemReason } from './problem';
import { refusalMessageKey, transitionsFrom } from './transitions';
import type { Move, MoveRefusal } from './transitions';
import type { WorkflowVersions } from './workflow-versions';

/**
 * What a move needs of a ticket: the ticket, where it is, and the workflow version it lives in (`null` outside a workflow, ADR-0064 §5); its category and its discard, when known,
 * say whether it can move at all.
 */
export type MovableTicket = Pick<TicketListItem, 'id' | 'number' | 'productId' | 'statusId' | 'workflowVersion'> & Partial<Pick<TicketListItem, 'statusCategory' | 'discard' | 'erasedAt' | 'frozenAt'>>;

/** Why a ticket does not move whatever its workflow says: a discarded or `CLOSED` ticket, or one whose personal data was erased or is frozen (ADR-0191 §4, §5), never changes status (the API refuses it too). */
export type StillReason = 'erased' | 'frozen' | 'discarded' | 'closed';

/** Why a ticket takes no change from a list, or `undefined` when it does. */
export function stillReason(item: Partial<Pick<TicketListItem, 'statusCategory' | 'discard' | 'erasedAt' | 'frozenAt'>>): StillReason | undefined {
  if (item.erasedAt !== undefined) return 'erased';
  if (item.frozenAt !== undefined) return 'frozen';
  if (item.discard != null) return 'discarded';
  return item.statusCategory === 'CLOSED' ? 'closed' : undefined;
}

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
  /** ADR-0110 §3: a move the API refused for open dependencies, waiting for the agent to confirm it («Resolver de todas formas») or give up. */
  confirming: { readonly item: MovableTicket; readonly statusId: string; readonly status: string; readonly openDependencies: ReadonlyArray<{ ticketId: string; number: string; productId: string }> } | undefined;
}

export interface KanbanMovesDeps {
  readonly workflows: WorkflowVersions;
  readonly lookup: () => Lookup;
  /** `POST /api/tickets/:id/transitions`: the same route and use case as the detail (golden rule 9); `confirm` sends `confirmOpenDependencies` (ADR-0110 §3). */
  readonly transition: (ticketId: string, statusId: string, confirm?: boolean) => Promise<unknown>;
  /** Reads the given columns again, and the counts. */
  readonly refresh: (statusIds: readonly string[]) => Promise<void>;
}

/** A copy of a record without one key. */
const without = <V>(record: Record<string, V>, key: string): Record<string, V> => Object.fromEntries(Object.entries(record).filter(([entry]) => entry !== key));

/**
 * The moves of the tickets of the inbox, the cards of the kanban board and the rows of the table (ADR-0064 §4, §7). The destinations of a card are the edges of ITS OWN workflow version that leave its status, to a status that is not
 * archived (`transitionsFrom`, as in the detail); a card outside a workflow has none, nor a discarded or closed one (`still`). A move asks the API and waits for it: the card is «moving» until it answers, then the two
 * columns are read again; a refusal leaves the card where it was, with the code of the reason. The conditions and validators of an edge are never weighed here: the API does that.
 */
export function createKanbanMoves({ workflows, lookup, transition, refresh }: KanbanMovesDeps) {
  const state = reactive<KanbanMovesState>({ moving: {}, failures: {}, versions: {}, announcement: undefined, confirming: undefined });
  let said = 0;
  const keyOf = (item: MovableTicket): string => `${item.productId}:${String(item.workflowVersion)}`;
  const still = (item: MovableTicket): StillReason | undefined => stillReason(item);
  const movable = (item: MovableTicket): boolean => item.workflowVersion !== null && still(item) === undefined;

  /** Reads the workflow versions of the movable cards that are not read or being read yet; one that failed is asked for again. */
  async function prepare(items: readonly MovableTicket[]): Promise<void> {
    const loads: Promise<void>[] = [];
    for (const item of items) {
      const number = item.workflowVersion;
      const key = keyOf(item);
      if (number === null || !movable(item) || state.versions[key] === 'loading' || state.versions[key] === 'ready') continue;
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
    const number = item.workflowVersion;
    if (number === null || !movable(item)) return [];
    if (state.versions[keyOf(item)] !== 'ready') return undefined; // read through the reactive state, so a screen follows the load
    const workflow = workflows.peek(item.productId, number);
    return workflow === undefined ? undefined : transitionsFrom(workflow, item.statusId, lookup()).filter((move) => move.statusId !== item.statusId);
  }

  function announce(announcement: Omit<Extract<MoveAnnouncement, { kind: 'moved' }>, 'id'> | Omit<Extract<MoveAnnouncement, { kind: 'refused' }>, 'id'>): void {
    said += 1;
    state.announcement = { ...announcement, id: said };
  }

  /**
   * Moves a card to one of its destinations; answers whether the API took it. A card on its way, or a status that is not a destination of it, asks nothing. A move refused for open
   * dependencies (ADR-0110 §3) is no failure of the card: it waits in `confirming` for `confirm`, which repeats it with the confirmation, or `cancel`.
   */
  async function move(item: MovableTicket, statusId: string, confirm = false): Promise<boolean> {
    const target = targets(item)?.find((candidate) => candidate.statusId === statusId);
    if (target === undefined || state.moving[item.id] !== undefined) return false;
    state.failures = without(state.failures, item.id);
    state.moving = { ...state.moving, [item.id]: statusId };
    try {
      await (confirm ? transition(item.id, statusId, true) : transition(item.id, statusId));
    } catch (error) {
      const code = problemCode(error);
      if (code === 'TICKET_HAS_OPEN_DEPENDENCIES' && !confirm) {
        state.confirming = { item, statusId, status: target.name, openDependencies: problemOpenDependencies(error) };
        settle(item.id);
        return false;
      }
      const refusal: MoveRefusal = { code, reason: problemReason(error) };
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

  /** Repeats the move waiting for confirmation, with it; answers whether the API took it. */
  async function confirmMove(): Promise<boolean> {
    const waiting = state.confirming;
    if (waiting === undefined) return false;
    state.confirming = undefined;
    return move(waiting.item, waiting.statusId, true);
  }

  return {
    state,
    movable,
    confirm: confirmMove,
    cancel: (): void => {
      state.confirming = undefined;
    },
    still,
    prepare,
    targets,
    /** The workflow version of the card could not be read: its destinations are unknown. */
    targetsFailed: (item: MovableTicket): boolean => item.workflowVersion !== null && state.versions[keyOf(item)] === 'error',
    move,
  };
}

export type KanbanMoves = ReturnType<typeof createKanbanMoves>;

type Translate = (key: string, params?: Record<string, string>) => string;

/**
 * The words (a key of the catalog) of a list of destinations with nothing to press, or `undefined` when it lists some: a ticket that never moves says why, then while its workflow
 * version is read, when it could not be, and when it has nowhere to go. Shared by «Cambiar estado ›» of the ticket menu and the status picker of a row.
 */
export function moveNoteKey(moves: Pick<KanbanMoves, 'still' | 'targets' | 'targetsFailed'>, item: MovableTicket): string | undefined {
  const still = moves.still(item);
  if (still !== undefined) return `inbox.menu.still.${still}`;
  const found = moves.targets(item);
  if (found === undefined) return moves.targetsFailed(item) ? 'inbox.kanban.move.failed' : 'inbox.kanban.move.loading';
  return found.length === 0 ? 'inbox.kanban.move.none' : undefined;
}

/** The words of a refused move: the reason the API gave, chosen by its code and validator (`refusalMessageKey`). */
export const refusalText = (refusal: MoveRefusal, t: Translate, has: (key: string) => boolean): string => t(refusalMessageKey(refusal, has));

/** What the board or the table says aloud after a move: nothing before the first, the destination it reached, or the destination it did not with the reason. */
export function announcementText(said: MoveAnnouncement | undefined, t: Translate, has: (key: string) => boolean): string {
  if (said === undefined) return '';
  return said.kind === 'moved'
    ? t('inbox.kanban.move.moved', { number: said.number, status: said.status })
    : t('inbox.kanban.move.refused', { number: said.number, status: said.status, reason: refusalText(said, t, has) });
}
