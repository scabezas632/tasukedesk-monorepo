import { describe, expect, it } from 'vitest';
import type { StatusPlace } from '../ports/status-board.directory.js';
import { assigneeGroupsOf, customFieldSortValueOf, statusGroupsOf } from '../ticket-column-order.js';

const place = (statusId: string, category: StatusPlace['category'], name: string, archived = false, productId = 'p1'): StatusPlace => ({ statusId, productId, category, name, archived });

describe('the order of statuses and agents of the list (ADR-0161 §5)', () => {
  const places = [place('s-solved', 'SOLVED', 'Resuelto'), place('s-open-b', 'OPEN', 'Beta'), place('s-new', 'NEW', 'Nuevo'), place('s-open-old', 'OPEN', 'Antiguo', true), place('s-open-a', 'OPEN', 'álamo')];

  it('puts the statuses in the order of the board: the category in the order a ticket travels, the active ones by name, then the archived ones', () => {
    expect(statusGroupsOf(places, { direction: 'asc' })).toEqual(['s-new', 's-open-a', 's-open-b', 's-open-old', 's-solved']);
  });

  it('turns the whole list around for desc, and keeps only the categories asked', () => {
    expect(statusGroupsOf(places, { direction: 'desc' })).toEqual(['s-solved', 's-open-old', 's-open-b', 's-open-a', 's-new']);
    expect(statusGroupsOf(places, { direction: 'asc', categories: ['OPEN'] })).toEqual(['s-open-a', 's-open-b', 's-open-old']);
  });

  it('with several products orders by category first, then name, then id', () => {
    const many = [place('s2', 'OPEN', 'Abierto', false, 'p2'), place('s1', 'OPEN', 'Abierto', false, 'p1'), place('s0', 'NEW', 'Zeta', false, 'p2')];
    expect(statusGroupsOf(many, { direction: 'asc' })).toEqual(['s0', 's1', 's2']);
  });

  it('orders agents by name ignoring case and accents, an unnamed one after the named ones, the id breaking a tie', () => {
    const names = new Map([['a1', 'Zoe'], ['a2', 'álvaro'], ['a3', 'alvaro']]);
    expect(assigneeGroupsOf(['a1', 'a9', 'a2', 'a3', 'a8'], names, 'asc')).toEqual(['a2', 'a3', 'a1', 'a8', 'a9']);
    expect(assigneeGroupsOf(['a1', 'a9', 'a2', 'a3', 'a8'], names, 'desc')).toEqual(['a1', 'a3', 'a2', 'a9', 'a8']);
  });

  it('reads the value a ticket is ordered by in a custom field, null for no value', () => {
    const v = (data: string | number | boolean | string[]) => [{ fieldId: 'f', key: 'k', fill: 'MANUAL' as const, value: data }];
    const f = (type: Parameters<typeof customFieldSortValueOf>[0]['type'], options: string[] = []) => ({ fieldId: 'f', type, options });
    expect(customFieldSortValueOf(f('NUMBER'), v(3))).toBe(3);
    expect(customFieldSortValueOf(f('NUMBER'), v('3'))).toBeNull();
    expect(customFieldSortValueOf(f('TEXT'), v(''))).toBeNull();
    expect(customFieldSortValueOf(f('CHECKBOX'), v(false))).toBe(0);
    expect(customFieldSortValueOf(f('SELECT', ['a', 'b']), v('b'))).toBe(1);
    expect(customFieldSortValueOf(f('SELECT', ['a', 'b']), v('zz'))).toBe(2);
    expect(customFieldSortValueOf(f('MULTI_SELECT', ['a', 'b']), v(['b', 'a']))).toBe(0);
    expect(customFieldSortValueOf(f('MULTI_SELECT', ['a', 'b']), v([]))).toBeNull();
    expect(customFieldSortValueOf(f('FILE'), v(['x']))).toBe(1);
    expect(customFieldSortValueOf(f('FILE'), v([]))).toBeNull();
    expect(customFieldSortValueOf(f('NUMBER'), [])).toBeNull();
  });
});
