import { describe, expect, it } from 'vitest';
import type { AgentMe, Escalation, Team } from '@tasuke/sdk';
import { escalationCapabilities, escalationRequestOf, escalationTargets, helpDeskTeams, isOpenEscalation, notEscalatableReason, pendingQuestion, queueTeams } from '../escalations';

const agent = (overrides: Partial<AgentMe> = {}): AgentMe => ({
  kind: 'AGENT',
  id: 'me',
  displayName: 'Ada',
  active: true,
  platformAdmin: false,
  memberships: [{ productId: 'p', role: 'AGENT' }],
  teamIds: ['tech'],
  tenant: { id: 't', slug: 'default', name: 'Default' },
  ...overrides,
});

const escalation = (overrides: Partial<Escalation> = {}): Escalation => ({
  id: 'e1',
  productId: 'p',
  ownerTeamId: 'desk',
  teamId: 'tech',
  ticketIds: ['tk1'],
  tickets: [{ id: 'tk1', number: 'IBU-7', subject: null, excerpt: 'No exporta', priority: 'NORMAL' }],
  state: 'PENDING',
  level: 2,
  redirectCount: 0,
  takerId: null,
  reason: 'Falla la exportación',
  summary: 'No exporta',
  openedAt: '2026-10-13T10:00:00.000Z',
  openedBy: 'desk-agent',
  legStartedAt: '2026-10-13T10:00:00.000Z',
  legs: [],
  notes: [],
  informationRequests: [],
  closure: null,
  ...overrides,
});

const team = (id: string, level: number, productId = 'p', name = id): Team => ({ id, level, productId, name, helpDesk: level === 1, memberIds: [] });

describe('an open escalation (ADR-0055 §5)', () => {
  it.each([
    ['PENDING', true],
    ['IN_PROGRESS', true],
    ['AWAITING_INFORMATION', true],
    ['RESOLVED', false],
    ['RETURNED', false],
  ] as const)('%s is open: %s', (state, open) => {
    expect(isOpenEscalation(state)).toBe(open);
  });
});

describe('a ticket that takes no escalation (ADR-0055 §8)', () => {
  it.each([
    ['a discarded ticket', { discard: { reason: 'SPAM' }, statusCategory: 'NEW' }, 'DISCARDED'],
    ['a solved ticket', { discard: null, statusCategory: 'SOLVED' }, 'SOLVED'],
    ['a closed ticket', { discard: null, statusCategory: 'CLOSED' }, 'CLOSED'],
    ['a new ticket', { discard: null, statusCategory: 'NEW' }, undefined],
    ['a ticket in internal review', { discard: null, statusCategory: 'ON_HOLD' }, undefined],
  ])('%s → %s', (_label, ticket, reason) => {
    expect(notEscalatableReason(ticket)).toBe(reason);
  });
});

describe('the teams an escalation can go to', () => {
  const teams = [team('desk', 1), team('tech', 2, 'p', 'Tecnología'), team('billing', 3, 'p', 'Facturación'), team('other', 2, 'q')];

  it('are the teams of level 2 or more of the product, by name', () => {
    expect(escalationTargets(teams, 'p').map((target) => target.id)).toEqual(['billing', 'tech']);
  });

  it('leave out the team it is at when it is redirected', () => {
    expect(escalationTargets(teams, 'p', 'tech').map((target) => target.id)).toEqual(['billing']);
  });
});

describe('the queues an agent can read', () => {
  const teams = [team('desk', 1), team('tech', 2), team('billing', 3)];

  it('are the teams of level 2 or more they belong to', () => {
    expect(queueTeams(agent({ teamIds: ['desk', 'tech'] }), 'p', teams).map((target) => target.id)).toEqual(['tech']);
  });

  it('are every team of level 2 or more for a supervisor of the product', () => {
    expect(queueTeams(agent({ teamIds: [], memberships: [{ productId: 'p', role: 'SUPERVISOR' }] }), 'p', teams).map((target) => target.id)).toEqual(['billing', 'tech']);
  });

  it('are none for a help desk agent, or without a product', () => {
    expect(queueTeams(agent({ teamIds: ['desk'] }), 'p', teams)).toEqual([]);
    expect(queueTeams(agent(), undefined, teams)).toEqual([]);
  });
});

// ADR-0056 §5: «Mis derivaciones» is for the agents of the product's help desk.
describe('the help desk teams of an agent', () => {
  const teams = [team('desk', 1), team('tech', 2)];

  it('are the level 1 teams of the product they belong to, with a role in it', () => {
    expect(helpDeskTeams(agent({ teamIds: ['desk', 'tech'] }), 'p', teams).map((found) => found.id)).toEqual(['desk']);
  });

  it('are none for a specialist, a supervisor outside the help desk, an agent without a role or without a product', () => {
    expect(helpDeskTeams(agent({ teamIds: ['tech'] }), 'p', teams)).toEqual([]);
    expect(helpDeskTeams(agent({ teamIds: [], memberships: [{ productId: 'p', role: 'SUPERVISOR' }] }), 'p', teams)).toEqual([]);
    expect(helpDeskTeams(agent({ teamIds: ['desk'], memberships: [] }), 'p', teams)).toEqual([]);
    expect(helpDeskTeams(agent({ teamIds: ['desk'] }), undefined, teams)).toEqual([]);
  });
});

describe('what the panel offers on an escalation (ADR-0055 §1, the API decides)', () => {
  const member = agent();
  const desk = agent({ id: 'desk-agent', teamIds: ['desk'] });
  const supervisor = agent({ id: 'boss', memberships: [{ productId: 'p', role: 'SUPERVISOR' }] });
  const outsider = agent({ id: 'out', teamIds: ['billing'] });

  it('lets any member of the target team take a pending one, return it or redirect it, and add notes', () => {
    expect(escalationCapabilities(member, escalation())).toEqual({ take: true, requestInformation: false, provideInformation: false, resolve: false, return: true, redirect: true, redirectLimitReached: false, note: true });
  });

  it('lets a member ask for information on one in progress, and only its taker resolve it', () => {
    const taken = escalation({ state: 'IN_PROGRESS', takerId: 'someone-else' });
    expect(escalationCapabilities(member, taken)).toMatchObject({ take: false, requestInformation: true, resolve: false, return: true, redirect: true });
    expect(escalationCapabilities(member, { ...taken, takerId: 'me' }).resolve).toBe(true);
  });

  it('lets a supervisor of the product who is in the target team resolve one somebody else took', () => {
    expect(escalationCapabilities(supervisor, escalation({ state: 'IN_PROGRESS', takerId: 'me' })).resolve).toBe(true);
    expect(escalationCapabilities({ ...supervisor, teamIds: [] }, escalation({ state: 'IN_PROGRESS', takerId: 'me' })).resolve).toBe(false);
  });

  it('lets the help desk that owns the ticket answer a question, and nothing of the target team', () => {
    expect(escalationCapabilities(desk, escalation({ state: 'AWAITING_INFORMATION' }))).toEqual({ take: false, requestInformation: false, provideInformation: true, resolve: false, return: false, redirect: false, redirectLimitReached: false, note: true });
  });

  it('lets the help desk add notes while the escalation is open, and nobody once it is closed (ADR-0056 §1)', () => {
    expect(escalationCapabilities(desk, escalation({ state: 'PENDING' })).note).toBe(true);
    expect(escalationCapabilities(desk, escalation({ state: 'RESOLVED' })).note).toBe(false);
    expect(escalationCapabilities(member, escalation({ state: 'RETURNED' })).note).toBe(false);
    expect(escalationCapabilities(desk, escalation({ state: 'IN_PROGRESS' })).provideInformation).toBe(false);
  });

  it('says a redirect is at its limit after two redirects, and still offers to return it', () => {
    const capabilities = escalationCapabilities(member, escalation({ state: 'IN_PROGRESS', redirectCount: 2 }));
    expect(capabilities).toMatchObject({ redirect: false, redirectLimitReached: true, return: true });
  });

  it('offers nothing on a closed escalation, and nothing to an agent of another team', () => {
    for (const state of ['RESOLVED', 'RETURNED'] as const) {
      expect(Object.values(escalationCapabilities(member, escalation({ state })))).not.toContain(true);
    }
    expect(Object.values(escalationCapabilities(outsider, escalation()))).not.toContain(true);
  });
});

describe('the question waiting for the help desk', () => {
  it('is the last one without an answer', () => {
    const asked = { id: 'q2', question: '¿Qué versión?', askedAt: '2026-10-13T11:00:00.000Z', askedBy: 'me', answer: null, answeredAt: null, answeredBy: null };
    const answered = { ...asked, id: 'q1', answer: 'La 4', answeredAt: '2026-10-13T10:30:00.000Z', answeredBy: 'desk-agent' };
    expect(pendingQuestion(escalation({ state: 'AWAITING_INFORMATION', informationRequests: [answered, asked] }))?.id).toBe('q2');
    expect(pendingQuestion(escalation({ informationRequests: [answered] }))).toBeUndefined();
  });
});

describe('the request of each action on an escalation', () => {
  it.each([
    [{ kind: 'take' } as const, '/api/escalations/e%201/take', undefined, 'escalations.toast.taken'],
    [{ kind: 'request-information', text: '¿Qué versión?' } as const, '/api/escalations/e%201/request-information', { question: '¿Qué versión?' }, 'escalations.toast.informationRequested'],
    [{ kind: 'provide-information', text: 'La 4' } as const, '/api/escalations/e%201/provide-information', { answer: 'La 4' }, 'escalations.toast.informationProvided'],
    [{ kind: 'resolve', text: 'Corregido' } as const, '/api/escalations/e%201/resolve', { resolution: 'Corregido' }, 'escalations.toast.resolved'],
    [{ kind: 'return', text: 'No es nuestro' } as const, '/api/escalations/e%201/return', { reason: 'No es nuestro' }, 'escalations.toast.returned'],
    [{ kind: 'redirect', text: 'Es de facturación', teamId: 'billing' } as const, '/api/escalations/e%201/redirect', { teamId: 'billing', reason: 'Es de facturación' }, 'escalations.toast.redirected'],
    [{ kind: 'note', text: 'Revisando' } as const, '/api/escalations/e%201/notes', { body: 'Revisando' }, 'escalations.toast.noteAdded'],
  ])('%o', (action, url, body, successKey) => {
    expect(escalationRequestOf('e 1', action)).toEqual({ url, ...(body === undefined ? {} : { body }), successKey });
  });
});
