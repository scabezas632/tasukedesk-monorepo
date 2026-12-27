import { reactive } from 'vue';
import type { AgentMe, TicketBulkAction, TicketBulkActionRequest, TicketBulkActionResults } from '@tasuke/sdk';
import type { Lookup } from './directory';
import type { View } from './navigation';
import { problemCode } from './problem';
import { agentMark, personMark, priorityMark, statusMark } from './select-marks';
import type { SelectMark } from './select-marks';
import { refusalMessageKey } from './transitions';

/** ADR-0084 §1: what one bulk action of the inbox does to every selected ticket. Linking several with a bulletin starts from the bulletin (ADR-0173 §5), never here. */
type InboxBulkAction = Exclude<TicketBulkAction, { type: 'LINK_BULLETIN' }>;
export type BulkActionType = InboxBulkAction['type'];

/** What a bulk action needs of a selected ticket: its id, and the number and subject that name it. */
export interface BulkTicket {
  readonly id: string;
  readonly number: string;
  readonly subject: string | null;
}

/** One value of a bulk action, as its picker offers it. */
export interface BulkChoice {
  readonly value: string;
  readonly label: string;
  /** What it wears beside its words, chosen here from the facts (who it is, nobody, the priority, the category), never from the words themselves. */
  readonly mark?: SelectMark | undefined;
}

/** A ticket the action did not change, with the code (and the reason) of its refusal. `number` is absent for a ticket the selection did not name (the screen words it, never its id). */
export interface BulkRefusal {
  readonly ticketId: string;
  readonly number: string | undefined;
  readonly code: string;
  readonly reason?: string;
}

/** What became of a bulk action. `id` changes every time, so the same words said twice are announced twice. */
export type BulkOutcome =
  | {
      readonly id: number;
      readonly kind: 'applied';
      readonly type: BulkActionType;
      /** The words of the value applied, as the summary said them. */
      readonly value: string;
      readonly changed: number;
      readonly unchanged: number;
      readonly refused: readonly BulkRefusal[];
      /** After «Relacionar»: the main ticket, to open it and send the common reply from it (ADR-0084 §1). */
      readonly main?: { readonly id: string; readonly number: string };
    }
  | { readonly id: number; readonly kind: 'failed'; readonly type: BulkActionType; readonly code: string };

export interface TicketBulkActionsState {
  /** The action on its way to the API: how many tickets it takes. */
  applying: { count: number } | undefined;
  /** The summary of the last action, until it is dismissed or another one runs. */
  outcome: BulkOutcome | undefined;
}

export interface TicketBulkActionsDeps {
  /** `POST /api/ticket-bulk-actions`: the API runs the single change of each ticket and answers each one (ADR-0084 §4, §8). */
  readonly apply: (body: TicketBulkActionRequest) => Promise<TicketBulkActionResults>;
  /** Reads the list (or the board) again. */
  readonly refresh: () => Promise<void>;
}

const LISTED: readonly BulkActionType[] = ['ASSIGN', 'SET_PRIORITY', 'SET_TOPIC', 'SET_STATUS_CATEGORY', 'RELATE', 'DISCARD'];

/** ADR-0084 §7: the discarded list offers only «Restaurar»; the other lists, every action but it. */
export const bulkActionsOf = (view: View): readonly BulkActionType[] => (view === 'discarded' ? ['RESTORE'] : LISTED);

const PRIORITIES = ['URGENT', 'HIGH', 'NORMAL', 'LOW'] as const;
const CATEGORIES = ['NEW', 'OPEN', 'WAITING_CUSTOMER', 'ON_HOLD', 'SOLVED', 'CLOSED'] as const;
const REASONS = ['SPAM', 'AUTOMATED', 'NOT_SUPPORT'] as const;
/** The value of «Sin asignar» in a picker of people. */
const NOBODY = 'none';

type Translate = (key: string, params?: Record<string, unknown>) => string;

interface ChoiceContext {
  readonly me: AgentMe | undefined;
  readonly lookup: Lookup;
  readonly tickets: readonly BulkTicket[];
  readonly t: Translate;
  /** The separator of a topic's path (`common.pathSeparator`). */
  readonly separator: string;
}

/**
 * The values a bulk action offers, from the directory of the product: for «Asignar» who the assignee picker offers (`ticket-assignments`: «Asignarme» when the viewer is an assignable
 * agent of the product, the other assignable agents by name (ADR-0121 §4: never a VIEWER), «Sin asignar»); the priorities; the active topics by their whole path; the categories that have a status in use (§3: the
 * category, never a status); one of the selected tickets as the main one of «Relacionar»; a discard reason. «Restaurar» takes no value. Who may do what is the API's to say, ticket by ticket.
 */
export function bulkChoices(type: BulkActionType, { me, lookup, tickets, t, separator }: ChoiceContext): BulkChoice[] {
  switch (type) {
    case 'ASSIGN': {
      const agents = lookup.assignableAgents();
      const self = agents.find((agent) => agent.id === me?.id);
      return [
        ...(self === undefined ? [] : [{ value: self.id, label: t('inbox.assign.me'), mark: personMark(self) }]),
        ...agents.filter((agent) => agent !== self).map((agent) => ({ value: agent.id, label: agent.displayName, mark: personMark(agent) })),
        { value: NOBODY, label: t('inbox.row.unassigned'), mark: agentMark(undefined) },
      ];
    }
    case 'SET_PRIORITY':
      return PRIORITIES.map((priority) => ({ value: priority, label: t(`tickets.priority.${priority}`), mark: priorityMark(priority) }));
    case 'SET_TOPIC':
      return lookup.topicChoices().map((choice) => ({ value: choice.id, label: choice.path.join(separator) }));
    case 'SET_STATUS_CATEGORY': {
      const used = new Set(lookup.statuses().filter((status) => !status.archived).map((status) => status.category));
      return CATEGORIES.filter((category) => used.has(category)).map((category) => ({ value: category, label: t(`tickets.category.${category}`), mark: statusMark(category) }));
    }
    case 'RELATE':
      return tickets.map((ticket) => ({ value: ticket.id, label: ticket.subject ? `${ticket.number} · ${ticket.subject}` : ticket.number }));
    case 'DISCARD':
      return REASONS.map((reason) => ({ value: reason, label: t(`tickets.discard.reason.${reason}`) }));
    case 'RESTORE':
      return [];
  }
}

/** The action the API takes for a value chosen in its picker. */
export function actionOf(type: BulkActionType, value: string): InboxBulkAction {
  switch (type) {
    case 'ASSIGN':
      return { type, agentId: value === NOBODY ? null : value };
    case 'SET_PRIORITY':
      return { type, priority: value as (typeof PRIORITIES)[number] };
    case 'SET_TOPIC':
      return { type, topicId: value };
    case 'SET_STATUS_CATEGORY':
      return { type, category: value as (typeof CATEGORIES)[number] };
    case 'RELATE':
      return { type, mainTicketId: value };
    case 'DISCARD':
      return { type, reason: value as (typeof REASONS)[number] };
    case 'RESTORE':
      return { type };
  }
}

/** ADR-0084 §6: the word typed matches the word of the panel's language, whatever its case and the spaces around it. */
export const isConfirmation = (typed: string, word: string): boolean => typed.trim().toLocaleLowerCase() === word.trim().toLocaleLowerCase() && word.trim() !== '';

/**
 * The bulk actions of the inbox (ADR-0084): one action at a time, sent to the API with the selected tickets in the order shown, and nothing changed on screen before it answers (no
 * optimistic update). While it runs `applying` says how many tickets it takes; as soon as the API answers `outcome` holds the summary (the list is read again after, without holding it): how many changed, stayed as they were
 * and were refused, each refusal with its ticket's number and its code. A refusal of the whole action (several products, an invalid one) is a `failed` outcome with its code, and
 * the list is not read again (nothing changed).
 */
export function createTicketBulkActions({ apply, refresh }: TicketBulkActionsDeps) {
  const state = reactive<TicketBulkActionsState>({ applying: undefined, outcome: undefined });
  let said = 0;

  async function run(tickets: readonly BulkTicket[], action: InboxBulkAction, value: string): Promise<BulkOutcome | undefined> {
    if (state.applying !== undefined) return undefined;
    state.applying = { count: tickets.length };
    state.outcome = undefined;
    said += 1;
    let outcome: BulkOutcome;
    try {
      const { results } = await apply({ ticketIds: tickets.map((ticket) => ticket.id), action });
      const numberOf = new Map(tickets.map((ticket) => [ticket.id, ticket.number]));
      const main = action.type === 'RELATE' ? tickets.find((ticket) => ticket.id === action.mainTicketId) : undefined;
      outcome = {
        id: said,
        kind: 'applied',
        type: action.type,
        value,
        changed: results.filter((result) => result.outcome === 'CHANGED').length,
        unchanged: results.filter((result) => result.outcome === 'UNCHANGED').length,
        refused: results
          .filter((result) => result.outcome === 'REFUSED')
          .map((result) => ({ ticketId: result.ticketId, number: numberOf.get(result.ticketId), code: result.code ?? 'UNKNOWN', ...(result.reason !== undefined && { reason: result.reason }) })),
        ...(main !== undefined && { main: { id: main.id, number: main.number } }),
      };
    } catch (error) {
      state.outcome = { id: said, kind: 'failed', type: action.type, code: problemCode(error) };
      state.applying = undefined;
      return state.outcome;
    }
    // The summary does not wait for the list: it shows as soon as the API answered, and the list catches up after (a failed refresh waits for the next one).
    state.outcome = outcome;
    state.applying = undefined;
    void refresh().catch(() => undefined);
    return outcome;
  }

  return {
    state,
    run,
    dismiss(): void {
      state.outcome = undefined;
    },
  };
}

export type TicketBulkActions = ReturnType<typeof createTicketBulkActions>;

/** The words of a refused ticket: the copy of its code (`errors.<code>`, with the reasons the single change words its own way), or the general one. */
export const bulkRefusalText = (refusal: BulkRefusal, t: Translate, has: (key: string) => boolean): string => t(refusalMessageKey({ code: refusal.code, reason: refusal.reason }, has));

/** What the inbox says aloud after a bulk action: how many tickets changed, stayed and were refused, or why the whole action was refused. */
export function bulkAnnouncementText(outcome: BulkOutcome, t: Translate, has: (key: string) => boolean): string {
  if (outcome.kind === 'failed') return t('inbox.bulk.failed', { reason: t(refusalMessageKey({ code: outcome.code, reason: undefined }, has)) });
  return t('inbox.bulk.announce', { changed: outcome.changed, unchanged: outcome.unchanged, refused: outcome.refused.length });
}
