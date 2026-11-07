import { reactive } from 'vue';
import type { AgentMe, TicketListItem } from '@tasuke/sdk';
import { UNKNOWN } from './directory';
import type { Lookup } from './directory';
import type { StillReason } from './kanban-moves';
import { problemCode, problemMessageKey } from './problem';
import { assignTargets } from './ticket-capabilities';
import { listAvatarOf } from './agent-avatar';

/** What an assignment needs of a ticket of the list: who has it, the facts that say whether it can change, and the status it shows in (a board reads that column again). */
export type AssignableTicket = Pick<TicketListItem, 'id' | 'number' | 'productId' | 'ownerTeamId' | 'assigneeId' | 'statusId' | 'statusCategory' | 'discard'>;

/**
 * One line of an assignee picker: the viewer («Asignarme»), another agent of the product, or nobody («Sin asignar»). `current` marks who has the ticket now; `disabled` is a current
 * assignee who is no longer active, shown so the picker says who has it, never offered.
 */
export interface AssignChoice {
  readonly kind: 'me' | 'agent' | 'nobody';
  readonly agentId: string | null;
  /** The agent's name; empty for nobody, whose words are the screen's. */
  readonly name: string;
  /** Their image at the size of a list (ADR-0102 §2), when they have one. */
  readonly src?: string;
  readonly current: boolean;
  readonly disabled: boolean;
}

/** A refused assignment: the code of the Problem Details the API answered with (the words are chosen by it, never by its text). */
export interface AssignRefusal {
  readonly code: string;
}

/** What the inbox says aloud after an assignment. `id` changes every time, so the same words said twice are announced twice. */
export type AssignAnnouncement =
  | { readonly id: number; readonly kind: 'assigned'; readonly ticketId: string; readonly number: string; readonly name: string }
  | { readonly id: number; readonly kind: 'unassigned'; readonly ticketId: string; readonly number: string }
  | ({ readonly id: number; readonly kind: 'refused'; readonly ticketId: string; readonly number: string } & AssignRefusal);

export interface TicketAssignmentsState {
  /** The tickets whose assignment waits for the API, by ticket id, with who they were given to (`null`: nobody). */
  assigning: Record<string, string | null>;
  /** The last refused assignment of a ticket, by ticket id; cleared when that ticket is given again. */
  failures: Record<string, AssignRefusal>;
  announcement: AssignAnnouncement | undefined;
}

export interface TicketAssignmentsDeps {
  /** The signed-in agent: «Asignarme» is them, when they are an active agent of the ticket's product. */
  readonly me: () => AgentMe | undefined;
  readonly lookup: () => Lookup;
  /** `PUT /api/tickets/:id/assignee`: the same route and use case as the detail; the API decides who may (golden rule 9, ADR-0063 §3). */
  readonly assign: (ticketId: string, agentId: string | null) => Promise<unknown>;
  /** Reads the ticket's list (or its column of the board) again. */
  readonly refresh: (item: AssignableTicket) => Promise<void>;
}

const without = <V>(record: Record<string, V>, key: string): Record<string, V> => Object.fromEntries(Object.entries(record).filter(([entry]) => entry !== key));

/** The facts the capabilities read: a list item is seen as an agent of its product sees it (the list only shows those products). */
const factsOf = (item: AssignableTicket) => ({ productId: item.productId, ownerTeamId: item.ownerTeamId, assigneeId: item.assigneeId, statusCategory: item.statusCategory, discard: item.discard });

/**
 * The assignments of the tickets of the inbox, from a row of the table, a card of the board and the menu of a ticket (ADR-0063 §3). Who can be given a ticket is who the detail offers
 * (`assignTargets`: every active agent of the product), the viewer first; a discarded or closed ticket takes no change (`still`). An assignment asks the API and waits for it: the ticket
 * is «assigning» until it answers, then its list is read again; a refusal leaves it as it was, with the code of the reason. Who may assign is never weighed here: the API does that.
 */
export function createTicketAssignments({ me, lookup, assign, refresh }: TicketAssignmentsDeps) {
  const state = reactive<TicketAssignmentsState>({ assigning: {}, failures: {}, announcement: undefined });
  let said = 0;
  const still = (item: AssignableTicket): StillReason | undefined => (item.discard != null ? 'discarded' : item.statusCategory === 'CLOSED' ? 'closed' : undefined);

  /**
   * The lines of the picker of a ticket: «Asignarme», the others by name, «Sin asignar»; none for a ticket that takes no change. `undefined` while the signed-in agent is not read: who
   * «Asignarme» is, and the inactive current assignee `assignTargets` keeps, are not known yet (read through `me`, so a screen follows when they arrive).
   */
  function choices(item: AssignableTicket): AssignChoice[] | undefined {
    if (still(item) !== undefined) return [];
    const viewer = me();
    if (viewer === undefined) return undefined;
    const agents = assignTargets(viewer, factsOf(item), lookup());
    const self = agents.find((agent) => agent.id === viewer.id && agent.active);
    const line = (kind: 'me' | 'agent', agent: (typeof agents)[number]): AssignChoice => {
      const src = listAvatarOf(agent);
      return { kind, agentId: agent.id, name: agent.displayName, ...(src === undefined ? {} : { src }), current: agent.id === item.assigneeId, disabled: !agent.active };
    };
    return [
      ...(self === undefined ? [] : [line('me', self)]),
      ...agents.filter((agent) => agent !== self).map((agent) => line('agent', agent)),
      { kind: 'nobody', agentId: null, name: '', current: item.assigneeId === null, disabled: false },
    ];
  }

  function announce(announcement: Omit<Extract<AssignAnnouncement, { kind: 'assigned' }>, 'id'> | Omit<Extract<AssignAnnouncement, { kind: 'unassigned' }>, 'id'> | Omit<Extract<AssignAnnouncement, { kind: 'refused' }>, 'id'>): void {
    said += 1;
    state.announcement = { ...announcement, id: said };
  }

  /** Gives a ticket to an agent, or to nobody (`null`); answers whether the API took it. Who already has it, a ticket on its way, and one that takes no change ask nothing. */
  async function give(item: AssignableTicket, agentId: string | null): Promise<boolean> {
    if (still(item) !== undefined || agentId === item.assigneeId || item.id in state.assigning) return false;
    state.failures = without(state.failures, item.id);
    state.assigning = { ...state.assigning, [item.id]: agentId };
    try {
      await assign(item.id, agentId);
    } catch (error) {
      const refusal: AssignRefusal = { code: problemCode(error) };
      state.failures = { ...state.failures, [item.id]: refusal };
      announce({ kind: 'refused', ticketId: item.id, number: item.number, ...refusal });
      state.assigning = without(state.assigning, item.id);
      return false;
    }
    if (agentId === null) announce({ kind: 'unassigned', ticketId: item.id, number: item.number });
    else announce({ kind: 'assigned', ticketId: item.id, number: item.number, name: lookup().agentName(agentId) ?? UNKNOWN });
    try {
      await refresh(item); // the ticket stays «assigning» until its list shows who has it
    } catch {
      // The assignment went through; the list catches up on the next refresh.
    }
    state.assigning = without(state.assigning, item.id);
    return true;
  }

  return { state, still, choices, assign: give };
}

export type TicketAssignments = ReturnType<typeof createTicketAssignments>;

type Translate = (key: string, params?: Record<string, string>) => string;

/**
 * The words (a key of the catalog) of an assignee picker with nothing to press, or `undefined` when it lists people: a ticket that takes no change says why, then while the signed-in
 * agent is read. Shared by «Asignar a ›» of the ticket menu and the assignee picker of a row or a card.
 */
export function assignNoteKey(assignments: Pick<TicketAssignments, 'still' | 'choices'>, item: AssignableTicket): string | undefined {
  const still = assignments.still(item);
  if (still !== undefined) return `inbox.assign.still.${still}`;
  return assignments.choices(item) === undefined ? 'inbox.assign.loading' : undefined;
}

/** The words of a line of an assignee picker: «Asignarme», the agent's name (marked when no longer active), or «Sin asignar». */
export function assignChoiceText(choice: AssignChoice, t: (key: string) => string): string {
  if (choice.kind === 'me') return t('inbox.assign.me');
  if (choice.kind === 'nobody') return t('inbox.row.unassigned');
  return choice.disabled ? `${choice.name} ${t('inbox.row.inactive')}` : choice.name;
}

/** The words of a refused assignment: the copy of its code (`errors.<code>`), or the general one. */
export const assignRefusalText = (refusal: AssignRefusal, t: Translate, has: (key: string) => boolean): string => t(problemMessageKey(refusal.code, has));

/** What the inbox says aloud after an assignment: nothing before the first, who has the ticket now, that nobody has it, or the refusal with its reason. */
export function assignmentText(said: AssignAnnouncement | undefined, t: Translate, has: (key: string) => boolean): string {
  if (said === undefined) return '';
  if (said.kind === 'assigned') return t('inbox.assign.assigned', { number: said.number, name: said.name });
  if (said.kind === 'unassigned') return t('inbox.assign.unassigned', { number: said.number });
  return t('inbox.assign.refused', { number: said.number, reason: assignRefusalText(said, t, has) });
}
