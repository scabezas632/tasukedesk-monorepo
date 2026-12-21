import { describe, expect, it, vi } from 'vitest';
import { createEscalationCounts } from '../escalation-counts';
import type { EscalationCountedList } from '../escalation-counts';

const count = (state: string, value: number, capped = false) => ({ state, count: value, capped });
const NUMBERS: Record<EscalationCountedList, ReturnType<typeof count>[]> = {
  tabs: [count('PENDING', 3), count('IN_PROGRESS', 2), count('AWAITING_INFORMATION', 1)],
  breached: [count('PENDING', 1), count('IN_PROGRESS', 1), count('AWAITING_INFORMATION', 0)],
  atRisk: [count('PENDING', 2), count('IN_PROGRESS', 0), count('AWAITING_INFORMATION', 0)],
};
const reader = () => vi.fn((list: EscalationCountedList, states: readonly string[]) => Promise.resolve(NUMBERS[list].filter((entry) => states.includes(entry.state))));

// ADR-0161 §3, §4: the numbers of the tabs and of «Vencidas» and «En riesgo».
describe('the counts of an escalation screen', () => {
  it('add up the open states for «Abiertas», and give none to a closed one', async () => {
    const counts = createEscalationCounts({ state: 'open', withTabs: true, fetchCounts: reader() });
    expect(counts.tab('open')).toBeUndefined();
    await counts.refresh();
    expect(counts.tab('open')).toEqual({ count: 6, capped: false });
    expect(counts.tab('PENDING')).toEqual({ count: 3, capped: false });
    expect(counts.tab('RESOLVED')).toBeUndefined();
    expect(counts.breached.value).toEqual({ count: 2, capped: false });
    expect(counts.atRisk.value).toEqual({ count: 2, capped: false });
  });

  it('count the late ones among the states on screen only', async () => {
    const fetchCounts = reader();
    const counts = createEscalationCounts({ state: 'PENDING', withTabs: true, fetchCounts });
    await counts.refresh();
    expect(counts.breached.value).toEqual({ count: 1, capped: false });
    expect(fetchCounts.mock.calls).toEqual([
      ['tabs', ['PENDING', 'IN_PROGRESS', 'AWAITING_INFORMATION']],
      ['breached', ['PENDING']],
      ['atRisk', ['PENDING']],
    ]);
  });

  it('ask nothing about the late ones over a closed tab, where no clock runs', async () => {
    const fetchCounts = reader();
    const counts = createEscalationCounts({ state: 'RESOLVED', withTabs: true, fetchCounts });
    await counts.refresh();
    expect(fetchCounts.mock.calls.map(([list]) => list)).toEqual(['tabs']);
    expect(counts.breached.value).toBeUndefined();
  });

  it('give each column of the board its breached ones, and count no tab there', async () => {
    const fetchCounts = reader();
    const counts = createEscalationCounts({ state: 'open', withTabs: false, fetchCounts });
    await counts.refresh();
    expect(fetchCounts.mock.calls.map(([list]) => list)).toEqual(['breached', 'atRisk']);
    expect(counts.breachedOf('IN_PROGRESS')).toMatchObject({ count: 1, capped: false });
    expect(counts.breachedOf('RESOLVED')).toBeUndefined();
  });

  it('say so when one of what they add up stopped counting', async () => {
    const counts = createEscalationCounts({ state: 'open', withTabs: true, fetchCounts: (list) => Promise.resolve(list === 'tabs' ? [count('PENDING', 1000, true), count('IN_PROGRESS', 2), count('AWAITING_INFORMATION', 0)] : []) });
    await counts.refresh();
    expect(counts.tab('open')).toEqual({ count: 1002, capped: true });
  });

  it('keep the last numbers when they cannot be read, and drop the answer a newer refresh replaced', async () => {
    const answers: Array<(value: ReturnType<typeof count>[]) => void> = [];
    const fetchCounts = vi.fn((list: EscalationCountedList) => (list === 'tabs' ? new Promise<ReturnType<typeof count>[]>((resolve) => answers.push(resolve)) : Promise.resolve([])));
    const counts = createEscalationCounts({ state: 'RESOLVED', withTabs: true, fetchCounts });
    const [older, newer] = [counts.refresh(), counts.refresh()];
    answers[1]!([count('PENDING', 5)]);
    answers[0]!([count('PENDING', 9)]);
    await Promise.all([older, newer]);
    expect(counts.tab('PENDING')?.count).toBe(5);
    fetchCounts.mockRejectedValueOnce(new Error('offline'));
    await counts.refresh();
    expect(counts.tab('PENDING')?.count).toBe(5);
  });
});
