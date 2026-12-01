import { describe, expect, it, vi } from 'vitest';
import { columnStates, createEscalationBoard, queueStateOf } from '../escalation-board';

interface Card {
  readonly id: string;
}
const page = (ids: string[], nextCursor: string | null = null) => ({ items: ids.map((id) => ({ id })), nextCursor });
const count = (state: string, value: number, capped = false) => ({ state, count: value, capped });

function setup(options: { states?: Parameters<typeof columnStates>[0]; pages?: Record<string, ReturnType<typeof page>>; counts?: Array<ReturnType<typeof count>> } = {}) {
  const fetchPage = vi.fn((state: string, cursor?: string) => Promise.resolve(options.pages?.[`${state}${cursor === undefined ? '' : `@${cursor}`}`] ?? page([])));
  const fetchCounts = vi.fn((states: readonly string[]) => Promise.resolve((options.counts ?? []).filter((entry) => states.includes(entry.state))));
  const board = createEscalationBoard<Card>({ filter: () => options.states ?? '', fetchPage, fetchCounts });
  return { board, fetchPage, fetchCounts };
}
const shown = (board: ReturnType<typeof setup>['board']) => board.columns.value.map((column) => column.status.id);

// ADR-0129 §3: one fixed column per state, in the order of the lifecycle; the state filter limits them.
describe('the columns of the escalations board', () => {
  it('are the five states in the order of the lifecycle, the closed ones collapsed', () => {
    const { board } = setup();
    expect(shown(board)).toEqual(['PENDING', 'IN_PROGRESS', 'AWAITING_INFORMATION', 'RESOLVED', 'RETURNED']);
    expect(board.columns.value.map((column) => column.collapsed)).toEqual([false, false, false, true, true]);
  });

  it('are limited by the state filter: the open ones, the closed ones or one state', () => {
    expect(columnStates('open')).toEqual(['PENDING', 'IN_PROGRESS', 'AWAITING_INFORMATION']);
    expect(columnStates('closed')).toEqual(['RESOLVED', 'RETURNED']);
    expect(columnStates('IN_PROGRESS')).toEqual(['IN_PROGRESS']);
    expect(columnStates('')).toHaveLength(5);
    expect(columnStates('nonsense')).toHaveLength(5);
  });

  it('are the ones of the filter on the board', () => {
    expect(shown(setup({ states: 'closed' }).board)).toEqual(['RESOLVED', 'RETURNED']);
  });

  it('start open when the filter leaves only closed columns, and can still be collapsed', async () => {
    for (const filter of ['closed', 'RESOLVED', 'RETURNED']) expect(setup({ states: filter }).board.columns.value.every((column) => !column.collapsed)).toBe(true);
    const { board, fetchPage } = setup({ states: 'closed' });
    await board.start();
    expect(fetchPage.mock.calls.map(([state]) => state).sort()).toEqual(['RESOLVED', 'RETURNED']);
    await board.toggle('RESOLVED');
    expect(board.columns.value.map((column) => column.collapsed)).toEqual([true, false]);
  });

  it('keep a state of the queue filter only when its select offers it', () => {
    expect(queueStateOf('open')).toBe('open');
    expect(queueStateOf('RESOLVED')).toBe('RESOLVED');
    expect(queueStateOf('closed')).toBe('');
    expect(queueStateOf('')).toBe('');
    expect(queueStateOf('nonsense')).toBe('');
    expect(queueStateOf(undefined)).toBe('');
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

  it('adds «Ver más» per column', async () => {
    const { board, fetchPage } = setup({ pages: { PENDING: page(['e1'], 'c2'), 'PENDING@c2': page(['e2']) } });
    await board.start();
    await board.loadMore('PENDING');
    expect(fetchPage).toHaveBeenCalledWith('PENDING', 'c2');
    expect(board.list('PENDING')?.state.items.map((card) => card.id)).toEqual(['e1', 'e2']);
    expect(board.list('IN_PROGRESS')?.state.items).toEqual([]);
  });

  it('reads the page and the count of a collapsed column when it is opened, «1000+» when the API stopped counting', async () => {
    const { board, fetchPage, fetchCounts } = setup({ pages: { RESOLVED: page(['e5']) }, counts: [count('RESOLVED', 1000, true)] });
    await board.start();
    await board.toggle('RESOLVED');
    expect(fetchPage).toHaveBeenCalledWith('RESOLVED', undefined);
    expect(fetchCounts).toHaveBeenLastCalledWith(['PENDING', 'IN_PROGRESS', 'AWAITING_INFORMATION', 'RESOLVED']);
    expect(board.columns.value.find((column) => column.status.id === 'RESOLVED')).toMatchObject({ collapsed: false, count: { count: 1000, capped: true } });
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
