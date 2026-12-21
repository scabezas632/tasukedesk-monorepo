import { describe, expect, it } from 'vitest';
import { countedStates, escalationApiFilters, escalationFiltersOf, escalationFiltersToRoute, isFiltered, onlyState, tabStates, withoutFilter } from '../escalation-query';

const TEAM = '6a5f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a07';

// ADR-0161 §3, §4: the address keeps the state, the filters and the order of an escalation screen, without its defaults.
describe('the filters of the escalation screens in the address', () => {
  it('open on «Abiertas», which the address leaves out', () => {
    expect(escalationFiltersOf({}, 'queue')).toEqual({ state: 'open' });
    expect(escalationFiltersOf({ state: 'open' }, 'mine')).toEqual({ state: 'open' });
    expect(escalationFiltersToRoute({ state: 'open' })).toEqual({});
  });

  it('keep one state, and the closed group of an old address', () => {
    expect(escalationFiltersOf({ state: 'RESOLVED' }, 'queue').state).toBe('RESOLVED');
    expect(escalationFiltersOf({ state: 'closed' }, 'mine').state).toBe('closed');
    expect(escalationFiltersToRoute({ state: 'closed' })).toEqual({ state: 'closed' });
    expect(escalationFiltersOf({ state: 'nonsense' }, 'queue').state).toBe('open');
  });

  it.each([
    ['breached', { breached: 'true' }],
    ['atRisk', { atRisk: 'true' }],
  ] as const)('keep «%s», one at a time', (sla, query) => {
    expect(escalationFiltersOf(query, 'queue').sla).toBe(sla);
    expect(escalationFiltersToRoute({ state: 'open', sla })).toEqual(query);
    expect(escalationFiltersOf({ breached: 'true', atRisk: 'true' }, 'queue').sla).toBe('breached');
  });

  it('keep the team and «Asignadas a mí» of the queue, and the view of «Mis derivaciones», each on its own screen', () => {
    const query = { teamId: TEAM, assignee: 'me', scope: 'opened' };
    expect(escalationFiltersOf(query, 'queue')).toEqual({ state: 'open', teamId: TEAM, assignee: 'me' });
    expect(escalationFiltersOf(query, 'mine')).toEqual({ state: 'open', scope: 'opened' });
    expect(escalationFiltersToRoute({ state: 'PENDING', teamId: TEAM, assignee: 'me' })).toEqual({ state: 'PENDING', teamId: TEAM, assignee: 'me' });
    expect(escalationFiltersToRoute({ state: 'open', scope: 'assigned' })).toEqual({ scope: 'assigned' });
    expect(escalationFiltersOf({ scope: 'all' }, 'mine')).toEqual({ state: 'open' });
  });

  it('keep an order they know', () => {
    expect(escalationFiltersOf({ sort: 'team-desc' }, 'queue').sort).toBe('team-desc');
    expect(escalationFiltersOf({ sort: 'newest' }, 'queue')).toEqual({ state: 'open' });
    expect(escalationFiltersToRoute({ state: 'open', sort: 'team-desc' })).toEqual({ sort: 'team-desc' });
  });
});

describe('what the API is asked', () => {
  it('has the filters of the screen, never its state nor its order', () => {
    expect(escalationApiFilters({ state: 'RESOLVED', sort: 'team', sla: 'atRisk', teamId: TEAM, assignee: 'me' })).toEqual({ slaAtRiskOnly: 'true', teamId: TEAM, assignee: 'me' });
    expect(escalationApiFilters({ state: 'open', sla: 'breached', scope: 'opened' })).toEqual({ breached: 'true', scope: 'opened' });
  });
});

describe('the states of a tab', () => {
  it('are the three open ones for «Abiertas», and one for the others', () => {
    expect(tabStates('open')).toEqual(['PENDING', 'IN_PROGRESS', 'AWAITING_INFORMATION']);
    expect(tabStates('closed')).toEqual(['RESOLVED', 'RETURNED']);
    expect(tabStates('PENDING')).toEqual(['PENDING']);
  });

  it('are counted only while they are open: the closed ones grow without a bound', () => {
    expect(countedStates('open')).toEqual(['PENDING', 'IN_PROGRESS', 'AWAITING_INFORMATION']);
    expect(countedStates('IN_PROGRESS')).toEqual(['IN_PROGRESS']);
    expect(countedStates('RETURNED')).toEqual([]);
    expect(countedStates('closed')).toEqual([]);
  });

  it('say whether anything but the tab limits the list', () => {
    expect(isFiltered({ state: 'PENDING', sort: 'team' })).toBe(false);
    expect(isFiltered({ state: 'closed' })).toBe(true);
    expect(isFiltered({ state: 'open', sla: 'breached' })).toBe(true);
    expect(onlyState({ state: 'PENDING', sort: 'team', sla: 'breached', teamId: TEAM })).toEqual({ state: 'PENDING', sort: 'team' });
    expect(onlyState({ state: 'closed', scope: 'opened' })).toEqual({ state: 'open' });
  });

  it('goes without one of them, the others as they were', () => {
    expect(withoutFilter({ state: 'PENDING', sort: 'team', sla: 'breached' }, 'sort')).toEqual({ state: 'PENDING', sla: 'breached' });
    expect(withoutFilter({ state: 'open' }, 'teamId')).toEqual({ state: 'open' });
  });
});
