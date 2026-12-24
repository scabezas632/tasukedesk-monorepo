import { describe, expect, it, vi } from 'vitest';
import { ref } from 'vue';
import type { Status } from '@tasuke/sdk';
import { createKanbanBoard } from '../kanban-board';

interface Card {
  readonly id: string;
}
const status = (id: string, category: Status['category'], archived = false): Status => ({ id, name: id, category, archived, syncRole: null });
const STATUSES: Status[] = [status('new', 'NEW'), status('open', 'OPEN'), status('old', 'OPEN', true), status('solved', 'SOLVED')];
const page = (ids: string[], nextCursor: string | null = null) => ({ items: ids.map((id) => ({ id })), nextCursor });
const count = (statusId: string, value: number, capped = false) => ({ statusId, count: value, capped });

function setup(options: { pages?: Record<string, ReturnType<typeof page>>; counts?: Array<ReturnType<typeof count>>; categories?: readonly Status['category'][]; statuses?: Status[] } = {}) {
  const fetchPage = vi.fn((statusId: string, cursor?: string) => Promise.resolve(options.pages?.[`${statusId}${cursor === undefined ? '' : `@${cursor}`}`] ?? page([])));
  const fetchCounts = vi.fn((statusIds: readonly string[]) => Promise.resolve((options.counts ?? []).filter((entry) => statusIds.includes(entry.statusId))));
  const board = createKanbanBoard<Card>({ statuses: () => options.statuses ?? STATUSES, categories: options.categories, fetchPage, fetchCounts });
  return { board, fetchPage, fetchCounts };
}
const shown = (board: ReturnType<typeof setup>['board']) => board.columns.value.map((column) => column.status.id);

describe('the kanban board', () => {
  it('reads one page per open column and one count request for the open columns and the archived statuses, never the collapsed ones', async () => {
    const { board, fetchPage, fetchCounts } = setup({ pages: { open: page(['t1', 't2'], 'c2') }, counts: [count('open', 2)] });
    await board.start();
    expect(fetchPage.mock.calls.map(([statusId]) => statusId).sort()).toEqual(['new', 'open']);
    expect(fetchCounts).toHaveBeenCalledTimes(1);
    expect(fetchCounts).toHaveBeenCalledWith(['new', 'open', 'old']);
    expect(board.list('open')?.state.items.map((card) => card.id)).toEqual(['t1', 't2']);
    expect(board.list('solved')).toBeUndefined();
    expect(board.columns.value.find((column) => column.status.id === 'open')?.count).toEqual({ count: 2, capped: false });
  });

  it('adds the column of an archived status that holds tickets, and reads its page', async () => {
    const { board, fetchPage } = setup({ counts: [count('old', 4)], pages: { old: page(['t9']) } });
    await board.start();
    expect(shown(board)).toEqual(['new', 'open', 'old', 'solved']);
    expect(fetchPage).toHaveBeenCalledWith('old', undefined, undefined);
    expect(board.list('old')?.state.items).toEqual([{ id: 't9' }]);
  });

  it('leaves out an archived status without tickets', async () => {
    const { board } = setup({ counts: [count('old', 0)] });
    await board.start();
    expect(shown(board)).toEqual(['new', 'open', 'solved']);
  });

  it('reads the page and the count of a collapsed column when it is opened, and keeps them when it is closed again', async () => {
    const { board, fetchPage, fetchCounts } = setup({ pages: { solved: page(['t5']) }, counts: [count('solved', 1500, true)] });
    await board.start();
    await board.toggle('solved');
    expect(fetchPage).toHaveBeenCalledWith('solved', undefined, undefined);
    expect(fetchCounts).toHaveBeenLastCalledWith(['new', 'open', 'old', 'solved']);
    expect(board.columns.value.find((column) => column.status.id === 'solved')).toMatchObject({ collapsed: false, count: { count: 1500, capped: true } });
    await board.toggle('solved');
    expect(board.columns.value.find((column) => column.status.id === 'solved')?.collapsed).toBe(true);
  });

  it('shows the count of a collapsed archived column, which every count request includes', async () => {
    const statuses = [...STATUSES, status('solved-old', 'SOLVED', true)];
    const { board, fetchPage, fetchCounts } = setup({ statuses, counts: [count('solved-old', 1000, true)] });
    await board.start();
    expect(fetchCounts).toHaveBeenCalledWith(['new', 'open', 'old', 'solved-old']);
    expect(board.columns.value.find((column) => column.status.id === 'solved-old')).toMatchObject({ collapsed: true, count: { count: 1000, capped: true } });
    expect(fetchPage).not.toHaveBeenCalledWith('solved-old', undefined, undefined);
  });

  it('hides the count of an active column collapsed again, and stops counting it', async () => {
    const { board, fetchCounts } = setup({ counts: [count('solved', 7)] });
    await board.start();
    await board.toggle('solved');
    await board.toggle('solved');
    expect(board.columns.value.find((column) => column.status.id === 'solved')).toMatchObject({ collapsed: true, count: undefined });
    await board.refresh();
    expect(fetchCounts).toHaveBeenLastCalledWith(['new', 'open', 'old']);
  });

  it('adds the next page of one column with its own cursor', async () => {
    const { board, fetchPage } = setup({ pages: { open: page(['t1'], 'c2'), 'open@c2': page(['t1', 't3']) } });
    await board.start();
    await board.loadMore('open');
    expect(fetchPage).toHaveBeenLastCalledWith('open', 'c2', undefined);
    expect(board.list('open')?.state.items.map((card) => card.id)).toEqual(['t1', 't3']);
    expect(board.list('open')?.state.hasMore).toBe(false);
  });

  it('refreshes the pages of the open columns and the counts', async () => {
    const { board, fetchPage, fetchCounts } = setup({ pages: { open: page(['t1']) } });
    await board.start();
    fetchPage.mockClear();
    fetchCounts.mockClear();
    await board.refresh();
    expect(fetchPage.mock.calls.map(([statusId]) => statusId).sort()).toEqual(['new', 'open']);
    expect(fetchCounts).toHaveBeenCalledTimes(1);
  });

  // ADR-0064 §4: after a move, the column it left and the one it reached are read again with the counts; the other columns wait for the next refresh.
  it('refreshes after a move only the pages of the given columns that are open, and the counts', async () => {
    const { board, fetchPage, fetchCounts } = setup({ pages: { new: page(['t1']), open: page([]) } });
    await board.start();
    fetchPage.mockClear();
    fetchCounts.mockClear();
    fetchPage.mockImplementation((statusId: string) => Promise.resolve(statusId === 'open' ? page(['t1']) : page([])));
    await board.refreshColumns(['new', 'open', 'solved']);
    expect(fetchPage.mock.calls.map(([statusId]) => statusId).sort()).toEqual(['new', 'open']); // solved is collapsed: nothing to read
    expect(fetchCounts).toHaveBeenCalledTimes(1);
    expect(board.list('new')?.state.items).toEqual([]);
    expect(board.list('open')?.state.items).toEqual([{ id: 't1' }]);
  });

  // A 30-second refresh in flight when the move ends read the columns before the move: the refresh after the move runs once that one ends, it is not dropped.
  it('reads a moved card in its new column even when the columns were being refreshed when the move ended', async () => {
    const { board, fetchPage } = setup({ pages: { new: page(['t1']), open: page([]) } });
    await board.start();
    let releasePoll: () => void = () => undefined;
    const held = new Promise<void>((resolve) => (releasePoll = resolve));
    fetchPage.mockImplementation(async (statusId: string) => {
      await held;
      return statusId === 'new' ? page(['t1']) : page([]); // the poll read the board before the move
    });
    const poll = board.refresh();
    fetchPage.mockImplementation((statusId: string) => Promise.resolve(statusId === 'open' ? page(['t1']) : page([])));
    const afterMove = board.refreshColumns(['new', 'open']);
    releasePoll();
    await Promise.all([poll, afterMove]);
    expect(board.list('new')?.state.items).toEqual([]);
    expect(board.list('open')?.state.items).toEqual([{ id: 't1' }]);
  });

  // A status added to the directory while the board is open is a new column: it reads its page and is counted without waiting for the next refresh.
  it('reads the page and the count of a column that a new status added', async () => {
    const statuses = ref<Status[]>([...STATUSES]);
    const fetchPage = vi.fn((statusId: string) => Promise.resolve(statusId === 'waiting' ? page(['t7']) : page([])));
    const fetchCounts = vi.fn((statusIds: readonly string[]) => Promise.resolve(statusIds.map((id) => count(id, id === 'waiting' ? 1 : 0))));
    const board = createKanbanBoard<Card>({ statuses: () => statuses.value, categories: undefined, fetchPage, fetchCounts });
    await board.start();
    fetchCounts.mockClear();
    await board.syncColumns(); // nothing new: nothing read
    expect(fetchCounts).not.toHaveBeenCalled();
    statuses.value = [...STATUSES, status('waiting', 'WAITING_CUSTOMER')];
    await board.syncColumns();
    expect(fetchPage).toHaveBeenCalledWith('waiting', undefined, undefined);
    expect(board.list('waiting')?.state.items).toEqual([{ id: 't7' }]);
    expect(fetchCounts).toHaveBeenCalledTimes(1);
    expect(board.columns.value.find((column) => column.status.id === 'waiting')?.count?.count).toBe(1);
  });

  // ADR-0159 §4: an empty column is a strip that is only counted. When its count says it has tickets it opens, and the page it read while empty is read again.
  describe('a column with no tickets', () => {
    const empties = () => {
      const pages: Record<string, string[]> = { new: ['t1'], open: [] };
      const fetchPage = vi.fn((statusId: string) => Promise.resolve(page(pages[statusId] ?? [])));
      const fetchCounts = vi.fn((statusIds: readonly string[]) => Promise.resolve(statusIds.map((id) => count(id, pages[id]?.length ?? 0))));
      const board = createKanbanBoard<Card>({ statuses: () => STATUSES, categories: undefined, fetchPage, fetchCounts });
      const folded = (id: string): boolean | undefined => board.columns.value.find((column) => column.status.id === id)?.collapsed;
      return { board, pages, fetchPage, folded };
    };

    it('folds, and its page is not read again until it has some', async () => {
      const { board, pages, fetchPage, folded } = empties();
      await board.start();
      expect([folded('new'), folded('open')]).toEqual([false, true]);
      fetchPage.mockClear();
      await board.refresh();
      expect(fetchPage.mock.calls.map(([statusId]) => statusId)).toEqual(['new']);
      pages.open = ['t2'];
      await board.refresh();
      expect(folded('open')).toBe(false);
      expect(board.list('open')?.state.items).toEqual([{ id: 't2' }]);
    });

    it('opens with the ticket moved to it, and the column that lost its last one folds', async () => {
      const { board, pages, folded } = empties();
      await board.start();
      pages.new = [];
      pages.open = ['t1'];
      await board.refreshColumns(['new', 'open']);
      expect([folded('new'), folded('open')]).toEqual([true, false]);
      expect(board.list('open')?.state.items).toEqual([{ id: 't1' }]);
    });

    it('stays open once the agent opened it, and goes back to following its count when they fold it empty', async () => {
      const { board, pages, folded } = empties();
      await board.start();
      await board.toggle('open');
      await board.refresh();
      expect(folded('open')).toBe(false);
      await board.toggle('open');
      expect(folded('open')).toBe(true);
      pages.open = ['t2'];
      await board.refresh();
      expect(folded('open')).toBe(false);
      await board.toggle('open'); // folded with tickets in it: it stays folded
      await board.refresh();
      expect(folded('open')).toBe(true);
    });
  });

  it('counts in requests of at most 50 statuses', async () => {
    const many = Array.from({ length: 60 }, (_, index) => status(`s${String(index).padStart(2, '0')}`, 'OPEN'));
    const fetchCounts = vi.fn((statusIds: readonly string[]) => Promise.resolve(statusIds.map((id) => count(id, 1))));
    const board = createKanbanBoard<Card>({ statuses: () => many, categories: undefined, fetchPage: () => Promise.resolve(page([])), fetchCounts });
    await board.start();
    expect(fetchCounts.mock.calls.map(([statusIds]) => statusIds.length)).toEqual([50, 10]);
    expect(board.columns.value.every((column) => column.count?.count === 1)).toBe(true);
  });

  it('says the counts could not be read, keeps the last ones, and clears it on the next success', async () => {
    const { board, fetchCounts } = setup({ counts: [count('open', 2)] });
    await board.start();
    fetchCounts.mockRejectedValueOnce(new Error('down'));
    await board.refresh();
    expect(board.state.countsFailed).toBe(true);
    expect(board.columns.value.find((column) => column.status.id === 'open')?.count?.count).toBe(2);
    await board.refresh();
    expect(board.state.countsFailed).toBe(false);
  });

  it('drops the answer of a count request that a newer one replaced', async () => {
    let release: (value: Array<ReturnType<typeof count>>) => void = () => undefined;
    const { board, fetchCounts } = setup();
    fetchCounts.mockImplementationOnce(() => new Promise((resolve) => (release = resolve)));
    const first = board.start();
    fetchCounts.mockResolvedValueOnce([count('open', 9)]);
    await board.refresh();
    release([count('open', 1)]);
    await first;
    expect(board.columns.value.find((column) => column.status.id === 'open')?.count?.count).toBe(9);
  });

  it('has only the columns of the filtered categories', async () => {
    const { board, fetchPage } = setup({ categories: ['SOLVED'] });
    await board.start();
    expect(shown(board)).toEqual(['solved']);
    expect(fetchPage).not.toHaveBeenCalled();
  });
});
