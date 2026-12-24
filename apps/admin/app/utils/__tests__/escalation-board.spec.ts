import { describe, expect, it, vi } from 'vitest';
import { createEscalationBoard } from '../escalation-board';

interface Card {
  readonly id: string;
}
const page = (ids: string[], nextCursor: string | null = null) => ({ items: ids.map((id) => ({ id })), nextCursor });
const count = (state: string, value: number, capped = false) => ({ state, count: value, capped });

function setup(options: { pages?: Record<string, ReturnType<typeof page>>; counts?: Array<ReturnType<typeof count>> } = {}) {
  const fetchPage = vi.fn((state: string, cursor?: string) => Promise.resolve(options.pages?.[`${state}${cursor === undefined ? '' : `@${cursor}`}`] ?? page([])));
  const fetchCounts = vi.fn((states: readonly string[]) => Promise.resolve((options.counts ?? []).filter((entry) => states.includes(entry.state))));
  const board = createEscalationBoard<Card>({ fetchPage, fetchCounts });
  return { board, fetchPage, fetchCounts };
}

// ADR-0129 §3, ADR-0161 §6: one fixed column per state, in the order of the lifecycle: each is a possible destination.
describe('the columns of the escalations board', () => {
  it('are the five states in the order of the lifecycle, the closed ones folded', () => {
    const { board } = setup();
    expect(board.columns.value.map((column) => column.status.id)).toEqual(['PENDING', 'IN_PROGRESS', 'AWAITING_INFORMATION', 'RESOLVED', 'RETURNED']);
    expect(board.columns.value.map((column) => column.collapsed)).toEqual([false, false, false, true, true]);
  });

  it('fold when they are known to be empty, with their count, unless the agent opened them', async () => {
    const { board } = setup({ counts: [count('PENDING', 2), count('IN_PROGRESS', 0), count('AWAITING_INFORMATION', 0)] });
    await board.start();
    expect(board.columns.value.map((column) => column.collapsed)).toEqual([false, true, true, true, true]);
    expect(board.columns.value[1]?.count).toEqual({ count: 0, capped: false });
    await board.toggle('IN_PROGRESS');
    expect(board.columns.value[1]?.collapsed).toBe(false);
  });
});

// ADR-0129 §4: each open column reads its own page and the counts of the open columns; a collapsed one reads nothing until it is opened.
describe('the loading of the escalations board', () => {
  it('reads one page per open column and one count request for the open ones, never the collapsed', async () => {
    const { board, fetchPage, fetchCounts } = setup({ pages: { PENDING: page(['e1', 'e2'], 'c2') }, counts: [count('PENDING', 2)] });
    await board.start();
    expect(fetchPage.mock.calls.map(([state]) => state).sort()).toEqual(['AWAITING_INFORMATION', 'IN_PROGRESS', 'PENDING']);
    expect(fetchCounts).toHaveBeenCalledTimes(1);
    expect(fetchCounts).toHaveBeenCalledWith(['PENDING', 'IN_PROGRESS', 'AWAITING_INFORMATION']);
    expect(board.list('PENDING')?.state.items.map((card) => card.id)).toEqual(['e1', 'e2']);
    expect(board.list('RESOLVED')).toBeUndefined();
    expect(board.columns.value[0]?.count).toEqual({ count: 2, capped: false });
    expect(board.columns.value[3]?.count).toBeUndefined();
  });

  it('adds the next page per column', async () => {
    const { board, fetchPage } = setup({ pages: { PENDING: page(['e1'], 'c2'), 'PENDING@c2': page(['e2']) } });
    await board.start();
    await board.loadMore('PENDING');
    expect(fetchPage).toHaveBeenCalledWith('PENDING', 'c2', undefined);
    expect(board.list('PENDING')?.state.items.map((card) => card.id)).toEqual(['e1', 'e2']);
    expect(board.list('IN_PROGRESS')?.state.items).toEqual([]);
  });

  // The closed ones grow without a bound: their number is never asked, folded or open.
  it('reads the page of a closed column when it is opened, and never its count', async () => {
    const { board, fetchPage, fetchCounts } = setup({ pages: { RESOLVED: page(['e5']) }, counts: [count('RESOLVED', 1000, true)] });
    await board.start();
    await board.toggle('RESOLVED');
    expect(fetchPage).toHaveBeenCalledWith('RESOLVED', undefined, undefined);
    expect(fetchCounts.mock.calls.every(([states]) => !states.includes('RESOLVED'))).toBe(true);
    expect(board.columns.value.find((column) => column.status.id === 'RESOLVED')).toMatchObject({ collapsed: false, count: undefined });
  });

  it('reads again the two columns of a move, and the counts', async () => {
    const { board, fetchPage, fetchCounts } = setup();
    await board.start();
    fetchPage.mockClear();
    fetchCounts.mockClear();
    await board.refreshColumns(['PENDING', 'RESOLVED']);
    expect(fetchPage.mock.calls.map(([state]) => state)).toEqual(['PENDING']);
    expect(fetchCounts).toHaveBeenCalledTimes(1);
  });
});
