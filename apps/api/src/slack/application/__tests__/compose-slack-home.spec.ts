import { describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { EscalationSummaryRow } from '../../../escalations/application/escalation-queries.js';
import { EscalationQueueNotAllowedError } from '../../../escalations/domain/escalation.errors.js';
import type { AgentActorRef } from '../../../identity/application/actor-ref.assembler.js';
import type { DomainError } from '../../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../../shared/kernel/result.js';
import type { Result } from '../../../shared/kernel/result.js';
import type { TicketListItem } from '../../../ticketing/application/list-tickets.js';
import { ComposeSlackHome, homeSlaBadgeOf } from '../compose-slack-home.js';
import type { HomeTeam } from '../compose-slack-home.js';
import type { TicketDigest } from '../ports/slack-threads.js';

const NOW = new Date('2026-10-20T14:00:00.000Z');
const PRODUCT = '00000000-0000-7000-8000-0000000000a1';
const HELP_DESK = '00000000-0000-7000-8000-0000000000b1';
const TECH = '00000000-0000-7000-8000-0000000000b2';
const BILLING = '00000000-0000-7000-8000-0000000000b3';
const ADA: AgentActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-0000000000a9', tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'AGENT' }], teamIds: [HELP_DESK, TECH, BILLING] };
const ticketId = (n: number): string => `00000000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const escalationId = (n: number): string => `00000000-0000-7000-8000-e${String(n).padStart(11, '0')}`;

const ticketItem = (n: number, overrides: Partial<TicketListItem> = {}): TicketListItem =>
  ({
    id: ticketId(n),
    number: `IBU-${1000 + n}`,
    productId: PRODUCT,
    ownerTeamId: HELP_DESK,
    assigneeId: ADA.agentId,
    statusId: 's1',
    statusCategory: 'OPEN',
    priority: 'NORMAL',
    topicId: null,
    tagIds: [],
    companyTagIds: [],
    source: 'EMAIL',
    contact: { contactId: 'c1', displayName: 'ana@acme.example', companyId: null },
    createdAt: NOW,
    lastMessageAt: NOW,
    messageCount: 1,
    subject: 'Raw subject ana@acme.example',
    excerpt: 'Hola, soy ana@acme.example',
    discard: null,
    workflowVersion: 1,
    ...overrides,
  });

const escalationItem = (n: number, overrides: Partial<EscalationSummaryRow> = {}): EscalationSummaryRow =>
  ({
    id: escalationId(n),
    productId: PRODUCT,
    ticketIds: [ticketId(n)],
    ownerTeamId: HELP_DESK,
    state: 'PENDING',
    teamId: TECH,
    level: 2,
    takerId: null,
    redirectCount: 0,
    openedAt: NOW,
    legStartedAt: NOW,
    levelSla: null,
    levelSlaDueKey: new Date(NOW.getTime() + n * 60_000),
    closedAt: null,
    tickets: [{ id: ticketId(n), number: `IBU-${1000 + n}`, subject: 'Raw', excerpt: 'Raw', priority: 'NORMAL' }],
    sla: null,
    ...overrides,
  });

const digest = (id: string): TicketDigest => ({
  excerptAsSubject: false,
  id,
  number: `IBU-${1000 + Number(id.slice(-4))}`,
  productId: PRODUCT,
  productName: 'iBuilder',
  subject: 'Working subject [correo del cliente]',
  contactName: 'Ana Pérez',
  companyName: 'Acme',
  assigneeName: 'Ada',
  statusCategory: 'OPEN',
});

type Page<T> = Result<{ readonly items: readonly T[]; readonly nextCursor: string | null }, DomainError>;

/** A read that records what it was asked and answers what the test set; `fail` makes it throw, as an unavailable store does. */
class Read<Q, T> {
  readonly calls: Q[] = [];
  answer: (query: Q) => Page<T> = () => Ok({ items: [], nextCursor: null });
  fail = false;
  execute = (query: Q): Promise<never> => {
    this.calls.push(query);
    if (this.fail) return Promise.reject(new Error('store down'));
    return Promise.resolve(this.answer(query) as never);
  };
}

const TEAMS: Record<string, HomeTeam> = {
  [HELP_DESK]: { name: 'Mesa de ayuda', level: 1, productId: PRODUCT },
  [TECH]: { name: 'Tecnología', level: 2, productId: PRODUCT },
  [BILLING]: { name: 'Facturación', level: 2, productId: PRODUCT },
};

type CountAnswer = Result<{ readonly counts: readonly { readonly statusId: string; readonly count: number; readonly capped: boolean }[] }, DomainError>;

/** The counts by status of the inbox (ADR-0064 §5): records what it was asked and answers what the test set. */
class Count {
  readonly calls: object[] = [];
  answer: () => CountAnswer = () => Ok({ counts: [] });
  fail = false;
  execute = (query: object): Promise<never> => {
    this.calls.push(query);
    if (this.fail) return Promise.reject(new Error('store down'));
    return Promise.resolve(this.answer() as never);
  };
}

function setup(teams: Record<string, HomeTeam> = TEAMS) {
  // ListTickets serves sections 1, 2 and 3: each read goes to its own fake, by the filter that tells it.
  const atRisk = new Read<object, TicketListItem>();
  const tickets = new Read<object, TicketListItem>();
  const pending = new Read<object, TicketListItem>();
  // ADR-0121 §7: a viewer's product tickets are the only read with a product and no assignee.
  const products = new Read<{ readonly productId?: string }, TicketListItem>();
  const listTickets = {
    execute: (query: { readonly slaAtRisk?: boolean; readonly syncRole?: string; readonly productId?: string; readonly assignees?: readonly string[] }): Promise<never> =>
      (query.productId !== undefined && query.assignees === undefined ? products : query.slaAtRisk === true ? atRisk : query.syncRole !== undefined ? pending : tickets).execute(query),
  };
  const counts = new Count();
  const mine = new Read<object, EscalationSummaryRow>();
  const queues = new Read<{ readonly teamId: string }, EscalationSummaryRow>();
  const logger = new FakeAppLogger();
  const compose = new ComposeSlackHome({
    listTickets,
    countTickets: counts,
    myEscalations: mine,
    teamEscalations: queues,
    digests: { ticketOf: (id) => Promise.resolve(digest(id)) },
    teams: { teamOf: (id) => Promise.resolve(teams[id]) },
    clock: new FakeClock(NOW),
    logger,
  });
  return { atRisk, tickets, pending, products, counts, mine, queues, logger, compose };
}

/** ADR-0074 §1, §2: the Home is read as the agent, with the panel's own use cases and policies; each section on its own. */
describe('ComposeSlackHome', () => {
  it('reads my open tickets in the inbox order, one more than it shows, with the facts the threads show', async () => {
    const { tickets, compose } = setup();
    tickets.answer = () => Ok({ items: [1, 2, 3, 4, 5, 6].map((n) => ticketItem(n)), nextCursor: 'next' });

    const home = await compose.execute({ actor: ADA });

    expect(tickets.calls).toEqual([{ actor: ADA, assignees: ['me'], statusCategories: ['NEW', 'OPEN', 'WAITING_CUSTOMER', 'ON_HOLD'], sort: 'triage', limit: 6 }]);
    expect(home.at).toEqual(NOW);
    expect(home.myTickets).toMatchObject({ kind: 'ROWS', more: true });
    const rows = home.myTickets.kind === 'ROWS' ? home.myTickets.rows : [];
    expect(rows).toHaveLength(5);
    expect(rows[0]?.ticket).toEqual({ ticketId: ticketId(1), number: 'IBU-1001', productName: 'iBuilder', subject: 'Working subject [correo del cliente]', contactName: 'Ana Pérez', companyName: 'Acme' });
    // Golden rule 7: the list's own subject, excerpt and contact display name never reach the Home: only the digest's.
    expect(JSON.stringify(home)).not.toContain('acme.example');
  });

  it('reads the escalations assigned to me as help desk, and marks none as mine to take', async () => {
    const { mine, compose } = setup();
    mine.answer = () => Ok({ items: [escalationItem(1, { state: 'AWAITING_INFORMATION', ticketIds: [ticketId(1), ticketId(7)] })], nextCursor: null });

    const home = await compose.execute({ actor: ADA });

    expect(mine.calls).toEqual([{ actor: ADA, scope: 'assigned', limit: 6 }]);
    expect(home.myEscalations).toEqual({
      kind: 'ROWS',
      more: false,
      rows: [{ escalationId: escalationId(1), productId: PRODUCT, ticket: expect.objectContaining({ ticketId: ticketId(1), contactName: 'Ana Pérez' }), state: 'AWAITING_INFORMATION', teamName: 'Tecnología', level: 2, sla: null, linkedTickets: 2, yours: false, takeable: false }],
    });
  });

  it('reads the queue of each specialist team of mine, nearest due first, with the ones I took marked', async () => {
    const { queues, compose } = setup();
    queues.answer = (query) =>
      Ok(
        query.teamId === TECH
          ? { items: [escalationItem(3), escalationItem(5, { takerId: ADA.agentId, state: 'IN_PROGRESS' })], nextCursor: null }
          : { items: [escalationItem(4, { teamId: BILLING })], nextCursor: null },
      );

    const home = await compose.execute({ actor: ADA });

    // The help desk team is not a specialist queue; a supervisor's queues of teams they are not in are never read.
    expect(queues.calls.map((call) => call.teamId)).toEqual([TECH, BILLING]);
    expect(queues.calls[0]).toEqual({ actor: ADA, teamId: TECH, limit: 6 });
    expect(home.teamIds).toEqual([TECH, BILLING]);
    expect(home.teamProductId).toBe(PRODUCT);
    const rows = home.teamEscalations.kind === 'ROWS' ? home.teamEscalations.rows : [];
    expect(rows.map((row) => [row.escalationId, row.teamName, row.yours])).toEqual([
      [escalationId(3), 'Tecnología', false],
      [escalationId(4), 'Facturación', false],
      [escalationId(5), 'Tecnología', true],
    ]);
  });

  // ADR-0074 §2: the panel opens a link in the product it names; a queue link names one only when every team read is in that product.
  it('names the product of each row, and of the queues only when the teams read share one', async () => {
    const OTHER = '00000000-0000-7000-8000-0000000000a2';
    const { queues, compose } = setup({ ...TEAMS, [BILLING]: { name: 'Facturación', level: 2, productId: OTHER } });
    queues.answer = (query) => Ok({ items: [query.teamId === TECH ? escalationItem(3) : escalationItem(4, { teamId: BILLING, productId: OTHER })], nextCursor: null });

    const both = await compose.execute({ actor: ADA });

    expect(both.teamProductId).toBeNull();
    const rows = both.teamEscalations.kind === 'ROWS' ? both.teamEscalations.rows : [];
    expect(rows.map((row) => [row.escalationId, row.productId])).toEqual([
      [escalationId(3), PRODUCT],
      [escalationId(4), OTHER],
    ]);

    queues.answer = (query) => (query.teamId === TECH ? Ok({ items: [escalationItem(3)], nextCursor: null }) : Err(new EscalationQueueNotAllowedError()));
    expect((await compose.execute({ actor: ADA })).teamProductId).toBe(PRODUCT); // a queue no longer read does not count
  });

  // ADR-0074 §3: «Take escalation» is a hint, like the panel's: only a PENDING escalation at a team the agent is a member of; TakeEscalation decides.
  it('marks as takeable only the pending escalations at a team of mine', async () => {
    const { queues, compose } = setup();
    const outsider: AgentActorRef = { ...ADA, teamIds: [HELP_DESK, TECH] };
    queues.answer = () => Ok({ items: [escalationItem(1), escalationItem(2, { state: 'IN_PROGRESS', takerId: 'someone' }), escalationItem(3, { teamId: BILLING })], nextCursor: null });

    const home = await compose.execute({ actor: outsider });

    const rows = home.teamEscalations.kind === 'ROWS' ? home.teamEscalations.rows : [];
    expect(rows.map((row) => [row.escalationId, row.takeable])).toEqual([
      [escalationId(1), true],
      [escalationId(2), false],
      [escalationId(3), false], // at a team the agent is not a member of
    ]);
  });

  // ADR-0130 §6: «Take escalation» stays on a PENDING one that is assigned, for the assignee and for any other member; it is «Yours» to the assignee only.
  it('keeps a pending escalation takeable when it is assigned, and marks it as mine only for its assignee', async () => {
    const { queues, compose } = setup();
    queues.answer = (query) => Ok({ items: query.teamId === TECH ? [escalationItem(1, { takerId: ADA.agentId }), escalationItem(2, { takerId: 'someone' })] : [], nextCursor: null });

    const home = await compose.execute({ actor: ADA });

    const rows = home.teamEscalations.kind === 'ROWS' ? home.teamEscalations.rows : [];
    expect(rows.map((row) => [row.escalationId, row.state, row.yours, row.takeable])).toEqual([
      [escalationId(1), 'PENDING', true, true],
      [escalationId(2), 'PENDING', false, true],
    ]);
  });

  // ADR-0074 §3, ADR-0066 §1: «Link to an escalation» is a hint for the help desk that owns the ticket; LinkTicketToEscalation decides.
  it('marks as linkable only my tickets owned by a help desk team of mine', async () => {
    const { tickets, compose } = setup();
    tickets.answer = () => Ok({ items: [ticketItem(1), ticketItem(2, { ownerTeamId: TECH }), ticketItem(3, { ownerTeamId: '00000000-0000-7000-8000-0000000000ff' })], nextCursor: null });

    const home = await compose.execute({ actor: ADA });

    const rows = home.myTickets.kind === 'ROWS' ? home.myTickets.rows : [];
    expect(rows.map((row) => [row.ticket.ticketId, row.linkable])).toEqual([
      [ticketId(1), true],
      [ticketId(2), false], // a specialist team of mine does not own customers
      [ticketId(3), false],
    ]);
  });

  // ADR-0135 §4: a missing or suspended first-response clock reaches the Home as `null` and is left out of the badge, which then reads the resolution alone.
  it('shows the badge of the resolution alone for a ticket without a live first-response clock', async () => {
    const { tickets, compose } = setup();
    const view = (state: string, standing: string) => ({ state, standing, dueAt: new Date(NOW.getTime() + 3_600_000), breachedAt: null, metAt: null }) as NonNullable<TicketListItem['sla']>['resolution'];
    tickets.answer = () =>
      Ok({
        items: [
          ticketItem(1, { sla: { firstResponse: view('RUNNING', 'BREACHED'), resolution: view('RUNNING', 'ON_TIME') } }),
          ticketItem(2, { sla: { firstResponse: null, resolution: view('RUNNING', 'ON_TIME') } }),
        ],
        nextCursor: null,
      });

    const home = await compose.execute({ actor: ADA });

    const rows = home.myTickets.kind === 'ROWS' ? home.myTickets.rows : [];
    expect(rows.map((row) => row.sla?.tone)).toEqual(['BREACHED', 'ON_TIME']); // with both clocks as before; without the first response, the resolution's
  });

  // ADR-0136 §4: a missing or suspended take reaches the Home as `take: null` and is left out of the badge, which then reads the time to resolve alone.
  it('shows the badge of the time to resolve alone for an escalation without a live take clock', async () => {
    const { queues, compose } = setup();
    const view = (state: string, standing: string) => ({ state, standing, dueAt: new Date(NOW.getTime() + 3_600_000), breachedAt: null, metAt: null }) as NonNullable<NonNullable<EscalationSummaryRow['sla']>['take']>;
    queues.answer = (query) =>
      Ok({
        items:
          query.teamId === TECH
            ? [escalationItem(1, { sla: { take: view('RUNNING', 'BREACHED'), resolve: view('RUNNING', 'ON_TIME') } }), escalationItem(2, { sla: { take: null, resolve: view('RUNNING', 'ON_TIME') } })]
            : [],
        nextCursor: null,
      });

    const home = await compose.execute({ actor: ADA });

    const rows = home.teamEscalations.kind === 'ROWS' ? home.teamEscalations.rows : [];
    expect(rows.map((row) => row.sla?.tone)).toEqual(['BREACHED', 'ON_TIME']); // with both clocks as before; without the take, the time to resolve's
  });

  it('says there are more team escalations when the queues hold more than five together', async () => {
    const { queues, compose } = setup();
    queues.answer = (query) => Ok({ items: (query.teamId === TECH ? [1, 2, 3] : [4, 5, 6]).map((n) => escalationItem(n)), nextCursor: null });

    const home = await compose.execute({ actor: ADA });

    expect(home.teamEscalations).toMatchObject({ kind: 'ROWS', more: true });
    expect(home.teamEscalations.kind === 'ROWS' ? home.teamEscalations.rows : []).toHaveLength(5);
  });

  it('keeps every section on its own: a read that fails is a failed section and a refusal hides it, while the rest is read', async () => {
    const { atRisk, tickets, pending, mine, queues, logger, compose } = setup();
    tickets.fail = true;
    mine.answer = () => Err(new EscalationQueueNotAllowedError());
    queues.answer = () => Ok({ items: [escalationItem(1)], nextCursor: null });
    atRisk.answer = () => Ok({ items: [ticketItem(1)], nextCursor: null });
    pending.answer = () => Ok({ items: [ticketItem(2)], nextCursor: null });

    const home = await compose.execute({ actor: ADA });

    expect(home.myTickets).toEqual({ kind: 'FAILED' });
    expect(home.slaAtRisk).toMatchObject({ kind: 'ROWS' });
    expect(home.pendingCommunication).toMatchObject({ kind: 'ROWS' });
    expect(home.myEscalations).toEqual({ kind: 'HIDDEN' });
    expect(home.teamEscalations).toMatchObject({ kind: 'ROWS' });
    expect(logger.warnings).toHaveLength(2);
    expect(logger.warnings).toEqual(
      expect.arrayContaining([
        { event: 'slack_home_section_failed', fields: { section: 'myTickets', error: 'Error' } },
        { event: 'slack_home_section_refused', fields: { section: 'myEscalations', code: 'ESCALATION_QUEUE_NOT_ALLOWED' } },
      ]),
    );
  });

  it('leaves out a team queue the agent can no longer read, and fails the section when a queue cannot be read', async () => {
    const refused = setup();
    refused.queues.answer = (query) => (query.teamId === TECH ? Err(new EscalationQueueNotAllowedError()) : Ok({ items: [escalationItem(4, { teamId: BILLING })], nextCursor: null }));
    const home = await refused.compose.execute({ actor: ADA });
    expect(home.teamEscalations.kind === 'ROWS' ? home.teamEscalations.rows.map((row) => row.escalationId) : []).toEqual([escalationId(4)]);
    expect(home.teamIds).toEqual([BILLING]);

    const failing = setup();
    failing.queues.fail = true;
    expect((await failing.compose.execute({ actor: ADA })).teamEscalations).toEqual({ kind: 'FAILED' });
  });

  it('reads no team queue for an agent in no specialist team', async () => {
    const { queues, compose } = setup();

    const home = await compose.execute({ actor: { ...ADA, teamIds: [HELP_DESK] } });

    expect(queues.calls).toEqual([]);
    expect(home.teamEscalations).toEqual({ kind: 'HIDDEN' });
  });

  // ADR-0074 §6: the digest's subject falls back to the excerpt of the first message, which is message text: only a working subject is shown.
  it('shows no subject for a ticket without a working subject, never the excerpt of its first message', async () => {
    const { tickets, mine, compose } = setup();
    tickets.answer = () => Ok({ items: [ticketItem(1, { subject: null })], nextCursor: null });
    mine.answer = () => Ok({ items: [escalationItem(2, { tickets: [{ id: ticketId(2), number: 'IBU-1002', subject: null, excerpt: 'Raw', priority: 'NORMAL' }] })], nextCursor: null });

    const home = await compose.execute({ actor: ADA });

    expect(home.myTickets.kind === 'ROWS' ? home.myTickets.rows[0]?.ticket.subject : 'none').toBeNull();
    expect(home.myEscalations.kind === 'ROWS' ? home.myEscalations.rows[0]?.ticket?.subject : 'none').toBeNull();
  });

  it('shows a row without the ticket\'s facts when the digest is gone, never the list\'s own texts', async () => {
    const tickets = new Read<object, TicketListItem>();
    tickets.answer = () => Ok({ items: [ticketItem(1)], nextCursor: null });
    const compose = new ComposeSlackHome({
      listTickets: { execute: (query: { readonly slaAtRisk?: boolean; readonly syncRole?: string }) => (query.slaAtRisk === true || query.syncRole !== undefined ? new Read<object, TicketListItem>() : tickets).execute(query) },
      countTickets: new Count(),
      myEscalations: new Read<object, EscalationSummaryRow>(),
      teamEscalations: new Read<object, EscalationSummaryRow>(),
      digests: { ticketOf: () => Promise.resolve(undefined) },
      teams: { teamOf: () => Promise.resolve(undefined) },
      clock: new FakeClock(NOW),
      logger: new FakeAppLogger(),
    });

    const home = await compose.execute({ actor: ADA });

    expect(home.myTickets).toEqual({ kind: 'ROWS', more: false, rows: [{ ticket: { ticketId: ticketId(1), number: 'IBU-1001', productName: null, subject: null, contactName: null, companyName: null }, productId: PRODUCT, sla: null, linkable: false }] });
  });
});

/** ADR-0074 §1, §2 (rollout slice 2): sections 1 (SLA at risk or breached) and 3 (pending communication, with the unassigned count of my help desk). */
describe('ComposeSlackHome, sections 1 and 3', () => {
  const PENDING_FILTER = { assignees: ['me'], syncRole: 'PENDING_COMMUNICATION' } as const;

  it('reads my open tickets at risk or breached nearest due first, one more than it shows, before the others', async () => {
    const { atRisk, compose } = setup();
    atRisk.answer = () => Ok({ items: [1, 2, 3, 4, 5, 6].map((n) => ticketItem(n)), nextCursor: 'next' });

    const home = await compose.execute({ actor: ADA });

    expect(atRisk.calls).toEqual([{ actor: ADA, assignees: ['me'], statusCategories: ['NEW', 'OPEN', 'WAITING_CUSTOMER', 'ON_HOLD'], slaAtRisk: true, sort: 'due', limit: 6 }]);
    expect(home.slaAtRisk).toMatchObject({ kind: 'ROWS', more: true });
    expect(home.slaAtRisk.kind === 'ROWS' ? home.slaAtRisk.rows.map((row) => row.ticket.ticketId) : []).toEqual([1, 2, 3, 4, 5].map(ticketId));
  });

  it('never repeats in «My tickets» a ticket shown in section 1, and still knows whether there are others', async () => {
    const { atRisk, tickets, compose } = setup();
    atRisk.answer = () => Ok({ items: [ticketItem(2), ticketItem(4)], nextCursor: null });
    tickets.answer = () => Ok({ items: [1, 2, 3, 4, 5, 6, 7].map((n) => ticketItem(n)), nextCursor: null });

    const home = await compose.execute({ actor: ADA });

    expect(tickets.calls).toEqual([{ actor: ADA, assignees: ['me'], statusCategories: ['NEW', 'OPEN', 'WAITING_CUSTOMER', 'ON_HOLD'], sort: 'triage', limit: 8 }]); // six, plus the two shown above
    expect(home.myTickets.kind === 'ROWS' ? home.myTickets.rows.map((row) => row.ticket.ticketId) : []).toEqual([1, 3, 5, 6, 7].map(ticketId));
    expect(home.myTickets).toMatchObject({ more: false }); // five left once the two are taken out: nothing else
  });

  it('reads «My tickets» as before when section 1 fails', async () => {
    const { atRisk, tickets, compose } = setup();
    atRisk.fail = true;
    tickets.answer = () => Ok({ items: [ticketItem(1)], nextCursor: null });

    const home = await compose.execute({ actor: ADA });

    expect(home.slaAtRisk).toEqual({ kind: 'FAILED' });
    expect(tickets.calls).toEqual([expect.objectContaining({ limit: 6 })]);
    expect(home.myTickets).toMatchObject({ kind: 'ROWS', rows: [expect.objectContaining({ ticket: expect.objectContaining({ ticketId: ticketId(1) }) })] });
  });

  it('reads my tickets pending communication and how many of my help desk wait for an assignee, for a help desk agent', async () => {
    const { pending, counts, compose } = setup();
    pending.answer = () => Ok({ items: [ticketItem(8)], nextCursor: null });
    counts.answer = () => Ok({ counts: [{ statusId: 's1', count: 0, capped: false }, { statusId: 's2', count: 3, capped: false }] });

    const home = await compose.execute({ actor: ADA });

    expect(pending.calls).toEqual([{ actor: ADA, ...PENDING_FILTER, sort: 'triage', limit: 6 }]);
    expect(home.pendingCommunication).toMatchObject({ kind: 'ROWS', more: false, rows: [expect.objectContaining({ ticket: expect.objectContaining({ ticketId: ticketId(8) }) })] });
    expect(counts.calls).toEqual([{ actor: ADA, productId: PRODUCT, ownerTeamIds: [HELP_DESK], assignees: ['unassigned'], syncRole: 'PENDING_COMMUNICATION' }]);
    expect(home.pendingUnassigned).toEqual({ count: 3, capped: false, teamIds: [HELP_DESK], productId: PRODUCT });
  });

  it('says the count reached the cap, and gives no count when it cannot be read', async () => {
    const capped = setup();
    capped.counts.answer = () => Ok({ counts: [{ statusId: 's2', count: 1000, capped: true }] });
    expect((await capped.compose.execute({ actor: ADA })).pendingUnassigned).toEqual({ count: 1000, capped: true, teamIds: [HELP_DESK], productId: PRODUCT });

    const failing = setup();
    failing.counts.fail = true;
    expect((await failing.compose.execute({ actor: ADA })).pendingUnassigned).toBeNull();
    expect(failing.logger.warnings).toEqual([{ event: 'slack_home_section_failed', fields: { section: 'pendingUnassigned', error: 'Error' } }]);
  });

  it('reads no section 3 for an agent in no help desk team', async () => {
    const { pending, counts, compose } = setup();

    const home = await compose.execute({ actor: { ...ADA, teamIds: [TECH] } });

    expect(pending.calls).toEqual([]);
    expect(counts.calls).toEqual([]);
    expect(home.pendingCommunication).toEqual({ kind: 'HIDDEN' });
    expect(home.pendingUnassigned).toBeNull();
  });
});

/** ADR-0121 §7: a viewer («Lector») is never assigned nor in a team, so its Home shows the tickets of each product where it reads, without a personal queue. */
describe('ComposeSlackHome, a viewer', () => {
  const OTHER = '00000000-0000-7000-8000-0000000000a2';
  const VIEWER: AgentActorRef = { ...ADA, memberships: [{ productId: PRODUCT, role: 'VIEWER' }], teamIds: [] };

  it('reads the open tickets of its product in the inbox order, one more than it shows, and no personal section', async () => {
    const { atRisk, tickets, pending, products, mine, queues, compose } = setup();
    products.answer = () => Ok({ items: [1, 2, 3, 4, 5, 6].map((n) => ticketItem(n, { assigneeId: null })), nextCursor: 'next' });

    const home = await compose.execute({ actor: VIEWER });

    expect(products.calls).toEqual([{ actor: VIEWER, productId: PRODUCT, statusCategories: ['NEW', 'OPEN', 'WAITING_CUSTOMER', 'ON_HOLD'], sort: 'triage', limit: 6 }]);
    expect([atRisk.calls, tickets.calls, pending.calls, queues.calls]).toEqual([[], [], [], []]);
    expect(mine.calls).toHaveLength(1); // a refusal hides it; the policy decides, never the Home
    expect([home.slaAtRisk, home.myTickets, home.pendingCommunication]).toEqual([{ kind: 'HIDDEN' }, { kind: 'HIDDEN' }, { kind: 'HIDDEN' }]);
    expect(home.productTickets).toHaveLength(1);
    const read = home.productTickets[0];
    expect(read).toMatchObject({ productId: PRODUCT, productName: 'iBuilder', section: { kind: 'ROWS', more: true } });
    const rows = read?.section.kind === 'ROWS' ? read.section.rows : [];
    expect(rows).toHaveLength(5);
    expect(rows.every((row) => !row.linkable)).toBe(true);
    expect(JSON.stringify(home)).not.toContain('acme.example');
  });

  it('keeps every section of the products it works in, and adds the tickets of the one it only reads', async () => {
    const { tickets, products, compose } = setup();
    const mixed: AgentActorRef = { ...ADA, memberships: [{ productId: OTHER, role: 'AGENT' }, { productId: PRODUCT, role: 'VIEWER' }] };

    const home = await compose.execute({ actor: mixed });

    expect(tickets.calls).toHaveLength(1);
    expect(products.calls.map((call) => call.productId)).toEqual([PRODUCT]);
    expect(home.myTickets.kind).toBe('ROWS');
  });

  it('fails only its section when the product tickets cannot be read, and hides it when the list refuses', async () => {
    const failing = setup();
    failing.products.fail = true;
    expect((await failing.compose.execute({ actor: VIEWER })).productTickets).toEqual([{ productId: PRODUCT, productName: null, section: { kind: 'FAILED' } }]);

    const refused = setup();
    refused.products.answer = () => Err(new EscalationQueueNotAllowedError());
    expect((await refused.compose.execute({ actor: VIEWER })).productTickets).toEqual([{ productId: PRODUCT, productName: null, section: { kind: 'HIDDEN' } }]);
  });

  // The Home's block budget (ADR-0074 §2): at most three products, the first ones of its memberships, and never a product it works in.
  it('reads the tickets of at most three of the products it only reads, in the order of its memberships', async () => {
    const { products, compose } = setup();
    const productIds = ['b1', 'b2', 'b3', 'b4'].map((suffix) => `00000000-0000-7000-8000-0000000000${suffix}`);
    const many: AgentActorRef = {
      ...ADA,
      memberships: [{ productId: OTHER, role: 'AGENT' }, ...productIds.map((productId) => ({ productId, role: 'VIEWER' as const }))],
      teamIds: [],
    };

    const home = await compose.execute({ actor: many });

    expect(products.calls.map((call) => call.productId)).toEqual(productIds.slice(0, 3));
    expect(home.productTickets.map((read) => read.productId)).toEqual(productIds.slice(0, 3));
  });

  it('reads no product tickets for an agent with no viewer role', async () => {
    const { products, compose } = setup();

    expect((await compose.execute({ actor: ADA })).productTickets).toEqual([]);
    expect(products.calls).toEqual([]);
  });
});

/** ADR-0058 §4, §6: the badge is the most urgent clock, as the panel's inbox row shows it. */
describe('homeSlaBadgeOf', () => {
  const at = (minutes: number): Date => new Date(NOW.getTime() + minutes * 60_000);
  const clock = (state: string, standing: string, dueAt: Date | null) => ({ state, standing, dueAt });

  it.each([
    ['a breached clock before one at risk', [clock('RUNNING', 'AT_RISK', at(10)), clock('RUNNING', 'BREACHED', at(-5))], { tone: 'BREACHED', dueAt: at(-5) }],
    ['a clock past its due instant as breached', [clock('RUNNING', 'ON_TIME', at(-1))], { tone: 'BREACHED', dueAt: at(-1) }],
    ['the one due first among equals', [clock('RUNNING', 'ON_TIME', at(90)), clock('RUNNING', 'ON_TIME', at(30))], { tone: 'ON_TIME', dueAt: at(30) }],
    ['a running clock before a paused one', [clock('PAUSED', 'PAUSED', null), clock('RUNNING', 'ON_TIME', at(30))], { tone: 'ON_TIME', dueAt: at(30) }],
    ['a paused clock alone', [clock('PAUSED', 'PAUSED', null), clock('STOPPED', 'MET', null)], { tone: 'PAUSED', dueAt: null }],
    ['nothing for met or stopped clocks', [clock('STOPPED', 'MET', null)], null],
  ])('shows %s', (_, clocks, expected) => {
    expect(homeSlaBadgeOf(clocks, NOW)).toEqual(expected);
  });
});
