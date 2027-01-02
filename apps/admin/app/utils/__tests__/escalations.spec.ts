import { describe, expect, it } from 'vitest';
import type { AgentMe, Escalation, Team } from '@tasuke/sdk';
import { createLookup } from '../directory';
import type { EscalationSummary } from '@tasuke/sdk';
import {
  canLinkTicket,
  canReplyToEscalationTickets,
  composerModes,
  canUnlinkTicket,
  escalationCapabilities,
  escalationAssignees,
  escalationRailEntries,
  escalationRequestOf,
  escalationStaffing,
  escalationTargets,
  escalationTicketsUrl,
  escalationTimeline,
  helpDeskTeams,
  isAssignedEscalation,
  isOpenEscalation,
  isOriginTicket,
  mustActOnEscalation,
  openEscalationsFirst,
  readEscalationRows,
  storeEscalationRows,
  linkCandidates,
  MAX_LINKED_TICKETS,
  notEscalatableReason,
  pendingQuestion,
  queueTeams,
  ticketLinkErrorKey,
} from '../escalations';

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
describe('the escalation entries of the rail (ADR-0134 §2)', () => {
  const entries = (path: string, query: Record<string, unknown>, hasQueue: boolean, hasHelpDesk: boolean) => escalationRailEntries({ path, query, hasQueue, hasHelpDesk });

  it('gives a specialist «Mis derivaciones» as their queue filtered to what they hold, current there and not on the plain queue', () => {
    expect(entries('/escalations', { assignee: 'me' }, true, false)).toEqual({ escalations: true, escalationsActive: false, myEscalations: true, myEscalationsTo: '/escalations?assignee=me', myEscalationsActive: true });
    expect(entries('/escalations', { assignee: 'me', layout: 'kanban' }, true, false)).toMatchObject({ escalationsActive: false, myEscalationsActive: true });
    expect(entries('/escalations', {}, true, false)).toMatchObject({ escalationsActive: true, myEscalationsActive: false });
    expect(entries('/escalations/e1', {}, true, false)).toMatchObject({ escalationsActive: true, myEscalationsActive: false });
  });

  it('keeps the help desk\'s «Mis derivaciones» page, also for an agent who has a queue too', () => {
    expect(entries('/my-escalations', {}, false, true)).toEqual({ escalations: false, escalationsActive: false, myEscalations: true, myEscalationsTo: '/my-escalations', myEscalationsActive: true });
    expect(entries('/escalations', { assignee: 'me' }, true, true)).toEqual({ escalations: true, escalationsActive: true, myEscalations: true, myEscalationsTo: '/my-escalations', myEscalationsActive: false });
  });

  it('shows neither entry to an agent with no queue and no help desk', () => {
    expect(entries('/inbox', {}, false, false)).toMatchObject({ escalations: false, myEscalations: false });
  });
});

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
  // A row places its facts around the composer by `provideInformation`: no move can be in focus when that changes, since the moves and the answer never share a state.
  it.each(['PENDING', 'IN_PROGRESS', 'AWAITING_INFORMATION', 'RESOLVED', 'RETURNED'] as const)('never offers the answer beside a move on the escalation: %s', (state) => {
    const both = agent({ teamIds: ['tech', 'desk'], memberships: [{ productId: 'p', role: 'SUPERVISOR' }] });
    const offered = escalationCapabilities(both, { productId: 'p', ownerTeamId: 'desk', teamId: 'tech', takerId: 'x', state, redirectCount: 0 });
    const moves = offered.take || offered.resolve || offered.redirect || offered.redirectLimitReached || offered.return;
    expect(offered.provideInformation && moves).toBe(false);
  });

  const member = agent();
  const desk = agent({ id: 'desk-agent', teamIds: ['desk'] });
  const supervisor = agent({ id: 'boss', memberships: [{ productId: 'p', role: 'SUPERVISOR' }] });
  const outsider = agent({ id: 'out', teamIds: ['billing'] });

  it('lets any member of the target team take a pending one, return it or redirect it, and add notes', () => {
    expect(escalationCapabilities(member, escalation())).toEqual({ take: true, requestInformation: false, provideInformation: false, resolve: false, return: true, redirect: true, redirectLimitReached: false, note: true, link: false, unlink: false });
  });

  // ADR-0130 §6: the assignment is a reservation: any member takes it, the assignee or not.
  it('lets any member of the target team take a PENDING escalation that is assigned, to them or to a colleague', () => {
    expect(escalationCapabilities(member, escalation({ state: 'PENDING', takerId: 'someone-else' })).take).toBe(true);
    expect(escalationCapabilities(member, escalation({ state: 'PENDING', takerId: 'me' })).take).toBe(true);
    expect(escalationCapabilities(desk, escalation({ state: 'PENDING', takerId: 'someone-else' })).take).toBe(false);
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
    expect(escalationCapabilities(desk, escalation({ state: 'AWAITING_INFORMATION' }))).toEqual({ take: false, requestInformation: false, provideInformation: true, resolve: false, return: false, redirect: false, redirectLimitReached: false, note: true, link: true, unlink: true });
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

  it('lets only the help desk that owns the ticket link and unlink tickets while the escalation is open (ADR-0066 §1, §5)', () => {
    for (const state of ['PENDING', 'IN_PROGRESS', 'AWAITING_INFORMATION'] as const) {
      expect(escalationCapabilities(desk, escalation({ state }))).toMatchObject({ link: true, unlink: true });
    }
    for (const state of ['RESOLVED', 'RETURNED'] as const) {
      expect(escalationCapabilities(desk, escalation({ state }))).toMatchObject({ link: false, unlink: false });
    }
    expect(escalationCapabilities(member, escalation())).toMatchObject({ link: false, unlink: false });
    expect(escalationCapabilities({ ...desk, memberships: [] }, escalation())).toMatchObject({ link: false, unlink: false });
  });
});

describe('the origin ticket of an escalation (ADR-0066 §5)', () => {
  const desk = agent({ id: 'desk-agent', teamIds: ['desk'] });
  const linked = escalation({ originTicketId: 'tk1', ticketIds: ['tk1', 'tk2'] });

  it('is the one the API names, else the first linked one', () => {
    expect(isOriginTicket(linked, 'tk1')).toBe(true);
    expect(isOriginTicket(linked, 'tk2')).toBe(false);
    expect(isOriginTicket(escalation({ originTicketId: undefined, ticketIds: ['tk3', 'tk1'] }), 'tk3')).toBe(true);
  });

  it('is never offered to unlink; any other ticket is, to the help desk while the escalation is open', () => {
    expect(canUnlinkTicket(desk, linked, 'tk2')).toBe(true);
    expect(canUnlinkTicket(desk, linked, 'tk1')).toBe(false);
    expect(canUnlinkTicket(desk, { ...linked, state: 'RESOLVED' }, 'tk2')).toBe(false);
    expect(canUnlinkTicket(agent(), linked, 'tk2')).toBe(false);
  });
});

describe('the open escalations a ticket can be linked to (ADR-0066 §2, §7)', () => {
  const ticket = { id: 'tk9', productId: 'p', ownerTeamId: 'desk' };
  const summary = (id: string, overrides: Partial<EscalationSummary> = {}): EscalationSummary => ({
    id,
    productId: 'p',
    ownerTeamId: 'desk',
    teamId: 'tech',
    ticketIds: ['tk1'],
    tickets: [],
    state: 'PENDING',
    level: 2,
    redirectCount: 0,
    takerId: null,
    openedAt: '2026-10-13T10:00:00.000Z',
    legStartedAt: '2026-10-13T10:00:00.000Z',
    ...overrides,
  });

  it('are the open ones of the same product and help desk that do not have the ticket yet, in the order they came', () => {
    const candidates = linkCandidates(ticket, [
      summary('a'),
      summary('closed', { state: 'RESOLVED' }),
      summary('b', { state: 'AWAITING_INFORMATION' }),
      summary('other-product', { productId: 'q' }),
      summary('other-desk', { ownerTeamId: 'desk-2' }),
      summary('has-it', { ticketIds: ['tk1', 'tk9'] }),
      summary('a'),
    ]);
    expect(candidates.map((candidate) => candidate.id)).toEqual(['a', 'b']);
  });

  it('leave out an escalation that already has as many tickets as it can keep', () => {
    const full = Array.from({ length: MAX_LINKED_TICKETS }, (_, index) => `t${String(index)}`);
    expect(linkCandidates(ticket, [summary('full', { ticketIds: full })])).toEqual([]);
    expect(linkCandidates(ticket, [summary('room', { ticketIds: full.slice(1) })])).toHaveLength(1);
  });
});

// ADR-0191 §5: an escalation is of the customer of the ticket it was opened for. The list names its tickets, and the page says it of the escalation.
describe('an escalation whose customer has their data frozen', () => {
  const frozenAt = '2026-10-08T07:00:00.000Z';
  const supervisor = agent({ teamIds: ['desk', 'tech'], memberships: [{ productId: 'p', role: 'SUPERVISOR' }] });
  const named = (id: string, over: Partial<Escalation['tickets'][number]> = {}) => ({ id, number: 'IBU-1', subject: null, excerpt: '', priority: 'NORMAL' as const, ...over });

  it('offers nothing to anybody, whoever says it', () => {
    for (const frozen of [escalation({ frozenAt }), escalation({ ticketIds: ['tk1', 'tk2'], tickets: [named('tk2'), named('tk1', { frozenAt })] })]) {
      expect(Object.values(escalationCapabilities(supervisor, frozen)).filter(Boolean)).toEqual([]);
      expect(escalationStaffing(supervisor, { ...frozen, takerId: 'a1' })).toEqual({ assign: false, release: false });
    }
  });

  it('offers a reply to its tickets while one of them takes it', () => {
    const reply = (...tickets: Escalation['tickets'][number][]) => canReplyToEscalationTickets(supervisor, escalation({ ticketIds: tickets.map(({ id }) => id), tickets }));
    expect([reply(named('tk1', { frozenAt })), reply(named('tk1', { frozenAt }), named('tk2')), reply(named('tk1'))]).toEqual([false, true, true]);
  });

  it('goes on when only another of its tickets is frozen', () => {
    const shared = escalation({ state: 'PENDING', ticketIds: ['tk1', 'tk2'], tickets: [named('tk1'), named('tk2', { frozenAt })] });
    expect(escalationStaffing(supervisor, shared).assign).toBe(true);
  });
});

describe('who is offered to link a ticket (ADR-0066 §1, §2)', () => {
  const ticket = { productId: 'p', ownerTeamId: 'desk', discard: null, statusCategory: 'OPEN' };
  const desk = agent({ teamIds: ['desk'] });

  it('is the help desk that owns the ticket, on a ticket that takes escalations', () => {
    expect(canLinkTicket(desk, ticket)).toBe(true);
    expect(canLinkTicket(agent(), ticket)).toBe(false);
    expect(canLinkTicket({ ...desk, memberships: [] }, ticket)).toBe(false);
    expect(canLinkTicket(desk, { ...ticket, statusCategory: 'SOLVED' })).toBe(false);
    expect(canLinkTicket(desk, { ...ticket, discard: { reason: 'SPAM' } })).toBe(false);
    expect(canLinkTicket(desk, { ...ticket, erasedAt: '2026-10-08T07:00:00.000Z' })).toBe(false); // ADR-0191 §4
    expect(canLinkTicket(desk, { ...ticket, frozenAt: '2026-10-08T07:00:00.000Z' })).toBe(false); // ADR-0191 §5
    expect(notEscalatableReason({ ...ticket, frozenAt: '2026-10-08T07:00:00.000Z' })).toBe('FROZEN');
  });
});

describe('the requests and refusals of linking a ticket (ADR-0066 §6)', () => {
  it('link at the tickets of the escalation, and unlink at the ticket itself', () => {
    expect(escalationTicketsUrl('e 1')).toBe('/api/escalations/e%201/tickets');
    expect(escalationTicketsUrl('e1', 'tk/2')).toBe('/api/escalations/e1/tickets/tk%2F2');
  });

  const known = new Set([
    'escalations.link.notLinkable.OTHER_PRODUCT',
    'escalations.link.notLinkable.SOLVED',
    'escalations.link.limitReached',
    'escalations.unlink.origin',
    'errors.CONCURRENT_MODIFICATION',
    'errors.UNKNOWN',
  ]);
  const has = (key: string): boolean => known.has(key);

  it('say why a ticket cannot be linked by its reason, and fall back to the code when the reason has no words', () => {
    expect(ticketLinkErrorKey('TICKET_NOT_LINKABLE', 'OTHER_PRODUCT', has)).toBe('escalations.link.notLinkable.OTHER_PRODUCT');
    expect(ticketLinkErrorKey('TICKET_NOT_LINKABLE', 'SOLVED', has)).toBe('escalations.link.notLinkable.SOLVED');
    expect(ticketLinkErrorKey('TICKET_NOT_LINKABLE', 'SOMETHING_NEW', has)).toBe('errors.UNKNOWN');
  });

  it('say the escalation is full, the origin stays, and anything else by its code', () => {
    expect(ticketLinkErrorKey('ESCALATION_LIMIT_REACHED', undefined, has)).toBe('escalations.link.limitReached');
    expect(ticketLinkErrorKey('TICKET_NOT_UNLINKABLE', 'ORIGIN', has)).toBe('escalations.unlink.origin');
    expect(ticketLinkErrorKey('CONCURRENT_MODIFICATION', undefined, has)).toBe('errors.CONCURRENT_MODIFICATION');
    expect(ticketLinkErrorKey('NEVER_HEARD_OF', undefined, has)).toBe('errors.UNKNOWN');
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

describe('the activity of an escalation, as one thread', () => {
  const asked = { id: 'q1', question: '¿Qué versión?', askedAt: '2026-10-13T11:00:00.000Z', askedBy: 'tomas', answer: 'La 4.2', answeredAt: '2026-10-13T13:00:00.000Z', answeredBy: 'ada' };
  const open = { id: 'q2', question: '¿Desde cuándo?', askedAt: '2026-10-13T14:00:00.000Z', askedBy: 'tomas', answer: null, answeredAt: null, answeredBy: null };
  const legs = [
    { teamId: 'billing', level: 3, reason: null, startedAt: '2026-10-13T10:00:00.000Z', takenAt: null, takenBy: null },
    { teamId: 'tech', level: 2, reason: 'Es técnico', startedAt: '2026-10-13T12:00:00.000Z', takenAt: null, takenBy: null },
  ];

  it('interleaves questions, answers, notes, redirects and the closure by when they happened', () => {
    const items = escalationTimeline(
      escalation({
        legs,
        informationRequests: [asked, open],
        notes: [{ id: 'n1', authorId: 'ada', body: 'Usa Android', createdAt: '2026-10-13T12:30:00.000Z' }],
        closure: { kind: 'RESOLVED', by: 'tomas', at: '2026-10-13T15:00:00.000Z', text: 'Corregido' },
      }),
    );
    expect(items.map((item) => item.kind)).toEqual(['question', 'redirect', 'note', 'answer', 'question', 'closure']);
    const redirect = items[1];
    expect(redirect?.kind === 'redirect' ? redirect.fromTeamId : undefined).toBe('billing'); // the team it left, said with the one it went to
    const [first, , , , second] = items;
    expect([first, second].map((item) => (item?.kind === 'question' ? item.teamId : undefined))).toEqual(['billing', 'tech']); // who asked: the team it was at then
  });

  it('leaves out the first leg, which is the escalation being opened, and an answer that never came', () => {
    const items = escalationTimeline(escalation({ legs: legs.slice(0, 1), informationRequests: [open] }));
    expect(items.map((item) => item.kind)).toEqual(['question']);
  });

  it('keeps an answer without its moment right under its question', () => {
    const items = escalationTimeline(
      escalation({
        informationRequests: [{ ...asked, answeredAt: null }],
        notes: [{ id: 'n1', authorId: 'ada', body: 'Nota', createdAt: '2026-10-13T11:00:00.000Z' }],
      }),
    );
    expect(items.map((item) => item.kind)).toEqual(['question', 'answer', 'note']);
  });

  it('is empty for an escalation nobody has written in yet', () => {
    expect(escalationTimeline(escalation())).toEqual([]);
  });

  // A moment that cannot be read has no place in time: it goes after every dated entry, in the order it was given, whatever the engine's sort does with it.
  it('puts the entries whose moment cannot be read after the dated ones, in the order they were given', () => {
    const items = escalationTimeline(
      escalation({
        informationRequests: [{ ...open, askedAt: '2026-10-13T14:00:00.000Z' }],
        notes: [
          { id: 'bad-1', authorId: 'ada', body: 'Primera', createdAt: 'not a date' },
          { id: 'n2', authorId: 'ada', body: 'Fechada', createdAt: '2026-10-13T12:00:00.000Z' },
          { id: 'bad-2', authorId: 'ada', body: 'Segunda', createdAt: '' },
        ],
      }),
    );
    expect(items.map((item) => (item.kind === 'note' ? item.note.id : item.kind))).toEqual(['n2', 'question', 'bad-1', 'bad-2']);
  });

  it('marks the question waiting for the help desk, and only while the escalation waits for it', () => {
    const waiting = escalationTimeline(escalation({ state: 'AWAITING_INFORMATION', informationRequests: [asked, open] }));
    expect(waiting.filter((item) => item.kind === 'question').map((item) => (item.kind === 'question' ? item.pending : undefined))).toEqual([false, true]);
    const notWaiting = escalationTimeline(escalation({ state: 'IN_PROGRESS', informationRequests: [open] }));
    expect(notWaiting.map((item) => (item.kind === 'question' ? item.pending : undefined))).toEqual([false]);
  });
});

// The composer at the foot of the activity: what the agent may write, and what it writes by default.
describe('the modes of the escalation composer', () => {
  const none = { take: false, requestInformation: false, provideInformation: false, resolve: false, return: false, redirect: false, redirectLimitReached: false, note: false, link: false, unlink: false };

  it('offers a note to anyone who may add one, and a note is the default', () => {
    expect(composerModes({ ...none, note: true })).toEqual(['note']);
  });

  it('lets the team it is at turn the text into a question for the help desk, a note still being the default', () => {
    expect(composerModes({ ...none, note: true, requestInformation: true })).toEqual(['note', 'request-information']);
  });

  it('answers the waiting question by default for the help desk, a note still being possible', () => {
    expect(composerModes({ ...none, note: true, provideInformation: true })).toEqual(['provide-information', 'note']);
  });

  it('offers nothing to whoever may not write', () => {
    expect(composerModes(none)).toEqual([]);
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

describe('the request of assigning and releasing an escalation (ADR-0071 §8, §9)', () => {
  it('assigns with a PUT of the agent, and releases with a POST without words', () => {
    expect(escalationRequestOf('e 1', { kind: 'assign', agentId: 'sara' })).toEqual({ url: '/api/escalations/e%201/assignee', method: 'PUT', body: { agentId: 'sara' }, successKey: 'escalations.toast.assigned' });
    expect(escalationRequestOf('e 1', { kind: 'release' })).toEqual({ url: '/api/escalations/e%201/release', successKey: 'escalations.toast.released' });
  });
});

// ADR-0071 §2, §9: the team it is at and the SUPERVISORs and above of the product, never the help desk for being it. The API decides.
describe('who the panel offers to assign and release an escalation', () => {
  const member = agent();
  const desk = agent({ id: 'desk-agent', teamIds: ['desk'] });
  const productSupervisor = agent({ id: 'boss', teamIds: [], memberships: [{ productId: 'p', role: 'SUPERVISOR' }] });
  const productAdmin = agent({ id: 'admin', teamIds: [], memberships: [{ productId: 'p', role: 'PRODUCT_ADMIN' }] });
  const otherProduct = agent({ id: 'other', memberships: [{ productId: 'q', role: 'SUPERVISOR' }] });

  it('offers a member to assign an open escalation, and to release one somebody holds while it is worked', () => {
    expect(escalationStaffing(member, escalation())).toEqual({ assign: true, release: false });
    expect(escalationStaffing(member, escalation({ state: 'IN_PROGRESS', takerId: 'sara' }))).toEqual({ assign: true, release: true });
    expect(escalationStaffing(member, escalation({ state: 'AWAITING_INFORMATION', takerId: 'sara' }))).toEqual({ assign: true, release: true });
    expect(escalationStaffing(member, escalation({ state: 'AWAITING_INFORMATION', takerId: null }))).toEqual({ assign: true, release: false });
  });

  // ADR-0130 §4: letting go of an assignment nobody took.
  it('offers to release a PENDING escalation that is assigned, but not one nobody holds', () => {
    expect(escalationStaffing(member, escalation({ state: 'PENDING', takerId: 'sara' }))).toEqual({ assign: true, release: true });
    expect(escalationStaffing(productSupervisor, escalation({ state: 'PENDING', takerId: 'sara' }))).toEqual({ assign: true, release: true });
    expect(escalationStaffing(member, escalation({ state: 'PENDING', takerId: null }))).toEqual({ assign: true, release: false });
  });

  // ADR-0130 §6: assigned, not taken: PENDING with a holder.
  it('tells an escalation that is only assigned (PENDING with a holder) from one that was taken', () => {
    expect(isAssignedEscalation(escalation({ state: 'PENDING', takerId: 'sara' }))).toBe(true);
    expect(isAssignedEscalation(escalation({ state: 'PENDING', takerId: null }))).toBe(false);
    expect(isAssignedEscalation(escalation({ state: 'IN_PROGRESS', takerId: 'sara' }))).toBe(false);
    expect(isAssignedEscalation(escalation({ state: 'AWAITING_INFORMATION', takerId: 'sara' }))).toBe(false);
  });

  it('offers the same to a SUPERVISOR or more of the product outside the team', () => {
    expect(escalationStaffing(productSupervisor, escalation({ state: 'IN_PROGRESS', takerId: 'me' }))).toEqual({ assign: true, release: true });
    expect(escalationStaffing(productAdmin, escalation())).toEqual({ assign: true, release: false });
  });

  it('offers nothing to the help desk, to another product, or once it is closed', () => {
    expect(escalationStaffing(desk, escalation({ state: 'IN_PROGRESS', takerId: 'me' }))).toEqual({ assign: false, release: false });
    expect(escalationStaffing(otherProduct, escalation({ state: 'IN_PROGRESS', takerId: 'me' }))).toEqual({ assign: false, release: false });
    expect(escalationStaffing(member, escalation({ state: 'RESOLVED', takerId: 'me' }))).toEqual({ assign: false, release: false });
  });

  it('lists the active members of the team it is at by name, but who holds it', () => {
    const lookup = createLookup({
      defaultNewStatusId: '',
      statuses: [],
      topics: [],
      teams: [{ id: 'tech', name: 'Tecnología', level: 2, helpDesk: false, memberIds: ['tomas', 'sara', 'gone', 'unknown'], productId: 'p' }],
      agents: [
        { id: 'tomas', displayName: 'Tomás', active: true },
        { id: 'sara', displayName: 'Sara', active: true },
        { id: 'gone', displayName: 'Ida', active: false },
      ],
      companies: [],
    });
    expect(escalationAssignees(lookup, escalation()).map((agent) => agent.id)).toEqual(['sara', 'tomas']);
    expect(escalationAssignees(lookup, escalation({ takerId: 'sara', state: 'IN_PROGRESS' })).map((agent) => agent.id)).toEqual(['tomas']);
    expect(escalationAssignees(lookup, escalation({ teamId: 'billing' }))).toEqual([]);
  });

  // ADR-0134 §3: the logged-in agent first when they are among the candidates.
  it('puts the logged-in agent first when they are among the members, then the others by name', () => {
    const lookup = createLookup({
      defaultNewStatusId: '',
      statuses: [],
      topics: [],
      teams: [{ id: 'tech', name: 'Tecnología', level: 2, helpDesk: false, memberIds: ['tomas', 'sara', 'zoe'], productId: 'p' }],
      agents: [
        { id: 'tomas', displayName: 'Tomás', active: true },
        { id: 'sara', displayName: 'Sara', active: true },
        { id: 'zoe', displayName: 'Zoe', active: true },
      ],
      companies: [],
    });
    expect(escalationAssignees(lookup, escalation(), 'zoe').map((agent) => agent.id)).toEqual(['zoe', 'sara', 'tomas']);
    expect(escalationAssignees(lookup, escalation(), 'nobody').map((agent) => agent.id)).toEqual(['sara', 'tomas', 'zoe']);
    expect(escalationAssignees(lookup, escalation({ takerId: 'zoe', state: 'IN_PROGRESS' }), 'zoe').map((agent) => agent.id)).toEqual(['sara', 'tomas']);
  });
});

describe('the rows of the escalations of a ticket', () => {
  const memory = (initial: Record<string, string> = {}) => {
    const values = new Map(Object.entries(initial));
    return { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => void values.set(key, value), values };
  };

  it('asks the viewer to act only when they can take it, resolve it or answer it', () => {
    const none = { take: false, resolve: false, provideInformation: false };
    expect(mustActOnEscalation(none)).toBe(false);
    expect(mustActOnEscalation({ ...none, take: true })).toBe(true);
    expect(mustActOnEscalation({ ...none, resolve: true })).toBe(true);
    expect(mustActOnEscalation({ ...none, provideInformation: true })).toBe(true);
  });

  it('puts the open ones first and keeps the order within each', () => {
    const states = ['RESOLVED', 'PENDING', 'RETURNED', 'AWAITING_INFORMATION', 'IN_PROGRESS'].map((state) => ({ state }));
    expect(openEscalationsFirst(states).map(({ state }) => state)).toEqual(['PENDING', 'AWAITING_INFORMATION', 'IN_PROGRESS', 'RESOLVED', 'RETURNED']);
  });

  it('keeps the choice per agent and ticket, and gives it back', () => {
    const storage = memory();
    storeEscalationRows('ada', 'tk1', { e1: false }, storage);
    expect(readEscalationRows('ada', 'tk1', storage)).toEqual({ e1: false });
    expect(readEscalationRows('ada', 'tk2', storage)).toEqual({});
    expect(readEscalationRows('tomas', 'tk1', storage)).toEqual({});
  });

  it.each([['not json', '{'], ['not an object', '[true]'], ['a value that is not a choice', '{"e1":"yes"}']])('forgets what it cannot read: %s', (_name, stored) => {
    expect(readEscalationRows('ada', 'tk1', memory({ 'tasuke.ticket.escalation-rows.ada.tk1': stored }))).toEqual({});
  });

  it('survives a browser that denies the storage on reading the global itself', () => {
    const own = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage');
    Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, get: () => { throw new DOMException('denied', 'SecurityError'); } });
    try {
      expect(readEscalationRows('ada', 'tk1')).toEqual({});
      expect(() => storeEscalationRows('ada', 'tk1', { e1: true })).not.toThrow();
    } finally {
      if (own === undefined) Reflect.deleteProperty(globalThis, 'sessionStorage');
      else Object.defineProperty(globalThis, 'sessionStorage', own);
    }
  });

  it('survives a storage that refuses', () => {
    const refusing = { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('denied'); } };
    expect(readEscalationRows('ada', 'tk1', refusing)).toEqual({});
    expect(() => storeEscalationRows('ada', 'tk1', { e1: true }, refusing)).not.toThrow();
    expect(readEscalationRows('ada', 'tk1', null)).toEqual({});
  });
});
