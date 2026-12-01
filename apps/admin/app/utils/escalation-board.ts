import type { EscalationState } from '@tasuke/sdk';
import { createColumnBoard } from './kanban-board';
import type { ColumnList } from './kanban-board';
import type { ColumnCount, Counts, OpenColumns } from './kanban';
import { ESCALATION_STATES } from './escalations';

/** What the state select of the screens asks (ADR-0129 §2): every state (the empty one, the default), the open ones, the closed ones, or one state. */
export type EscalationStateFilter = '' | 'open' | 'closed' | EscalationState;

const CLOSED_STATES: readonly EscalationState[] = ['RESOLVED', 'RETURNED'];
const OPEN_STATES: readonly EscalationState[] = ['PENDING', 'IN_PROGRESS', 'AWAITING_INFORMATION'];

/** The value of the queue's `state` query that its select offers (ADR-0129 §2: «Abiertas» or one of the five states); anything else falls back to the default, every state. */
export function queueStateOf(value: unknown): Exclude<EscalationStateFilter, 'closed'> {
  if (value === 'open') return value;
  return typeof value === 'string' && (ESCALATION_STATES as readonly string[]).includes(value) ? (value as EscalationState) : '';
}

/** ADR-0129 §3: the columns the state filter leaves: «Abiertas» the three open ones, «Cerradas» the two closed ones, a state only its own, none of them every state. */
export function columnStates(filter: string): readonly EscalationState[] {
  if (filter === 'open') return OPEN_STATES;
  if (filter === 'closed') return CLOSED_STATES;
  return (ESCALATION_STATES as readonly string[]).includes(filter) ? [filter as EscalationState] : ESCALATION_STATES;
}

/** One column of the board: a state, fixed because it is a possible destination even when it holds nothing (ADR-0129 §3). `status.id` is the state, as the board and the keyboard see every column. */
export interface EscalationColumn {
  readonly status: { readonly id: EscalationState };
  readonly state: EscalationState;
  readonly archived: false;
  readonly collapsed: boolean;
  readonly count: ColumnCount | undefined;
}

/**
 * The closed states grow without bound, so their columns start collapsed (ADR-0129 §3), unless the filter leaves only closed columns: then the agent asked for them, and they
 * start open. A column the agent opened or collapsed by hand stays so.
 */
const isCollapsed = (state: EscalationState, open: OpenColumns, states: readonly EscalationState[]): boolean =>
  !(open[state] ?? (!CLOSED_STATES.includes(state) || states.every((shown) => CLOSED_STATES.includes(shown))));

/** The columns of the board: those of the states given; a column carries its count only while it is counted (open), never one kept from an earlier opening. */
export function escalationColumns(states: readonly EscalationState[], options: { readonly counts: Counts; readonly open: OpenColumns }): EscalationColumn[] {
  return states.map((state) => {
    const collapsed = isCollapsed(state, options.open, states);
    const counted = collapsed ? undefined : options.counts[state];
    return { status: { id: state }, state, archived: false, collapsed, count: counted === undefined ? undefined : { count: counted.count, capped: counted.capped } };
  });
}

type Page<T> = { readonly items: readonly T[]; readonly nextCursor: string | null };

export interface EscalationBoardOptions<T> {
  /** The state filter of the screen, read every time. */
  readonly filter: () => string;
  readonly fetchPage: (state: string, cursor?: string) => Promise<Page<T>>;
  readonly fetchCounts: (states: readonly string[]) => Promise<ReadonlyArray<{ readonly state: string; readonly count: number; readonly capped: boolean }>>;
}

/**
 * The kanban board of the escalations (ADR-0129 §3, §4): the board of the inbox (`createColumnBoard`: a list per open column with its own page, the counts of the open columns, a collapsed column
 * that reads nothing until it is opened) over the five states, which no status of a product changes. The counts come keyed by state and the board reads them as it reads the ones of a status.
 */
export function createEscalationBoard<T extends { readonly id: string }>(options: EscalationBoardOptions<T>) {
  const states = (): readonly EscalationState[] => columnStates(options.filter());
  return createColumnBoard<T, EscalationColumn>({
    columnsOf: (counts, open) => escalationColumns(states(), { counts, open }),
    countedIds: (open) => states().filter((state, _, shown) => !isCollapsed(state, open, shown)),
    fetchPage: options.fetchPage,
    fetchCounts: async (ids) => (await options.fetchCounts(ids)).map((entry) => ({ statusId: entry.state, count: entry.count, capped: entry.capped })),
  });
}

export type EscalationBoard<T extends { readonly id: string }> = ReturnType<typeof createEscalationBoard<T>>;
export type EscalationColumnList<T extends { readonly id: string }> = ColumnList<T>;
