/** A column of the board as the keyboard sees it: its cards in the order they are shown, whether it is collapsed (its cards are not on screen) and whether it has more pages. */
export interface NavigableColumn {
  readonly statusId: string;
  readonly collapsed: boolean;
  readonly ids: readonly string[];
  readonly hasMore: boolean;
}

export type BoardStep = 'next' | 'previous' | 'left' | 'right';

/** The columns of the board, in order, with the cards their list holds. A column whose list was never read (a collapsed one) has no cards. */
export function navigableColumns(
  columns: readonly { readonly status: { readonly id: string }; readonly collapsed: boolean }[],
  list: (statusId: string) => { readonly state: { readonly items: readonly { readonly id: string }[]; readonly hasMore: boolean } } | undefined,
): NavigableColumn[] {
  return columns.map((column) => {
    const state = list(column.status.id)?.state;
    return { statusId: column.status.id, collapsed: column.collapsed, ids: state?.items.map((item) => item.id) ?? [], hasMore: state?.hasMore ?? false };
  });
}

/** The columns whose cards are on screen and that have some: the only ones the keyboard can land in. */
const walkable = (column: NavigableColumn): boolean => !column.collapsed && column.ids.length > 0;

/** Where a card is: its column among `columns` and its place in it; none for a card that is not on screen. */
function locate(columns: readonly NavigableColumn[], current: string | undefined): { readonly column: number; readonly index: number } | undefined {
  if (current === undefined) return undefined;
  for (const [column, candidate] of columns.entries()) {
    if (candidate.collapsed) continue;
    const index = candidate.ids.indexOf(current);
    if (index !== -1) return { column, index };
  }
  return undefined;
}

/**
 * The card the keyboard goes to from the active one (ADR-0064 §7): j/k (`next`/`previous`) the one below or above in the same column, h/l (`left`/`right`) the first card of the
 * nearest expanded column with cards on that side, skipping collapsed and empty ones. Nothing wraps: at an end there is none. With no active card on screen, the first card of the board.
 */
export function kanbanNeighbour(columns: readonly NavigableColumn[], current: string | undefined, step: BoardStep): string | undefined {
  const at = locate(columns, current);
  if (at === undefined) return columns.find(walkable)?.ids[0];
  if (step === 'next' || step === 'previous') return columns[at.column]?.ids[at.index + (step === 'next' ? 1 : -1)];
  const side = step === 'right' ? columns.slice(at.column + 1) : columns.slice(0, at.column).reverse();
  return side.find(walkable)?.ids[0];
}

/** Whether the detail's previous/next can move from the active card: inside its column, and forward past its last loaded card when the column has more pages. */
export function kanbanCanStep(columns: readonly NavigableColumn[], current: string | undefined, direction: 'next' | 'previous'): boolean {
  const at = locate(columns, current);
  const column = at === undefined ? undefined : columns[at.column];
  if (at === undefined || column === undefined) return false;
  return direction === 'previous' ? at.index > 0 : at.index < column.ids.length - 1 || column.hasMore;
}

/**
 * The card the detail opens with previous/next on the board: the neighbour in the column. On the last loaded card of the column, "next" is on its following page: it is loaded first
 * (`loadMore` of that column, which does nothing without a next page) and the columns are read again after. A page that cannot be loaded leaves the agent where they are: no target.
 */
export async function kanbanStepTarget(
  direction: 'next' | 'previous',
  columns: () => readonly NavigableColumn[],
  current: string | undefined,
  loadMore: (statusId: string) => Promise<void>,
): Promise<string | undefined> {
  const at = locate(columns(), current);
  const column = at === undefined ? undefined : columns()[at.column];
  if (at === undefined || column === undefined) return undefined;
  if (direction === 'next' && at.index === column.ids.length - 1) {
    if (!column.hasMore) return undefined;
    try {
      await loadMore(column.statusId);
    } catch {
      return undefined;
    }
    // The card may have left its column while the page loaded; the neighbour of a card that is gone would be the first of the board.
    if (locate(columns(), current) === undefined) return undefined;
  }
  const target = kanbanNeighbour(columns(), current, direction);
  return target === current ? undefined : target;
}
