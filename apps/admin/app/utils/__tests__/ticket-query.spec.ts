import { describe, expect, it } from 'vitest';
import { DEFAULT_FILTERS, filtersFromRoute, filtersToRoute, hasFilters, listParams, normalizeNumber } from '../ticket-query';

const ID = '0d5f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a6b';

describe('the filters of the inbox in the address', () => {
  it('reads what the address says, and the defaults when it says nothing', () => {
    // The inbox opens by triage (a user decision of 2026-10-08): by priority and, within each, the ticket that has waited longest first.
    expect(DEFAULT_FILTERS).toEqual({ sort: 'triage' });
    expect(filtersFromRoute({})).toEqual(DEFAULT_FILTERS);
    expect(filtersFromRoute({ sort: 'triage' })).toEqual(DEFAULT_FILTERS);
    expect(filtersFromRoute({ sort: 'newest' })).toEqual({ sort: 'newest' });
    expect(filtersFromRoute({ status: 'OPEN', assignee: 'me', priority: 'URGENT', topic: ID, team: ID, sort: 'priority', q: 'IBU-1042' })).toEqual({
      status: 'OPEN',
      assignee: 'me',
      priority: 'URGENT',
      topicId: ID,
      teamId: ID,
      sort: 'priority',
      number: 'IBU-1042',
    });
  });

  // ADR-0032 (updated): the history of one customer, opened from a ticket. The address carries the id the agent already sees, never an address or a name.
  it('reads the customer of the history from the address, writes it back and counts it as a filter', () => {
    expect(filtersFromRoute({ customer: ID })).toEqual({ ...DEFAULT_FILTERS, contactId: ID });
    expect(filtersToRoute({ ...DEFAULT_FILTERS, contactId: ID })).toEqual({ customer: ID });
    expect(hasFilters({ ...DEFAULT_FILTERS, contactId: ID })).toBe(true);
    expect(filtersFromRoute({ customer: 'jane@acme.test' })).toEqual(DEFAULT_FILTERS);
  });

  // ADR-0058 §4: «Vencidos» is a filter like the others, kept in the address (it names no person) and sent to the API as `breached=true`.
  it('reads the breached filter from the address, writes it back, counts it and sends it to the API', () => {
    expect(filtersFromRoute({ breached: 'true' })).toEqual({ ...DEFAULT_FILTERS, breached: true });
    expect(filtersFromRoute({ breached: 'yes' })).toEqual(DEFAULT_FILTERS);
    expect(filtersToRoute({ ...DEFAULT_FILTERS, breached: true })).toEqual({ breached: 'true' });
    expect(hasFilters({ ...DEFAULT_FILTERS, breached: true })).toBe(true);
    expect(listParams('inbox', { ...DEFAULT_FILTERS, breached: true }, ID)).toMatchObject({ breached: 'true', sort: 'triage' });
    expect(listParams('inbox', DEFAULT_FILTERS, ID)).not.toHaveProperty('breached');
  });

  it('drops «Vencidos» on the discarded list, where no clock runs, from the filters and from the query', () => {
    expect(filtersFromRoute({ breached: 'true', status: 'OPEN' }, 'discarded')).toEqual({ ...DEFAULT_FILTERS, status: 'OPEN' });
    expect(filtersFromRoute({ breached: 'true' }, 'inbox')).toEqual({ ...DEFAULT_FILTERS, breached: true });
    expect(listParams('discarded', { ...DEFAULT_FILTERS, breached: true }, ID)).not.toHaveProperty('breached');
  });

  it('ignores a value it does not know instead of passing it on', () => {
    expect(filtersFromRoute({ status: 'DONE', priority: 'MEGA', sort: 'random', assignee: 'someone', topic: 'x', q: '<script>' })).toEqual(DEFAULT_FILTERS);
    expect(filtersFromRoute({ status: ['OPEN', 'NEW'] })).toEqual(DEFAULT_FILTERS);
  });

  it('writes only what differs from the defaults, so the address stays short and the inbox has one address', () => {
    expect(filtersToRoute(DEFAULT_FILTERS)).toEqual({});
    expect(filtersToRoute({ ...DEFAULT_FILTERS, status: 'OPEN', sort: 'oldest', number: 'IBU-7' })).toEqual({ status: 'OPEN', sort: 'oldest', q: 'IBU-7' });
    expect(filtersToRoute({ ...DEFAULT_FILTERS, sort: 'newest' })).toEqual({ sort: 'newest' }); // the creation order is a choice now, and the address says so
  });

  it('knows whether any filter is on, the sort not being a filter', () => {
    expect(hasFilters(DEFAULT_FILTERS)).toBe(false);
    expect(hasFilters({ ...DEFAULT_FILTERS, sort: 'priority' })).toBe(false);
    expect(hasFilters({ ...DEFAULT_FILTERS, sort: 'newest' })).toBe(false);
    expect(hasFilters({ ...DEFAULT_FILTERS, topicId: ID })).toBe(true);
    expect(hasFilters({ ...DEFAULT_FILTERS, topicId: ID, topicScope: 'subtree' })).toBe(true);
  });
});

describe('the request to the BFF for a view', () => {
  const productId = ID;

  it('asks for the product in use, by triage, a page at a time', () => {
    expect(listParams('inbox', DEFAULT_FILTERS, productId)).toEqual({ productId, sort: 'triage', limit: 30 });
  });

  it('turns every filter into the parameter the API knows', () => {
    const filters = { ...DEFAULT_FILTERS, status: 'OPEN' as const, assignee: ID, priority: 'HIGH' as const, topicId: ID, teamId: ID, sort: 'priority' as const, number: 'IBU-1' };
    expect(listParams('inbox', filters, productId, 'next')).toEqual({ productId, statusCategory: 'OPEN', assignee: ID, priority: 'HIGH', topicId: ID, ownerTeamId: ID, sort: 'priority', number: 'IBU-1', limit: 30, cursor: 'next' });
  });

  it('asks for the tickets of the customer of the history', () => {
    expect(listParams('inbox', { ...DEFAULT_FILTERS, contactId: ID }, productId)).toEqual({ productId, sort: 'triage', limit: 30, contactId: ID });
  });

  it('fixes the assignee in the views that are about it, whatever the filter says', () => {
    const filters = { ...DEFAULT_FILTERS, assignee: ID };
    expect(listParams('assigned', filters, productId).assignee).toBe('me');
    expect(listParams('unassigned', filters, productId).assignee).toBe('unassigned');
  });

  it('lists the discarded tickets in their own view', () => {
    expect(listParams('discarded', DEFAULT_FILTERS, productId)).toMatchObject({ discarded: 'true' });
    expect(listParams('inbox', DEFAULT_FILTERS, productId)).not.toHaveProperty('discarded');
  });
});

describe('the ticket number the agent types', () => {
  it.each([
    ['IBU-1042', 'IBU-1042'],
    ['ibu-1042', 'IBU-1042'],
    ['  ibu 1042 ', 'IBU-1042'],
    ['IBU1042', 'IBU-1042'],
  ])('reads %j as %s', (typed, number) => {
    expect(normalizeNumber(typed)).toBe(number);
  });

  it.each(['', '1042', 'IBU-', 'IBU-0', 'TOOLONG-1', 'IBU-1042; drop', 'IBU-12345678901234567'])('does not read %j as a number', (typed) => {
    expect(normalizeNumber(typed)).toBeUndefined();
  });

  // ADR-0042: the filter by topic can take the subtopics too; without a topic the scope means nothing and is dropped.
  describe('a topic with its subtopics', () => {
    it('reads and writes the scope in the address, next to its topic only', () => {
      expect(filtersFromRoute({ topic: ID, topicScope: 'subtree' })).toEqual({ ...DEFAULT_FILTERS, topicId: ID, topicScope: 'subtree' });
      expect(filtersFromRoute({ topicScope: 'subtree' })).toEqual(DEFAULT_FILTERS);
      expect(filtersFromRoute({ topic: ID, topicScope: 'everything' })).toEqual({ ...DEFAULT_FILTERS, topicId: ID });
      expect(filtersToRoute({ ...DEFAULT_FILTERS, topicId: ID, topicScope: 'subtree' })).toEqual({ topic: ID, topicScope: 'subtree' });
    });

    it('asks the API for the subtree only with a topic', () => {
      expect(listParams('inbox', { ...DEFAULT_FILTERS, topicId: ID, topicScope: 'subtree' }, 'p')).toMatchObject({ topicId: ID, topicScope: 'subtree' });
      expect(listParams('inbox', { ...DEFAULT_FILTERS, topicScope: 'subtree' }, 'p')).not.toHaveProperty('topicScope');
    });
  });
});
