import { describe, expect, it, vi } from 'vitest';
import { kanbanCanStep, kanbanNeighbour, kanbanStepTarget, navigableColumns } from '../kanban-navigation';
import type { NavigableColumn } from '../kanban-navigation';

/**
 * ADR-0064 §7: the keyboard on the board. j/k move inside the column of the card, without wrapping; h/l go to the first card of the nearest expanded column with cards on that side,
 * skipping collapsed and empty ones. The detail's previous/next follow the column too, and load its next page at its last loaded card.
 */
const column = (statusId: string, ids: string[], extra: Partial<NavigableColumn> = {}): NavigableColumn => ({ statusId, collapsed: false, ids, hasMore: false, ...extra });

const BOARD: NavigableColumn[] = [
  column('new', ['a1', 'a2', 'a3']),
  column('empty', []),
  column('open', ['b1', 'b2']),
  column('done', ['c1'], { collapsed: true }),
  column('wait', ['d1', 'd2']),
];

describe('the card next to the active one on the board', () => {
  it('is the one below or above in the same column, with j/k and the arrows', () => {
    expect(kanbanNeighbour(BOARD, 'a1', 'next')).toBe('a2');
    expect(kanbanNeighbour(BOARD, 'a2', 'previous')).toBe('a1');
    expect(kanbanNeighbour(BOARD, 'b1', 'next')).toBe('b2');
  });

  it('is none past the ends of the column: it does not wrap, nor jump to another column', () => {
    expect(kanbanNeighbour(BOARD, 'a3', 'next')).toBeUndefined();
    expect(kanbanNeighbour(BOARD, 'a1', 'previous')).toBeUndefined();
    expect(kanbanNeighbour(BOARD, 'b2', 'next')).toBeUndefined();
  });

  it('is the first card of the nearest expanded column with cards to that side, skipping empty and collapsed columns', () => {
    expect(kanbanNeighbour(BOARD, 'a2', 'right')).toBe('b1');
    expect(kanbanNeighbour(BOARD, 'b2', 'right')).toBe('d1');
    expect(kanbanNeighbour(BOARD, 'd2', 'left')).toBe('b1');
    expect(kanbanNeighbour(BOARD, 'b1', 'left')).toBe('a1');
  });

  it('is none when no column with cards is left on that side', () => {
    expect(kanbanNeighbour(BOARD, 'a1', 'left')).toBeUndefined();
    expect(kanbanNeighbour(BOARD, 'd1', 'right')).toBeUndefined();
  });

  it('is the first card of the board when nothing is active, or the active card is not on it (or sits in a collapsed column)', () => {
    for (const action of ['next', 'previous', 'left', 'right'] as const) {
      expect(kanbanNeighbour(BOARD, undefined, action)).toBe('a1');
      expect(kanbanNeighbour(BOARD, 'gone', action)).toBe('a1');
      expect(kanbanNeighbour(BOARD, 'c1', action)).toBe('a1');
    }
    expect(kanbanNeighbour([column('new', []), column('done', ['c1'], { collapsed: true })], undefined, 'next')).toBeUndefined();
  });
});

describe('the previous and next buttons of the detail on the board', () => {
  const PAGED: NavigableColumn[] = [column('new', ['a1', 'a2'], { hasMore: true }), column('open', ['b1', 'b2'])];

  it('can go back except on the first card of the column, and forward except on its last when the column has no more', () => {
    expect([kanbanCanStep(PAGED, 'a1', 'previous'), kanbanCanStep(PAGED, 'a2', 'previous')]).toEqual([false, true]);
    expect([kanbanCanStep(PAGED, 'a2', 'next'), kanbanCanStep(PAGED, 'b1', 'next'), kanbanCanStep(PAGED, 'b2', 'next')]).toEqual([true, true, false]);
    expect([kanbanCanStep(PAGED, 'gone', 'next'), kanbanCanStep(PAGED, undefined, 'previous')]).toEqual([false, false]);
  });

  it('goes to the next card of the column, and at its last loaded card loads the next page of that column first', async () => {
    let columns = PAGED;
    const loadMore = vi.fn((statusId: string) => {
      columns = [column(statusId, ['a1', 'a2', 'a3']), PAGED[1]!];
      return Promise.resolve();
    });
    expect(await kanbanStepTarget('next', () => columns, 'a1', loadMore)).toBe('a2');
    expect(loadMore).not.toHaveBeenCalled();
    expect(await kanbanStepTarget('next', () => columns, 'a2', loadMore)).toBe('a3');
    expect(loadMore).toHaveBeenCalledWith('new');
  });

  it('stays where it is at the ends of the column, and when the next page cannot be read', async () => {
    const loadMore = vi.fn(() => Promise.resolve());
    expect(await kanbanStepTarget('previous', () => PAGED, 'b1', loadMore)).toBeUndefined();
    expect(await kanbanStepTarget('next', () => PAGED, 'b2', loadMore)).toBeUndefined();
    expect(await kanbanStepTarget('next', () => PAGED, 'a2', loadMore)).toBeUndefined();
    expect(loadMore).toHaveBeenCalledTimes(1);
    expect(await kanbanStepTarget('previous', () => PAGED, 'b2', loadMore)).toBe('b1');
  });

  it('stays where it is when the open card left its column while the next page loaded', async () => {
    let columns = PAGED;
    const loadMore = vi.fn(() => {
      columns = [column('new', ['a1', 'a3']), column('open', ['a2', 'b1', 'b2'], { collapsed: true })];
      return Promise.resolve();
    });
    expect(await kanbanStepTarget('next', () => columns, 'a2', loadMore)).toBeUndefined();
  });

  it('stays where it is when the next page fails, without passing the failure on', async () => {
    const loadMore = vi.fn(() => Promise.reject(new Error('offline')));
    await expect(kanbanStepTarget('next', () => PAGED, 'a2', loadMore)).resolves.toBeUndefined();
  });
});

describe('the columns the keyboard walks', () => {
  it('are the columns of the board in order, with the cards their list holds and whether it has more; a column never read has no cards', () => {
    const lists: Record<string, { state: { items: { id: string }[]; hasMore: boolean } }> = {
      new: { state: { items: [{ id: 'a1' }, { id: 'a2' }], hasMore: true } },
    };
    const columns = navigableColumns([{ status: { id: 'new' }, collapsed: false }, { status: { id: 'done' }, collapsed: true }], (statusId) => lists[statusId]);
    expect(columns).toEqual([
      { statusId: 'new', collapsed: false, ids: ['a1', 'a2'], hasMore: true },
      { statusId: 'done', collapsed: true, ids: [], hasMore: false },
    ]);
  });
});
