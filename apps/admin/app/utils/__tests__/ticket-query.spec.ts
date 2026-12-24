import { describe, expect, it } from 'vitest';
import { countParams } from '../kanban';
import { DEFAULT_FILTERS, OPENING_FILTERS, STATUS_CATEGORIES, boardFilters, filtersFromRoute, filtersToRoute, hasFilters, listParams, normalizeNumber, normalizeSearch, searchBody, searchOf, withNumber } from '../ticket-query';

const ID = '0d5f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a6b';
const OTHER = '1d5f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a6b';

describe('the filters of the inbox in the address', () => {
  it('reads what the address says, and the defaults when it says nothing', () => {
    // The inbox opens by triage (a user decision of 2026-10-08): by priority and, within each, the ticket that has waited longest first.
    // ADR-0159 §2: on the four open categories, «Activos».
    expect(OPENING_FILTERS).toEqual({ sort: 'triage', statuses: ['NEW', 'OPEN', 'WAITING_CUSTOMER', 'ON_HOLD'] });
    expect(filtersFromRoute({})).toEqual(OPENING_FILTERS);
    expect(filtersFromRoute({ sort: 'triage' })).toEqual(OPENING_FILTERS);
    expect(filtersFromRoute({ sort: 'newest' })).toEqual({ ...OPENING_FILTERS, sort: 'newest' });
    // An address of before the multi-value filters (one value each) still opens the same list: one value is a list of one.
    expect(filtersFromRoute({ status: 'OPEN', assignee: 'me', priority: 'URGENT', topic: ID, team: ID, sort: 'priority-desc', q: 'IBU-1042' })).toEqual({
      statuses: ['OPEN'],
      assignees: ['me'],
      priorities: ['URGENT'],
      topicIds: [ID],
      teamIds: [ID],
      sort: 'priority-desc',
      number: 'IBU-1042',
    });
  });

  // Several values of one filter (OR within it, AND across filters) live in the address as the parameter repeated, which the router reads as a list.
  it('reads several values of a filter from the parameter repeated, each once, dropping the ones it does not know', () => {
    expect(filtersFromRoute({ status: ['OPEN', 'NEW', 'OPEN', 'DONE'], priority: ['HIGH', 'URGENT'], assignee: ['me', 'unassigned', ID, 'someone'], topic: [ID, OTHER], team: [OTHER, 'x'] })).toEqual({
      ...DEFAULT_FILTERS,
      statuses: ['OPEN', 'NEW'],
      priorities: ['HIGH', 'URGENT'],
      assignees: ['me', 'unassigned', ID],
      topicIds: [ID, OTHER],
      teamIds: [OTHER],
    });
    expect(filtersFromRoute({ status: ['DONE', null] })).toEqual(OPENING_FILTERS);
  });

  it('reads an id in capitals as the same id, and keeps at most the 20 values the API takes', () => {
    expect(filtersFromRoute({ topic: [ID.toUpperCase(), ID] })).toEqual({ ...DEFAULT_FILTERS, topicIds: [ID] });
    const ids = Array.from({ length: 25 }, (_, i) => `00000000-0000-7000-8000-${String(i).padStart(12, '0')}`);
    expect(filtersFromRoute({ team: ids }).teamIds).toEqual(ids.slice(0, 20));
  });

  it('writes one value as the parameter and several as the parameter repeated', () => {
    expect(filtersToRoute({ ...DEFAULT_FILTERS, priorities: ['HIGH'] })).toEqual({ priority: 'HIGH' });
    expect(filtersToRoute({ ...DEFAULT_FILTERS, statuses: ['NEW', 'OPEN'], assignees: ['me', ID], priorities: ['HIGH', 'URGENT'], topicIds: [ID, OTHER], teamIds: [ID, OTHER] })).toEqual({
      status: ['NEW', 'OPEN'],
      assignee: ['me', ID],
      priority: ['HIGH', 'URGENT'],
      topic: [ID, OTHER],
      team: [ID, OTHER],
    });
    expect(filtersToRoute({ ...OPENING_FILTERS, priorities: [] })).toEqual({});
  });

  // ADR-0032 (updated): the history of one customer, opened from a ticket. The address carries the id the agent already sees, never an address or a name.
  it('reads the customer of the history from the address, writes it back and counts it as a filter', () => {
    expect(filtersFromRoute({ customer: ID })).toEqual({ ...DEFAULT_FILTERS, contactId: ID });
    expect(filtersToRoute({ ...DEFAULT_FILTERS, contactId: ID })).toEqual({ customer: ID });
    expect(hasFilters({ ...DEFAULT_FILTERS, contactId: ID })).toBe(true);
    expect(filtersFromRoute({ customer: 'jane@acme.test' })).toEqual(OPENING_FILTERS);
  });

  // ADR-0128 §4: the ranges of creation and of resolution, ISO instants in the address under the API's names, so a link of the MCP opens the same list.
  it('reads the date ranges from the address, drops one that is not an instant, writes them back and sends them to the list, the search and the board', () => {
    const ranges = { createdFrom: '2026-11-01T03:00:00.000Z', createdTo: '2026-12-01T03:00:00.000Z', solvedFrom: '2026-11-15T03:00:00Z' };
    expect(filtersFromRoute(ranges)).toEqual({ ...DEFAULT_FILTERS, ...ranges });
    expect(filtersFromRoute({ createdFrom: '2026-11-01', solvedTo: 'soon', createdTo: '2026-12-01T00:00:00-03:00' })).toEqual({ ...DEFAULT_FILTERS, createdTo: '2026-12-01T00:00:00-03:00' });
    expect(filtersToRoute({ ...DEFAULT_FILTERS, ...ranges })).toEqual(ranges);
    expect(hasFilters({ ...DEFAULT_FILTERS, solvedTo: '2026-12-01T03:00:00Z' })).toBe(true);
    expect(listParams('inbox', { ...DEFAULT_FILTERS, ...ranges }, ID)).toMatchObject(ranges);
    expect(searchBody('inbox', { ...DEFAULT_FILTERS, ...ranges }, ID, 'invoice')).toMatchObject(ranges);
    expect(countParams('inbox', { ...DEFAULT_FILTERS, ...ranges }, ID, [ID])).toMatchObject(ranges);
    expect(listParams('inbox', DEFAULT_FILTERS, ID)).not.toHaveProperty('createdFrom');
  });

  // The API refuses an end at or before its start (422): an address edited by hand keeps the start and drops that end, so the inbox never opens on an error.
  it('drops the end of a range that ends at or before its start', () => {
    expect(filtersFromRoute({ createdFrom: '2026-12-01T03:00:00Z', createdTo: '2026-11-01T03:00:00Z', solvedFrom: '2026-11-01T03:00:00Z', solvedTo: '2026-11-01T03:00:00Z' })).toEqual({
      ...DEFAULT_FILTERS,
      createdFrom: '2026-12-01T03:00:00Z',
      solvedFrom: '2026-11-01T03:00:00Z',
    });
  });

  // ADR-0058 §4: «Vencidos» is a filter like the others, kept in the address (it names no person) and sent to the API as `breached=true`.
  it('reads the breached filter from the address, writes it back, counts it and sends it to the API', () => {
    expect(filtersFromRoute({ breached: 'true' })).toEqual({ ...DEFAULT_FILTERS, breached: true });
    expect(filtersFromRoute({ breached: 'yes' })).toEqual(OPENING_FILTERS);
    expect(filtersToRoute({ ...DEFAULT_FILTERS, breached: true })).toEqual({ breached: 'true' });
    expect(hasFilters({ ...DEFAULT_FILTERS, breached: true })).toBe(true);
    expect(listParams('inbox', { ...DEFAULT_FILTERS, breached: true }, ID)).toMatchObject({ breached: 'true', sort: 'triage' });
    expect(listParams('inbox', DEFAULT_FILTERS, ID)).not.toHaveProperty('breached');
  });

  it('drops «Vencidos» on the discarded list, where no clock runs, from the filters and from the query', () => {
    expect(filtersFromRoute({ breached: 'true', status: 'OPEN' }, 'discarded')).toEqual({ ...DEFAULT_FILTERS, statuses: ['OPEN'] });
    expect(filtersFromRoute({ breached: 'true' }, 'inbox')).toEqual({ ...DEFAULT_FILTERS, breached: true });
    expect(listParams('discarded', { ...DEFAULT_FILTERS, breached: true }, ID)).not.toHaveProperty('breached');
  });

  it('ignores a value it does not know instead of passing it on', () => {
    expect(filtersFromRoute({ status: 'DONE', priority: 'MEGA', sort: 'random', assignee: 'someone', topic: 'x', q: '<script>' })).toEqual(OPENING_FILTERS);
  });

  it('writes only what differs from the defaults, so the address stays short and the inbox has one address', () => {
    expect(filtersToRoute(OPENING_FILTERS)).toEqual({});
    expect(filtersToRoute({ ...DEFAULT_FILTERS, statuses: ['OPEN'], sort: 'oldest', number: 'IBU-7' })).toEqual({ status: 'OPEN', sort: 'oldest', q: 'IBU-7' });
    expect(filtersToRoute({ ...OPENING_FILTERS, sort: 'newest' })).toEqual({ sort: 'newest' }); // the creation order is a choice now, and the address says so
  });

  // ADR-0159 §2: the inbox opens on the active tickets, and an address that already filters keeps listing what it listed: a link saved before, the history of a customer,
  // an exact number or a link of an AI assistant (ADR-0128 §4) names no status and means all of them.
  describe('the statuses an address does not name', () => {
    it('are the four open ones while nothing else filters, and every status once something does', () => {
      expect(filtersFromRoute({ column: ID, sort: 'oldest' }).statuses).toEqual(OPENING_FILTERS.statuses); // neither the order nor a column is a filter
      for (const query of [{ q: 'IBU-7' }, { customer: ID }, { priority: 'URGENT' }, { breached: 'true' }, { atRisk: 'true' }, { createdFrom: '2026-12-01T03:00:00Z' }]) {
        expect(filtersFromRoute(query)).not.toHaveProperty('statuses');
      }
    });

    it.each([
      ['«Activos» alone', OPENING_FILTERS, {}],
      ['«Activos» with a filter', { ...OPENING_FILTERS, breached: true as const }, { status: ['NEW', 'OPEN', 'WAITING_CUSTOMER', 'ON_HOLD'], breached: 'true' }],
      ['every status alone', DEFAULT_FILTERS, { status: [...STATUS_CATEGORIES] }],
      ['every status with a filter', { ...DEFAULT_FILTERS, breached: true as const }, { breached: 'true' }],
      ['one status', { ...DEFAULT_FILTERS, statuses: ['SOLVED' as const] }, { status: 'SOLVED' }],
    ])('writes %s so that it reads back as it was', (_, filters, query) => {
      expect(filtersToRoute(filters)).toEqual(query);
      expect(filtersFromRoute(query)).toEqual(filters);
    });

    it('are every status on the discarded list, which has no tabs', () => {
      expect(filtersFromRoute({}, 'discarded')).toEqual(DEFAULT_FILTERS);
      expect(filtersToRoute(DEFAULT_FILTERS, 'discarded')).toEqual({});
    });
  });

  it('looks for an exact number in every status, and goes back to the active tickets when it goes', () => {
    const found = withNumber({ ...DEFAULT_FILTERS, statuses: ['SOLVED'], priorities: ['HIGH'] }, 'IBU-7', 'inbox');
    expect(found).toEqual({ ...DEFAULT_FILTERS, priorities: ['HIGH'], number: 'IBU-7' });
    expect(withNumber(found, undefined, 'inbox')).toEqual({ ...OPENING_FILTERS, priorities: ['HIGH'] });
    expect(withNumber({ ...DEFAULT_FILTERS, number: 'IBU-7' }, undefined, 'discarded')).toEqual(DEFAULT_FILTERS);
    expect(withNumber({ ...DEFAULT_FILTERS, statuses: ['SOLVED'] }, undefined, 'inbox')).toEqual({ ...DEFAULT_FILTERS, statuses: ['SOLVED'] }); // there was no number to take off
  });

  // ADR-0159 §1: «En riesgo» beside «Vencidos»; one filter each, and with both on the tickets of either.
  it('reads «En riesgo» from the address, writes it back, counts it and sends it to the list, the search and the counts', () => {
    const atRisk = { ...DEFAULT_FILTERS, atRisk: true as const };
    expect(filtersFromRoute({ atRisk: 'true' })).toEqual(atRisk);
    expect(filtersToRoute(atRisk)).toEqual({ atRisk: 'true' });
    expect(filtersFromRoute({ atRisk: 'true' }, 'discarded')).toEqual(DEFAULT_FILTERS);
    expect(hasFilters(atRisk)).toBe(true);
    expect(listParams('inbox', atRisk, ID)).toEqual({ productId: ID, sort: 'triage', limit: 30, slaAtRiskOnly: 'true' });
    expect(searchBody('inbox', atRisk, ID, 'factura')).toMatchObject({ slaAtRiskOnly: true });
    expect(countParams('inbox', atRisk, ID, [ID])).toMatchObject({ slaAtRiskOnly: 'true' });
    expect(listParams('discarded', atRisk, ID)).not.toHaveProperty('slaAtRiskOnly');
  });

  it('asks for the tickets at risk or breached with both on, never for the two filters at once, which no ticket meets', () => {
    const both = { ...DEFAULT_FILTERS, breached: true as const, atRisk: true as const };
    expect(listParams('inbox', both, ID)).toEqual({ productId: ID, sort: 'triage', limit: 30, slaAtRisk: 'true' });
    expect(searchBody('inbox', both, ID, 'factura')).toEqual({ q: 'factura', productId: ID, slaAtRisk: true, pageSize: 30 });
  });

  // ADR-0159 §4: the board keeps a column per status, the solved ones folded: «Activos» narrows the table only.
  it('gives the board every column on «Activos», and only the ones of the statuses chosen otherwise', () => {
    expect(boardFilters(OPENING_FILTERS)).toEqual(DEFAULT_FILTERS);
    expect(boardFilters({ ...OPENING_FILTERS, priorities: ['HIGH'] })).toEqual({ ...DEFAULT_FILTERS, priorities: ['HIGH'] });
    expect(boardFilters({ ...DEFAULT_FILTERS, statuses: ['NEW'] })).toEqual({ ...DEFAULT_FILTERS, statuses: ['NEW'] });
  });

  it('knows whether any filter is on, the sort and a tab not being filters', () => {
    expect(hasFilters(DEFAULT_FILTERS)).toBe(false);
    expect(hasFilters(OPENING_FILTERS)).toBe(false);
    expect(hasFilters({ ...DEFAULT_FILTERS, statuses: ['SOLVED'] })).toBe(false);
    expect(hasFilters({ ...DEFAULT_FILTERS, statuses: ['SOLVED', 'CLOSED'] })).toBe(true); // no tab says it, so it reads as a filter
    expect(hasFilters({ ...DEFAULT_FILTERS, sort: 'priority' })).toBe(false);
    expect(hasFilters({ ...DEFAULT_FILTERS, sort: 'newest' })).toBe(false);
    expect(hasFilters({ ...DEFAULT_FILTERS, topicIds: [ID] })).toBe(true);
    expect(hasFilters({ ...DEFAULT_FILTERS, topicIds: [ID], topicScope: 'subtree' })).toBe(true);
    expect(hasFilters({ ...DEFAULT_FILTERS, priorities: [] })).toBe(false);
  });

  it('counts any status but «Activos» as a filter where there are no tabs to say it (the board)', () => {
    expect(hasFilters({ ...DEFAULT_FILTERS, statuses: ['OPEN'] }, { tabs: false })).toBe(true);
    expect(hasFilters({ ...DEFAULT_FILTERS, statuses: ['SOLVED', 'CLOSED'] }, { tabs: false })).toBe(true);
    expect(hasFilters(OPENING_FILTERS, { tabs: false })).toBe(false);
    expect(hasFilters(DEFAULT_FILTERS, { tabs: false })).toBe(false);
    expect(hasFilters({ ...OPENING_FILTERS, topicIds: [ID] }, { tabs: false })).toBe(true);
  });
});

describe('the request to the BFF for a view', () => {
  const productId = ID;

  it('asks for the product in use, by triage, a page at a time', () => {
    expect(listParams('inbox', DEFAULT_FILTERS, productId)).toEqual({ productId, sort: 'triage', limit: 30 });
  });

  it('turns every filter into the parameter the API knows, each multi-value filter as a list', () => {
    const filters = { ...DEFAULT_FILTERS, statuses: ['OPEN'] as const, assignees: [ID], priorities: ['HIGH'] as const, topicIds: [ID], teamIds: [ID], sort: 'priority-desc' as const, number: 'IBU-1' };
    expect(listParams('inbox', filters, productId, 'next')).toEqual({ productId, statusCategory: ['OPEN'], assignee: [ID], priority: ['HIGH'], topicId: [ID], ownerTeamId: [ID], sort: 'priority', direction: 'desc', number: 'IBU-1', limit: 30, cursor: 'next' });
  });

  it('asks for several values of each filter at once', () => {
    const filters = { ...DEFAULT_FILTERS, statuses: ['NEW', 'OPEN'] as const, assignees: ['me', 'unassigned'], priorities: ['HIGH', 'URGENT'] as const, topicIds: [ID, OTHER], teamIds: [ID, OTHER] };
    expect(listParams('inbox', filters, productId)).toMatchObject({ statusCategory: ['NEW', 'OPEN'], assignee: ['me', 'unassigned'], priority: ['HIGH', 'URGENT'], topicId: [ID, OTHER], ownerTeamId: [ID, OTHER] });
    expect(listParams('inbox', { ...DEFAULT_FILTERS, priorities: [] }, productId)).not.toHaveProperty('priority');
  });

  it('asks for more rows than the usual page when a refresh reads a long list again', () => {
    expect(listParams('inbox', DEFAULT_FILTERS, productId, 'next', 100)).toMatchObject({ limit: 100, cursor: 'next' });
  });

  it('asks for the tickets of the customer of the history', () => {
    expect(listParams('inbox', { ...DEFAULT_FILTERS, contactId: ID }, productId)).toEqual({ productId, sort: 'triage', limit: 30, contactId: ID });
  });

  it('fixes the assignee in the views that are about it, whatever the filter says', () => {
    const filters = { ...DEFAULT_FILTERS, assignees: [ID, 'unassigned'] };
    expect(listParams('assigned', filters, productId).assignee).toEqual(['me']);
    expect(listParams('unassigned', filters, productId).assignee).toEqual(['unassigned']);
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

  // ADR-0078 §5: an imported ticket is found by its Zendesk number, typed with the word «zendesk» in front so it never meets a Tasuke number (a prefix of two to five letters).
  describe('the Zendesk number of an imported ticket', () => {
    it.each([
      ['zendesk 12345', 'Zendesk #12345'],
      ['Zendesk #12345', 'Zendesk #12345'],
      ['  ZENDESK:12345 ', 'Zendesk #12345'],
      ['zendesk-12345', 'Zendesk #12345'],
      ['zendesk12345', 'Zendesk #12345'],
      ['ibu 1042', 'IBU-1042'],
    ])('reads %j as %s', (typed, search) => {
      expect(normalizeSearch(typed)).toBe(search);
    });

    it.each(['12345', 'zendesk', 'zendesk #0123', 'zendesk 12a', 'zendesk 12345; drop'])('does not read %j as a number', (typed) => {
      expect(normalizeSearch(typed)).toBeUndefined();
    });

    it('asks the API for the Zendesk number, never for a Tasuke number, and keeps it in the address as it reads', () => {
      const filters = filtersFromRoute({ q: 'zendesk 12345' });
      expect(filters).toEqual({ ...DEFAULT_FILTERS, number: 'Zendesk #12345' });
      expect(listParams('inbox', filters, 'p1')).toMatchObject({ zendeskNumber: '12345' });
      expect(listParams('inbox', filters, 'p1')).not.toHaveProperty('number');
      expect(listParams('inbox', { ...DEFAULT_FILTERS, number: 'IBU-7' }, 'p1')).not.toHaveProperty('zendeskNumber');
      expect(filtersToRoute(filters)).toEqual({ q: 'Zendesk #12345' });
    });
  });

  // ADR-0042: the filter by topic can take the subtopics too; without a topic the scope means nothing and is dropped.
  describe('a topic with its subtopics', () => {
    it('reads and writes the scope in the address, next to its topic only', () => {
      expect(filtersFromRoute({ topic: ID, topicScope: 'subtree' })).toEqual({ ...DEFAULT_FILTERS, topicIds: [ID], topicScope: 'subtree' });
      expect(filtersFromRoute({ topic: [ID, OTHER], topicScope: 'subtree' })).toEqual({ ...DEFAULT_FILTERS, topicIds: [ID, OTHER], topicScope: 'subtree' });
      expect(filtersFromRoute({ topicScope: 'subtree' })).toEqual(OPENING_FILTERS);
      expect(filtersFromRoute({ topic: ID, topicScope: 'everything' })).toEqual({ ...DEFAULT_FILTERS, topicIds: [ID] });
      expect(filtersToRoute({ ...DEFAULT_FILTERS, topicIds: [ID], topicScope: 'subtree' })).toEqual({ topic: ID, topicScope: 'subtree' });
      expect(filtersToRoute({ ...OPENING_FILTERS, topicIds: [], topicScope: 'subtree' })).toEqual({});
    });

    it('asks the API for the subtree only with a topic', () => {
      expect(listParams('inbox', { ...DEFAULT_FILTERS, topicIds: [ID, OTHER], topicScope: 'subtree' }, 'p')).toMatchObject({ topicId: [ID, OTHER], topicScope: 'subtree' });
      expect(listParams('inbox', { ...DEFAULT_FILTERS, topicScope: 'subtree' }, 'p')).not.toHaveProperty('topicScope');
    });
  });
});

// ADR-0082 §5: what the search box asks for. A number keeps the exact path of the address; any other text of 3 to 200 characters is a text search, which never enters it.
describe('what the search box finds', () => {
  it.each([
    ['ibu 1042', { kind: 'number', number: 'IBU-1042' }],
    ['TRI-7', { kind: 'number', number: 'TRI-7' }],
    ['zendesk #12345', { kind: 'number', number: 'Zendesk #12345' }],
  ])('keeps the exact number path for %s', (typed, expected) => {
    expect(searchOf(typed)).toEqual(expected);
  });

  it.each([
    ['  factura duplicada ', 'factura duplicada'],
    ['1042', '1042'],
    ['fac', 'fac'],
    ['e\u0301xito', '\u00e9xito'],
  ])('is a text search for %j, trimmed and in NFC', (typed, text) => {
    expect(searchOf(typed)).toEqual({ kind: 'text', text });
  });

  it('is nothing for an empty box, and too short under 3 characters (counted as characters, not UTF-16 units)', () => {
    expect(searchOf('   ')).toEqual({ kind: 'none' });
    expect(searchOf('ab')).toEqual({ kind: 'tooShort' });
    expect(searchOf('😀😀')).toEqual({ kind: 'tooShort' });
    expect(searchOf('😀😀😀')).toEqual({ kind: 'text', text: '😀😀😀' });
  });

  it('is too long over 200 characters', () => {
    expect(searchOf('a'.repeat(200))).toEqual({ kind: 'text', text: 'a'.repeat(200) });
    expect(searchOf('a'.repeat(201))).toEqual({ kind: 'tooLong' });
  });
});

describe('the body of a text search (POST /api/tickets/search)', () => {
  it('carries the text, the product and the filters as JSON values, never the sort or a number', () => {
    const filters = { sort: 'newest' as const, statuses: ['OPEN' as const], assignees: ['me'], priorities: ['URGENT' as const], topicIds: [ID], topicScope: 'subtree' as const, teamIds: [OTHER], number: 'IBU-7', contactId: ID, breached: true as const };
    expect(searchBody('inbox', filters, 'p1', 'factura')).toEqual({
      q: 'factura',
      productId: 'p1',
      statusCategory: ['OPEN'],
      assignee: ['me'],
      priority: ['URGENT'],
      topicId: [ID],
      topicScope: 'subtree',
      ownerTeamId: [OTHER],
      contactId: ID,
      breached: true,
      pageSize: 30,
    });
  });

  it('fixes the assignee of the views about it, searches the discarded list there, and passes the cursor of the next page', () => {
    expect(searchBody('assigned', { sort: 'triage', assignees: [ID] }, 'p1', 'factura')).toMatchObject({ assignee: ['me'] });
    expect(searchBody('unassigned', { sort: 'triage' }, 'p1', 'factura')).toMatchObject({ assignee: ['unassigned'] });
    expect(searchBody('discarded', { sort: 'triage', breached: true }, 'p1', 'factura', 'c2')).toEqual({ q: 'factura', productId: 'p1', discarded: true, pageSize: 30, cursor: 'c2' });
  });
});

// ADR-0091 §4: the tags of the ticket and the tags of its company are two filters of their own, kept in the address and sent to the list, the counts and the search.
describe('the tag filters', () => {
  it('read the tags of the ticket and of its company from the address and write them back, each a filter', () => {
    const filters = filtersFromRoute({ tag: [ID, 'churn', ID.toUpperCase()], companyTag: OTHER });
    expect(filters).toMatchObject({ tagIds: [ID], companyTagIds: [OTHER] });
    expect(filtersToRoute(filters)).toEqual({ tag: ID, companyTag: OTHER });
    expect(hasFilters({ sort: 'triage', companyTagIds: [OTHER] })).toBe(true);
  });

  it('ask the API for any of the tags of each filter, the list and the search alike', () => {
    const filters = { sort: 'triage' as const, tagIds: [ID, OTHER], companyTagIds: [OTHER] };
    expect(listParams('inbox', filters, 'p1')).toMatchObject({ tagId: [ID, OTHER], companyTagId: [OTHER] });
    expect(searchBody('inbox', filters, 'p1', 'factura')).toMatchObject({ tagId: [ID, OTHER], companyTagId: [OTHER] });
    expect(listParams('inbox', { sort: 'triage' }, 'p1')).not.toHaveProperty('tagId');
  });
});

// Where the tickets came from (`Ticket.source`): a filter of several values like the priority, kept in the address as `source`.
describe('the source filter', () => {
  it('reads the sources from the address, each once and only the known ones, and writes them back', () => {
    const filters = filtersFromRoute({ source: ['EMAIL', 'SLACK', 'WEB', 'EMAIL'] });
    expect(filters.sources).toEqual(['EMAIL', 'WEB']);
    expect(filtersToRoute(filters)).toEqual({ source: ['EMAIL', 'WEB'] });
    expect(filtersToRoute(filtersFromRoute({ source: 'API' }))).toEqual({ source: 'API' });
    expect(filtersFromRoute({ source: 'INTERNAL' }).sources).toEqual(['INTERNAL']); // ADR-0110 §2
    expect(hasFilters({ sort: 'triage', sources: ['API'] })).toBe(true);
  });

  it('asks the API for any of the sources, the list and the search alike', () => {
    const filters = { sort: 'triage' as const, sources: ['WEB', 'API'] as const };
    expect(listParams('inbox', filters, 'p1')).toMatchObject({ source: ['WEB', 'API'] });
    expect(searchBody('inbox', filters, 'p1', 'factura')).toMatchObject({ source: ['WEB', 'API'] });
    expect(listParams('inbox', { sort: 'triage', sources: [] }, 'p1')).not.toHaveProperty('source');
  });
});

// ADR-0118 §10, Q9: the filter by custom field value (clauses `<fieldId>:<op>:<value>`) and the columns of chosen fields, kept in the address like the other filters.
describe('the custom field filters and columns', () => {
  it('read the clauses and the columns from the address, dropping what is malformed, and write them back', () => {
    const filters = filtersFromRoute({ field: [`${ID}:is:web`, `${ID.toUpperCase()}:is:web`, `${OTHER}:gte:10`, 'platform:is:web', `${ID}:contains:x`, `${ID}:is:`], column: [OTHER, 'notes', OTHER] });
    expect(filters).toMatchObject({ customFields: [{ fieldId: ID, op: 'is', value: 'web' }, { fieldId: OTHER, op: 'gte', value: '10' }], columns: [OTHER] });
    expect(filtersToRoute(filters)).toEqual({ field: [`${ID}:is:web`, `${OTHER}:gte:10`], column: OTHER });
    expect(filtersFromRoute({ field: `${ID}:is:a:b` }).customFields).toEqual([{ fieldId: ID, op: 'is', value: 'a:b' }]);
  });

  it('count a clause as a filter, never a column', () => {
    expect(hasFilters({ sort: 'triage', customFields: [{ fieldId: ID, op: 'is', value: 'web' }] })).toBe(true);
    expect(hasFilters({ sort: 'triage', columns: [ID] })).toBe(false);
  });

  it('ask the list and the search for the clauses and the columns, and the counts for the clauses only', () => {
    const filters = { sort: 'triage' as const, customFields: [{ fieldId: ID, op: 'includes' as const, value: 'billing' }, { fieldId: OTHER, op: 'lte' as const, value: '2026-12-31' }], columns: [OTHER] };
    expect(listParams('inbox', filters, 'p1')).toMatchObject({ customField: [`${ID}:includes:billing`, `${OTHER}:lte:2026-12-31`], customFieldColumn: [OTHER] });
    expect(searchBody('inbox', filters, 'p1', 'factura')).toMatchObject({ customField: [`${ID}:includes:billing`, `${OTHER}:lte:2026-12-31`], customFieldColumn: [OTHER] });
    expect(countParams('inbox', filters, 'p1', ['s1'])).toMatchObject({ customField: [`${ID}:includes:billing`, `${OTHER}:lte:2026-12-31`] });
    expect(countParams('inbox', filters, 'p1', ['s1'])).not.toHaveProperty('customFieldColumn');
    expect(listParams('inbox', { sort: 'triage' }, 'p1')).not.toHaveProperty('customField');
  });
});
