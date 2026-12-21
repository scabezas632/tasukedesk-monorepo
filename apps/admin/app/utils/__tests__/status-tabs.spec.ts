import { describe, expect, it } from 'vitest';
import { STATUS_TABS, countOfTab, isCountedTab, tabCategories, tabOf } from '../status-tabs';

const STATUSES = [
  { id: 's-new', category: 'NEW' as const },
  { id: 's-open', category: 'OPEN' as const },
  { id: 's-info', category: 'OPEN' as const },
  { id: 's-hold', category: 'ON_HOLD' as const },
  { id: 's-solved', category: 'SOLVED' as const },
];
const counted = (statusId: string, count: number, capped = false) => ({ [statusId]: { statusId, count, capped } });

describe('the status tabs of the table (ADR-0159 §2)', () => {
  it('are «Activos» and one per category, in the order a ticket travels', () => {
    expect(STATUS_TABS).toEqual(['ACTIVE', 'NEW', 'OPEN', 'WAITING_CUSTOMER', 'ON_HOLD', 'SOLVED', 'CLOSED']);
    expect(tabCategories('ACTIVE')).toEqual(['NEW', 'OPEN', 'WAITING_CUSTOMER', 'ON_HOLD']);
    expect(tabCategories('SOLVED')).toEqual(['SOLVED']);
  });

  it.each([
    ['the four open categories, in any order', ['ON_HOLD', 'NEW', 'WAITING_CUSTOMER', 'OPEN'] as const, 'ACTIVE'],
    ['one category', ['CLOSED'] as const, 'CLOSED'],
    ['two categories', ['NEW', 'OPEN'] as const, undefined],
    ['every status', undefined, undefined],
  ])('marks the tab of %s', (_, statuses, tab) => {
    expect(tabOf(statuses)).toBe(tab);
  });

  it('count every tab but «Resuelto» and «Cerrado», which grow without a bound', () => {
    expect(STATUS_TABS.filter(isCountedTab)).toEqual(['ACTIVE', 'NEW', 'OPEN', 'WAITING_CUSTOMER', 'ON_HOLD']);
  });

  it('add up the counts of their statuses, and stay capped when one of them is', () => {
    const counts = { ...counted('s-new', 2), ...counted('s-open', 3), ...counted('s-info', 4), ...counted('s-hold', 0) };
    expect(countOfTab('ACTIVE', STATUSES, counts)).toEqual({ count: 9, capped: false });
    expect(countOfTab('OPEN', STATUSES, counts)).toEqual({ count: 7, capped: false });
    expect(countOfTab('WAITING_CUSTOMER', STATUSES, counts)).toEqual({ count: 0, capped: false }); // the product has no status of it
    expect(countOfTab('OPEN', STATUSES, { ...counts, ...counted('s-open', 1000, true) })).toEqual({ count: 1004, capped: true }); // «1004+»: at least that many
    expect(countOfTab('SOLVED', STATUSES, counts)).toBeUndefined();
  });

  it('say no number while one of their statuses is not counted yet', () => {
    expect(countOfTab('OPEN', STATUSES, counted('s-open', 3))).toBeUndefined();
  });
});
