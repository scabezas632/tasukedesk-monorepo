import type { EscalationState } from '@tasuke/sdk';
import { createColumnBoard } from './kanban-board';
import type { ColumnCount, Counts, OpenColumns } from './kanban';
import { ESCALATION_STATES, isOpenEscalation } from './escalations';

/** One column of the board: a state, fixed because it is a possible destination even when it holds nothing (ADR-0129 §3). `status.id` is the state, as the board and the keyboard see every column. */
export interface EscalationColumn {
  readonly status: { readonly id: EscalationState };
  readonly state: EscalationState;
  readonly archived: false;
  readonly collapsed: boolean;
  readonly count: ColumnCount | undefined;
}

/** The closed states grow without bound, so their columns start folded (ADR-0129 §3). A column the agent opened or folded by hand stays so. */
const isCollapsed = (state: EscalationState, open: OpenColumns): boolean => !(open[state] ?? isOpenEscalation(state));
/** ADR-0161 §6: a column known to be empty folds by itself, unless the agent opened it. It is still counted, so it opens again when an escalation arrives. */
const isEmpty = (state: EscalationState, open: OpenColumns, counts: Counts): boolean => open[state] === undefined && counts[state]?.count === 0;
/** A closed one is never counted, open or folded: its number has no bound. */
const isCounted = (state: EscalationState, open: OpenColumns): boolean => isOpenEscalation(state) && !isCollapsed(state, open);

/** The five columns of the board; one carries its count only while it is counted, never one kept from an earlier opening. */
function boardColumns(counts: Counts, open: OpenColumns): EscalationColumn[] {
  return ESCALATION_STATES.map((state) => {
    const counted = isCounted(state, open) ? counts[state] : undefined;
    return { status: { id: state }, state, archived: false, collapsed: isCollapsed(state, open) || isEmpty(state, open, counts), count: counted === undefined ? undefined : { count: counted.count, capped: counted.capped } };
  });
}

type Page<T> = { readonly items: readonly T[]; readonly nextCursor: string | null };

export interface EscalationBoardOptions<T> {
  readonly fetchPage: (state: string, cursor?: string, rows?: number) => Promise<Page<T>>;
  readonly fetchCounts: (states: readonly string[]) => Promise<ReadonlyArray<{ readonly state: string; readonly count: number; readonly capped: boolean }>>;
}

/**
 * The kanban board of the escalations (ADR-0129 §3, §4, ADR-0161 §6): the board of the inbox (`createColumnBoard`: a list per open column with its own page, the counts of the open columns, a folded column
 * that reads nothing until it is opened) over the five states, which no status of a product changes. The counts come keyed by state and the board reads them as it reads the ones of a status.
 */
export function createEscalationBoard<T extends { readonly id: string }>(options: EscalationBoardOptions<T>) {
  return createColumnBoard<T, EscalationColumn>({
    columnsOf: boardColumns,
    countedIds: (open) => ESCALATION_STATES.filter((state) => isCounted(state, open)),
    fetchPage: options.fetchPage,
    fetchCounts: async (ids) => (await options.fetchCounts(ids)).map((entry) => ({ statusId: entry.state, count: entry.count, capped: entry.capped })),
  });
}

export type EscalationBoard<T extends { readonly id: string }> = ReturnType<typeof createEscalationBoard<T>>;
