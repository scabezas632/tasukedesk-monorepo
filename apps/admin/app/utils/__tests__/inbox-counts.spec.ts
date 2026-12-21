import { describe, expect, it, vi } from 'vitest';
import { countedFilters, createInboxCounts } from '../inbox-counts';
import type { CountedList } from '../inbox-counts';

const STATUSES = [
  { id: 's-new', category: 'NEW' as const },
  { id: 's-open', category: 'OPEN' as const },
  { id: 's-solved', category: 'SOLVED' as const },
];
const answer = (ids: readonly string[], count: number) => ids.map((statusId) => ({ statusId, count, capped: false }));

function counts(options: { categories?: readonly ('NEW' | 'OPEN' | 'SOLVED')[]; withTabs?: boolean; statuses?: typeof STATUSES } = {}) {
  const fetchCounts = vi.fn((list: CountedList, ids: readonly string[]) => Promise.resolve(answer(ids, list === 'tabs' ? 5 : list === 'breached' ? 2 : 1)));
  return { fetchCounts, store: createInboxCounts({ statuses: () => options.statuses ?? STATUSES, categories: options.categories, withTabs: options.withTabs ?? true, fetchCounts }) };
}

describe('the counts of the inbox (ADR-0159 §1, §2)', () => {
  it('keep the filters on screen but the statuses, and each SLA count puts its own in the place of the one on', () => {
    const filters = { sort: 'triage', statuses: ['NEW'], priorities: ['URGENT'], breached: true } as const;
    expect(countedFilters(filters, 'tabs')).toEqual({ sort: 'triage', priorities: ['URGENT'], breached: true });
    expect(countedFilters(filters, 'breached')).toEqual({ sort: 'triage', priorities: ['URGENT'], breached: true });
    expect(countedFilters(filters, 'atRisk')).toEqual({ sort: 'triage', priorities: ['URGENT'], atRisk: true });
  });

  it('ask for the open statuses of the tabs, and for the breached and at-risk tickets of the statuses on screen', async () => {
    const { fetchCounts, store } = counts({ categories: ['NEW', 'OPEN'] });
    await store.refresh();
    expect(fetchCounts.mock.calls).toEqual([
      ['tabs', ['s-new', 's-open']],
      ['breached', ['s-new', 's-open']],
      ['atRisk', ['s-new', 's-open']],
    ]);
    expect(store.tab('ACTIVE')).toEqual({ count: 10, capped: false });
    expect(store.tab('SOLVED')).toBeUndefined();
    expect(store.breached.value).toEqual({ count: 4, capped: false });
    expect(store.atRisk.value).toEqual({ count: 2, capped: false });
    expect(store.breachedOf('s-new')).toMatchObject({ count: 2, capped: false });
  });

  it('count the statuses on screen only, every one when none is chosen, and no tab where there are none', async () => {
    const solved = counts({ categories: ['SOLVED'], withTabs: false });
    await solved.store.refresh();
    expect(solved.fetchCounts.mock.calls).toEqual([
      ['breached', ['s-solved']],
      ['atRisk', ['s-solved']],
    ]);
    const all = counts();
    await all.store.refresh();
    expect(all.fetchCounts).toHaveBeenCalledWith('breached', ['s-new', 's-open', 's-solved']);
  });

  it('say nothing before the first answer, and keep the last numbers when a refresh fails', async () => {
    const { fetchCounts, store } = counts({ categories: ['NEW'] });
    expect(store.breached.value).toBeUndefined();
    await store.refresh();
    fetchCounts.mockRejectedValue(new Error('down'));
    await store.refresh();
    expect(store.breached.value).toEqual({ count: 2, capped: false });
    expect(store.tab('NEW')).toEqual({ count: 5, capped: false });
  });

  it('drop the answer of a refresh that a newer one replaced', async () => {
    const { fetchCounts, store } = counts({ categories: ['NEW'], withTabs: false });
    let late: (value: ReturnType<typeof answer>) => void = () => undefined;
    fetchCounts.mockImplementationOnce(() => new Promise((resolve) => (late = resolve)));
    const first = store.refresh();
    await store.refresh();
    late(answer(['s-new'], 99));
    await first;
    expect(store.breached.value).toEqual({ count: 2, capped: false });
  });

  it('split the statuses in requests of at most 50, and ask nothing without statuses', async () => {
    const many = Array.from({ length: 60 }, (_, i) => ({ id: `s-${i}`, category: 'OPEN' as const }));
    const { fetchCounts, store } = counts({ statuses: many, withTabs: false });
    await store.refresh();
    expect(fetchCounts.mock.calls.filter(([list]) => list === 'breached').map(([, ids]) => ids.length)).toEqual([50, 10]);
    expect(store.breached.value).toEqual({ count: 120, capped: false });
    const none = counts({ statuses: [] });
    await none.store.refresh();
    expect(none.fetchCounts).not.toHaveBeenCalled();
  });
});
