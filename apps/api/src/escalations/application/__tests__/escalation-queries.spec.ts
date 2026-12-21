import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeEscalatedTickets, FakeEscalationTeamDirectory, FakeEscalationTicketDigests, FakeLevelSlaTermsDirectory } from '../../../../test/fakes/fake-escalation-ports.js';
import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryEscalationNames } from '../../../../test/in-memory/in-memory-escalation-names.js';
import { InMemoryEscalationRepository } from '../../../../test/in-memory/in-memory-escalation.repository.js';
import { InMemoryScheduler } from '../../../../test/in-memory/in-memory-scheduler.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { contextOfCurrentTenant, TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef, ProductRole } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import type { DomainContext } from '../../../shared/kernel/domain-context.js';
import { InvalidListQueryError } from '../../../shared/kernel/domain-error.js';
import { Escalation } from '../../domain/escalation.js';
import { EscalationQueueNotAllowedError } from '../../domain/escalation.errors.js';
import { CountEscalationQueuesByState, CountMyHelpDeskEscalationsByState, ESCALATION_COUNT_CAP, ListEscalationQueues, ListMyHelpDeskEscalations, ListTeamEscalations } from '../escalation-queries.js';
import type { EscalationDeps } from '../escalation-deps.js';
import { EscalationPolicy } from '../escalation.policy.js';
import { EscalationSlaKeeper } from '../escalation-sla-keeper.js';
import { LevelSlaNotices } from '../level-sla-notices.js';
import { LevelSlaViews } from '../level-sla-views.js';
import type { HelpDeskTickets } from '../ports/help-desk-tickets.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000ab';
const TICKET = '00000000-0000-7000-8000-0000000000b1';
const TICKET_2 = '00000000-0000-7000-8000-0000000000b2';
const HELP_DESK = '00000000-0000-7000-8000-0000000000c1';
const TECH = { id: '00000000-0000-7000-8000-0000000000c2', productId: PRODUCT, level: 2 };
const BILLING = { id: '00000000-0000-7000-8000-0000000000c3', productId: PRODUCT, level: 2 };
const DEV = { id: '00000000-0000-7000-8000-0000000000c4', productId: PRODUCT, level: 3 };
const OTHER_DESK = '00000000-0000-7000-8000-0000000000c7';
const OTHER_TEAM = { id: '00000000-0000-7000-8000-0000000000c6', productId: OTHER_PRODUCT, level: 2 };

const agent = (agentId: string, teamIds: string[], role: ProductRole = 'AGENT', productId = PRODUCT): ActorRef => ({ type: 'AGENT', tenantId: TEST_TENANT_ID, agentId, tenantAdmin: false, memberships: [{ productId, role }], teamIds });
const HELPER = agent('00000000-0000-7000-8000-00000000a001', [HELP_DESK]);
const SPECIALIST = agent('00000000-0000-7000-8000-00000000a002', [TECH.id]);
const TECH_LEAD = agent('00000000-0000-7000-8000-00000000a004', [TECH.id], 'SUPERVISOR');
const PRODUCT_SUPERVISOR = agent('00000000-0000-7000-8000-00000000a005', [], 'SUPERVISOR');
const BILLER = agent('00000000-0000-7000-8000-00000000a006', [BILLING.id]);
const MULTI = agent('00000000-0000-7000-8000-00000000a00a', [TECH.id, BILLING.id, DEV.id]);
const OUTSIDER = agent('00000000-0000-7000-8000-00000000a007', [OTHER_TEAM.id], 'PRODUCT_ADMIN', OTHER_PRODUCT);
const NO_ROLE: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-00000000a00b', tenantAdmin: false, memberships: [], teamIds: [TECH.id] };
const CUSTOMER: ActorRef = { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: '00000000-0000-7000-8000-0000000000d1', productId: PRODUCT, companyScope: false };
const idOf = (actor: ActorRef): string => (actor.type === 'AGENT' ? actor.agentId : '');

/** ADR-0129 §6: the queue of every team an agent reads, «Mis derivaciones» in any state, and the counts of each. */
describe('the lists and counts of escalations in every state (ADR-0129 §6)', () => {
  let escalations: InMemoryEscalationRepository;
  let deps: EscalationDeps;
  let clock: FakeClock;
  let contexts: DefaultDomainContextFactory;
  const assigned: Record<string, string[]> = {};
  const helpDeskTickets: HelpDeskTickets = { openAssignedTo: (actor) => Promise.resolve(assigned[actor.agentId] ?? []) };

  beforeEach(() => {
    clock = new FakeClock();
    contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
    escalations = new InMemoryEscalationRepository();
    const teams = new FakeEscalationTeamDirectory();
    teams.put({ id: HELP_DESK, productId: PRODUCT, level: 1, memberIds: [idOf(HELPER)] });
    for (const team of [TECH, BILLING, DEV, OTHER_TEAM]) teams.put({ ...team, memberIds: [] });
    const digests = new FakeEscalationTicketDigests();
    deps = {
      escalations,
      queue: escalations,
      tickets: new FakeEscalatedTickets(),
      ticketDigests: digests,
      teams,
      policy: new EscalationPolicy(),
      unitOfWork: new InMemoryUnitOfWork(),
      contexts,
      levelSla: new EscalationSlaKeeper({ terms: new FakeLevelSlaTermsDirectory(), tickets: digests, logger: new FakeAppLogger(), notices: new LevelSlaNotices(new InMemoryScheduler(new FakeIdGenerator())) }),
      slaViews: new LevelSlaViews({ terms: new FakeLevelSlaTermsDirectory(), clock }),
      clock,
      names: new InMemoryEscalationNames(),
    };
    for (const key of Object.keys(assigned)) delete assigned[key];
  });

  const ctxOf = (actor: ActorRef): DomainContext => contextOfCurrentTenant(contexts.create({ actor }));
  const open = async (target: { id: string; productId: string; level: number }, ticketId = TICKET, ownerTeamId = HELP_DESK): Promise<Escalation> => {
    const escalation = expectOk(Escalation.open({ productId: target.productId, ownerTeamId, ticketId, windowKey: null, target, reason: 'Login fails', summary: 'Jane cannot log in' }, ctxOf(HELPER)));
    expectOk(await escalations.save(escalation));
    return (await escalations.findById(escalation.id)).unwrap();
  };
  const change = async (escalation: Escalation, act: (escalation: Escalation) => void): Promise<void> => {
    const loaded = (await escalations.findById(escalation.id)).unwrap();
    act(loaded);
    expectOk(await escalations.save(loaded));
  };

  /**
   * In the order of opening (and so of newest last): a pending and an in progress one at TECH, one waiting for information at BILLING, one pending at DEV; then two of
   * TECH closed 10 minutes apart (returned, then resolved), and one returned at BILLING after them; another product's pending escalation is none of these queues'.
   */
  const seed = async () => {
    const techPending = await open(TECH);
    const techTaken = await open(TECH, TICKET_2);
    await change(techTaken, (e) => expectOk(e.take(ctxOf(SPECIALIST))));
    const billingWaiting = await open(BILLING);
    await change(billingWaiting, (e) => {
      expectOk(e.take(ctxOf(BILLER)));
      expectOk(e.requestInformation('Which card?', ctxOf(BILLER)));
    });
    const devPending = await open(DEV, TICKET_2);
    const techReturned = await open(TECH);
    const techResolved = await open(TECH, TICKET_2);
    const billingReturned = await open(BILLING);
    clock.advance({ minutes: 10 });
    await change(techReturned, (e) => expectOk(e.returnToHelpDesk('Not ours', ctxOf(SPECIALIST))));
    clock.advance({ minutes: 10 });
    await change(techResolved, (e) => {
      expectOk(e.take(ctxOf(SPECIALIST)));
      expectOk(e.resolve('Deployed a fix', ctxOf(SPECIALIST)));
    });
    clock.advance({ minutes: 10 });
    await change(billingReturned, (e) => expectOk(e.returnToHelpDesk('Not ours', ctxOf(BILLER))));
    const other = await open(OTHER_TEAM, TICKET, OTHER_DESK);
    return {
      techPending: techPending.id, techTaken: techTaken.id, billingWaiting: billingWaiting.id, devPending: devPending.id,
      techReturned: techReturned.id, techResolved: techResolved.id, billingReturned: billingReturned.id, other: other.id,
    };
  };

  describe('ListEscalationQueues', () => {
    const list = (query: Omit<Parameters<ListEscalationQueues['execute']>[0], 'actor'> & { readonly actor?: ActorRef }) => new ListEscalationQueues(deps).execute({ actor: SPECIALIST, ...query });
    const ids = async (query: Parameters<typeof list>[0]) => expectOk(await list(query)).items.map((row) => row.id);

    it('lists a team queue in every state: the open ones first, newest first, then the closed ones, the most recently closed first', async () => {
      const s = await seed();
      expect(await ids({ teamId: TECH.id, state: 'all' })).toEqual([s.techTaken, s.techPending, s.techResolved, s.techReturned]);
    });

    it('reads the open ones of a team by default, as Slack\'s Home and the MCP tools ask, and the closed ones, or one state, when asked', async () => {
      const s = await seed();
      expect(await ids({ teamId: TECH.id })).toEqual([s.techTaken, s.techPending]); // ADR-0055 §1 as it was: the use case's own default is the open ones
      expect(await ids({ teamId: TECH.id, state: 'open' })).toEqual([s.techTaken, s.techPending]);
      expect(await ids({ teamId: TECH.id, state: 'closed' })).toEqual([s.techResolved, s.techReturned]);
      expect(await ids({ teamId: TECH.id, state: 'PENDING' })).toEqual([s.techPending]);
      expect(await ids({ teamId: TECH.id, state: 'RETURNED' })).toEqual([s.techReturned]);
      expect(expectOk(await list({ teamId: TECH.id, state: 'RESOLVED' })).items.map((row) => row.closedAt)).toEqual([new Date('2026-01-01T00:20:00.000Z')]);
    });

    it('lists the queues of every team the agent reads in a product, with a state or without: a member of several teams, the teams of level 2 or more they are in', async () => {
      const s = await seed();
      const all = [s.billingWaiting, s.techTaken, s.techPending, s.billingReturned, s.techResolved, s.techReturned];
      expect(await ids({ actor: MULTI, productId: PRODUCT, state: 'all' })).toEqual([s.devPending, ...all]);
      expect(await ids({ actor: MULTI, productId: PRODUCT, state: 'open' })).toEqual([s.devPending, s.billingWaiting, s.techTaken, s.techPending]);
      expect(await ids({ actor: MULTI, productId: PRODUCT, state: 'closed' })).toEqual([s.billingReturned, s.techResolved, s.techReturned]);
      expect(await ids({ actor: BILLER, productId: PRODUCT, state: 'all' })).toEqual([s.billingWaiting, s.billingReturned]);
      expect(await ids({ actor: SPECIALIST, productId: PRODUCT, state: 'all' })).toEqual([s.techTaken, s.techPending, s.techResolved, s.techReturned]);
    });

    it('lists every team of the product for a SUPERVISOR or more, even in none of them, and never another product\'s', async () => {
      const s = await seed();
      const expected = [s.devPending, s.billingWaiting, s.techTaken, s.techPending, s.billingReturned, s.techResolved, s.techReturned];
      expect(await ids({ actor: PRODUCT_SUPERVISOR, productId: PRODUCT, state: 'all' })).toEqual(expected);
      expect(await ids({ actor: TECH_LEAD, productId: PRODUCT, state: 'all' })).toEqual(expected); // a supervisor reads every team, not only the one they are in
      expect(await ids({ actor: OUTSIDER, productId: OTHER_PRODUCT, state: 'all' })).toEqual([s.other]);
    });

    it('resolves who reads what before reading: no team or no role in the product is an empty queue, a team nobody may read is a refusal', async () => {
      await seed();
      for (const actor of [HELPER, NO_ROLE, OUTSIDER]) expect(expectOk(await list({ actor, productId: PRODUCT, state: 'all' }))).toEqual({ items: [], nextCursor: null });
      expectErr(await list({ actor: CUSTOMER, productId: PRODUCT }), EscalationQueueNotAllowedError);
      expectErr(await list({ actor: HELPER, teamId: TECH.id }), EscalationQueueNotAllowedError);
      expectErr(await list({ actor: BILLER, teamId: TECH.id }), EscalationQueueNotAllowedError);
      expectErr(await list({ actor: OUTSIDER, teamId: TECH.id }), EscalationQueueNotAllowedError);
    });

    it('asks for the product when there is no team, naming it, and lets the team decide when both come', async () => {
      const s = await seed();
      expect(expectErr(await list({ state: 'all' }), InvalidListQueryError).field).toBe('productId');
      expect(expectErr(await list({ productId: 'not-an-id' }), InvalidListQueryError).field).toBe('productId');
      expect(await ids({ actor: PRODUCT_SUPERVISOR, teamId: TECH.id, productId: PRODUCT, state: 'open' })).toEqual([s.techTaken, s.techPending]);
    });

    it('pages through the open and the closed ones as one list, a cursor at a time, in either group', async () => {
      const s = await seed();
      const expected = [s.devPending, s.billingWaiting, s.techTaken, s.techPending, s.billingReturned, s.techResolved, s.techReturned];
      for (const limit of [1, 2, 3, 4]) {
        const seen: string[] = [];
        let cursor: string | undefined;
        for (let pages = 0; pages < 10; pages += 1) {
          const page = expectOk(await list({ actor: PRODUCT_SUPERVISOR, productId: PRODUCT, state: 'all', limit, cursor }));
          seen.push(...page.items.map((row) => row.id));
          if (page.nextCursor === null) break;
          cursor = page.nextCursor;
        }
        expect(seen).toEqual(expected);
      }
    });

    it('refuses a cursor of another queue or of a group the state does not have, and a limit that is not one', async () => {
      await seed();
      const cursorOf = async (state: string) => expectOk(await list({ actor: PRODUCT_SUPERVISOR, productId: PRODUCT, state, limit: 1 })).nextCursor ?? '';
      const [openCursor, closedCursor] = [await cursorOf('open'), await cursorOf('closed')];
      expect([openCursor, closedCursor].every((cursor) => cursor !== '')).toBe(true);
      expect(expectErr(await list({ productId: PRODUCT, state: 'closed', cursor: openCursor }), InvalidListQueryError).field).toBe('cursor');
      expect(expectErr(await list({ productId: PRODUCT, state: 'open', cursor: closedCursor }), InvalidListQueryError).field).toBe('cursor');
      expect(expectErr(await list({ productId: PRODUCT, cursor: 'garbage!' }), InvalidListQueryError).field).toBe('cursor');
      expect(expectErr(await list({ productId: PRODUCT, limit: 0 }), InvalidListQueryError).field).toBe('limit');
      // the cursor of a «Mis derivaciones» list is another list's
      const mine = expectOk(await new ListMyHelpDeskEscalations(deps, helpDeskTickets).execute({ actor: HELPER, limit: 1 })).nextCursor ?? '';
      expect(expectErr(await list({ productId: PRODUCT, cursor: mine }), InvalidListQueryError).field).toBe('cursor');
    });

    it('ListTeamEscalations stays the queue of one team, the open ones unless a state is asked, and asks for a team', async () => {
      const s = await seed();
      const team = (query: Omit<Parameters<ListTeamEscalations['execute']>[0], 'actor'>) => new ListTeamEscalations(deps).execute({ actor: SPECIALIST, ...query });
      expect(expectOk(await team({ teamId: TECH.id })).items.map((row) => row.id)).toEqual([s.techTaken, s.techPending]);
      expect(expectOk(await team({ teamId: TECH.id, state: 'closed' })).items.map((row) => row.id)).toEqual([s.techResolved, s.techReturned]);
      expectErr(await team({ teamId: BILLING.id }), EscalationQueueNotAllowedError);
    });

    it('lists with assignee me only what the agent holds now, assigned and not taken or taken, in every state, with the same scope and order (ADR-0134 §1)', async () => {
      const s = await seed();
      await change((await escalations.findById(s.techPending)).unwrap(), (e) => expectOk(e.assign(idOf(SPECIALIST), ctxOf(TECH_LEAD))));
      expect(await ids({ teamId: TECH.id, state: 'all', assignee: 'me' })).toEqual([s.techTaken, s.techPending, s.techResolved]);
      expect(await ids({ productId: PRODUCT, state: 'all', assignee: 'me' })).toEqual([s.techTaken, s.techPending, s.techResolved]);
      expect(await ids({ teamId: TECH.id, assignee: 'me' })).toEqual([s.techTaken, s.techPending]);
      expect(await ids({ actor: BILLER, productId: PRODUCT, state: 'all', assignee: 'me' })).toEqual([s.billingWaiting]);
      expect(await ids({ teamId: TECH.id, state: 'all' })).toEqual([s.techTaken, s.techPending, s.techResolved, s.techReturned]);
    });

    it('leaves out with assignee me an escalation the agent held on an earlier leg only', async () => {
      await seed();
      const redirected = await open(TECH);
      await change(redirected, (e) => {
        expectOk(e.take(ctxOf(MULTI)));
        expectOk(e.redirect(BILLING, 'Billing issue', ctxOf(MULTI)));
      });
      expect(await ids({ actor: MULTI, productId: PRODUCT, state: 'all' })).toContain(redirected.id);
      expect(await ids({ actor: MULTI, productId: PRODUCT, state: 'all', assignee: 'me' })).toEqual([]);
    });

    it('pages with assignee me inside the filter, never after reading a page', async () => {
      const s = await seed();
      const first = expectOk(await list({ teamId: TECH.id, state: 'all', assignee: 'me', limit: 1 }));
      expect(first.items.map((row) => row.id)).toEqual([s.techTaken]);
      const second = expectOk(await list({ teamId: TECH.id, state: 'all', assignee: 'me', limit: 1, cursor: first.nextCursor ?? '' }));
      expect(second.items.map((row) => row.id)).toEqual([s.techResolved]);
      expect(second.nextCursor).toBeNull();
    });
  });

  describe('ListMyHelpDeskEscalations in every state', () => {
    const list = (query: Omit<Parameters<ListMyHelpDeskEscalations['execute']>[0], 'actor'> & { readonly actor?: ActorRef }) =>
      new ListMyHelpDeskEscalations(deps, helpDeskTickets).execute({ actor: HELPER, ...query });
    const ids = async (query: Parameters<typeof list>[0]) => expectOk(await list(query)).items.map((row) => row.id);

    it('lists the open ones first, those waiting for the help desk first, then the others oldest first, then the closed ones, the most recently closed first', async () => {
      const s = await seed();
      expect(await ids({ state: 'all' })).toEqual([s.billingWaiting, s.techPending, s.techTaken, s.devPending, s.billingReturned, s.techResolved, s.techReturned]);
    });

    it('lists the open ones by default, as before: Slack\'s Home asks nothing else', async () => {
      const s = await seed();
      expect(await ids({})).toEqual([s.billingWaiting, s.techPending, s.techTaken, s.devPending]);
      expect(await ids({ scope: 'all' })).toEqual(await ids({ state: 'open' }));
    });

    it.each([
      ['open', ['billingWaiting', 'techPending', 'techTaken', 'devPending']],
      ['closed', ['billingReturned', 'techResolved', 'techReturned']],
      ['AWAITING_INFORMATION', ['billingWaiting']],
      ['PENDING', ['techPending', 'devPending']],
      ['IN_PROGRESS', ['techTaken']],
      ['RESOLVED', ['techResolved']],
      ['RETURNED', ['billingReturned', 'techReturned']],
    ] as const)('limits «Todas» to the state %s', async (state, names) => {
      const s = await seed();
      expect(await ids({ scope: 'all', state })).toEqual(names.map((name) => s[name]));
    });

    it('takes a state in the three views: «Asignadas a mí» by the tickets assigned, «Derivé yo» by who opened them', async () => {
      const s = await seed();
      assigned[idOf(HELPER)] = [TICKET];
      expect(await ids({ scope: 'assigned', state: 'closed' })).toEqual([s.billingReturned, s.techReturned]);
      expect(await ids({ scope: 'assigned', state: 'all' })).toEqual([s.billingWaiting, s.techPending, s.billingReturned, s.techReturned]);
      expect(await ids({ scope: 'opened', state: 'closed' })).toEqual([s.billingReturned, s.techResolved, s.techReturned]);
      const partner = agent('00000000-0000-7000-8000-00000000a00c', [HELP_DESK]);
      expect(await ids({ actor: partner, scope: 'opened', state: 'all' })).toEqual([]);
    });

    it('pages through the open and the closed ones as one list, in every view', async () => {
      await seed();
      assigned[idOf(HELPER)] = [TICKET, TICKET_2];
      for (const scope of ['all', 'assigned', 'opened'] as const) {
        const everything = await ids({ scope, state: 'all', limit: 100 });
        expect(everything).toHaveLength(7);
        for (const limit of [1, 2, 3]) {
          const seen: string[] = [];
          let cursor: string | undefined;
          for (let pages = 0; pages < 10; pages += 1) {
            const page = expectOk(await list({ scope, state: 'all', limit, cursor }));
            seen.push(...page.items.map((row) => row.id));
            if (page.nextCursor === null) break;
            cursor = page.nextCursor;
          }
          expect(seen).toEqual(everything);
        }
      }
    });

    it('refuses a cursor of another view, or of a group the state does not have, and keeps the answer empty for an agent in no help desk', async () => {
      await seed();
      const cursorOf = async (query: Parameters<typeof list>[0]) => expectOk(await list({ ...query, limit: 1 })).nextCursor ?? '';
      const [allOpen, allClosed, openedClosed] = [await cursorOf({ state: 'open' }), await cursorOf({ state: 'closed' }), await cursorOf({ scope: 'opened', state: 'closed' })];
      expect([allOpen, allClosed, openedClosed].every((cursor) => cursor !== '')).toBe(true);
      expect(expectErr(await list({ state: 'closed', cursor: allOpen }), InvalidListQueryError).field).toBe('cursor');
      expect(expectErr(await list({ state: 'open', cursor: allClosed }), InvalidListQueryError).field).toBe('cursor');
      expect(expectErr(await list({ scope: 'assigned', state: 'closed', cursor: allClosed }), InvalidListQueryError).field).toBe('cursor');
      expect(expectErr(await list({ scope: 'all', state: 'closed', cursor: openedClosed }), InvalidListQueryError).field).toBe('cursor');
      expect(expectOk(await list({ actor: SPECIALIST, state: 'all' }))).toEqual({ items: [], nextCursor: null });
      expectErr(await list({ actor: CUSTOMER }), EscalationQueueNotAllowedError);
    });
  });

  describe('the counts', () => {
    const queueCounts = (query: Omit<Parameters<CountEscalationQueuesByState['execute']>[0], 'actor'> & { readonly actor?: ActorRef }) =>
      new CountEscalationQueuesByState(deps).execute({ actor: PRODUCT_SUPERVISOR, ...query });
    const mineCounts = (query: Omit<Parameters<CountMyHelpDeskEscalationsByState['execute']>[0], 'actor'> & { readonly actor?: ActorRef }) =>
      new CountMyHelpDeskEscalationsByState(deps, helpDeskTickets).execute({ actor: HELPER, ...query });
    const numbers = (counts: { counts: ReadonlyArray<{ state: string; count: number }> }) => counts.counts.map((row) => [row.state, row.count]);

    it('counts each state of the queues of a product, in the order of the lifecycle, with the scope of the list', async () => {
      await seed();
      expect(numbers(expectOk(await queueCounts({ productId: PRODUCT })))).toEqual([['PENDING', 2], ['IN_PROGRESS', 1], ['AWAITING_INFORMATION', 1], ['RESOLVED', 1], ['RETURNED', 2]]);
      expect(numbers(expectOk(await queueCounts({ actor: SPECIALIST, productId: PRODUCT })))).toEqual([['PENDING', 1], ['IN_PROGRESS', 1], ['AWAITING_INFORMATION', 0], ['RESOLVED', 1], ['RETURNED', 1]]);
      expect(numbers(expectOk(await queueCounts({ actor: SPECIALIST, teamId: TECH.id })))).toEqual([['PENDING', 1], ['IN_PROGRESS', 1], ['AWAITING_INFORMATION', 0], ['RESOLVED', 1], ['RETURNED', 1]]);
      expect(expectOk(await queueCounts({ productId: PRODUCT })).counts.every((row) => !row.capped)).toBe(true);
    });

    it('counts only the states asked, among those of the filter, and nothing for a queue nobody reads', async () => {
      await seed();
      expect(numbers(expectOk(await queueCounts({ productId: PRODUCT, states: ['RETURNED', 'PENDING', 'PENDING'] })))).toEqual([['PENDING', 2], ['RETURNED', 2]]);
      expect(numbers(expectOk(await queueCounts({ productId: PRODUCT, state: 'closed' })))).toEqual([['RESOLVED', 1], ['RETURNED', 2]]);
      expect(numbers(expectOk(await queueCounts({ productId: PRODUCT, state: 'closed', states: ['PENDING', 'RESOLVED'] })))).toEqual([['RESOLVED', 1]]);
      expect(numbers(expectOk(await queueCounts({ actor: HELPER, productId: PRODUCT, state: 'open' })))).toEqual([['PENDING', 0], ['IN_PROGRESS', 0], ['AWAITING_INFORMATION', 0]]);
      expectErr(await queueCounts({ actor: HELPER, teamId: TECH.id }), EscalationQueueNotAllowedError);
      expectErr(await queueCounts({ actor: CUSTOMER, productId: PRODUCT }), EscalationQueueNotAllowedError);
      expect(expectErr(await queueCounts({}), InvalidListQueryError).field).toBe('productId');
      expect(expectErr(await queueCounts({ productId: PRODUCT, states: ['OPEN'] }), InvalidListQueryError).field).toBe('state');
    });

    it('counts with assignee me only what the agent holds now, with the scope of the list (ADR-0134 §1)', async () => {
      await seed();
      expect(numbers(expectOk(await queueCounts({ actor: SPECIALIST, teamId: TECH.id, assignee: 'me' })))).toEqual([['PENDING', 0], ['IN_PROGRESS', 1], ['AWAITING_INFORMATION', 0], ['RESOLVED', 1], ['RETURNED', 0]]);
      expect(numbers(expectOk(await queueCounts({ actor: BILLER, productId: PRODUCT, assignee: 'me' })))).toEqual([['PENDING', 0], ['IN_PROGRESS', 0], ['AWAITING_INFORMATION', 1], ['RESOLVED', 0], ['RETURNED', 0]]);
    });

    it('asks the store to stop at the cap, and says capped when a count reached it', async () => {
      const asked: number[] = [];
      const store = { countQueue: (query: { readonly cap: number }) => (asked.push(query.cap), Promise.resolve([{ state: 'PENDING' as const, count: query.cap }, { state: 'RESOLVED' as const, count: 3 }])) };
      const counts = expectOk(await new CountEscalationQueuesByState({ ...deps, queue: store as unknown as EscalationDeps['queue'] }).execute({ actor: PRODUCT_SUPERVISOR, productId: PRODUCT, states: ['PENDING', 'RESOLVED'] })).counts;
      expect(asked).toEqual([ESCALATION_COUNT_CAP]);
      expect(ESCALATION_COUNT_CAP).toBe(1000);
      expect(counts).toEqual([{ state: 'PENDING', count: 1000, capped: true }, { state: 'RESOLVED', count: 3, capped: false }]);
    });

    it('counts «Mis derivaciones» with the scope of each view, and nothing for an agent in no help desk', async () => {
      await seed();
      assigned[idOf(HELPER)] = [TICKET];
      expect(numbers(expectOk(await mineCounts({})))).toEqual([['PENDING', 2], ['IN_PROGRESS', 1], ['AWAITING_INFORMATION', 1], ['RESOLVED', 1], ['RETURNED', 2]]);
      expect(numbers(expectOk(await mineCounts({ scope: 'assigned' })))).toEqual([['PENDING', 1], ['IN_PROGRESS', 0], ['AWAITING_INFORMATION', 1], ['RESOLVED', 0], ['RETURNED', 2]]);
      expect(numbers(expectOk(await mineCounts({ scope: 'opened', state: 'closed' })))).toEqual([['RESOLVED', 1], ['RETURNED', 2]]);
      expect(numbers(expectOk(await mineCounts({ states: ['AWAITING_INFORMATION'] })))).toEqual([['AWAITING_INFORMATION', 1]]);
      expect(numbers(expectOk(await mineCounts({ actor: SPECIALIST })))).toEqual([['PENDING', 0], ['IN_PROGRESS', 0], ['AWAITING_INFORMATION', 0], ['RESOLVED', 0], ['RETURNED', 0]]);
      assigned[idOf(HELPER)] = [];
      expect(numbers(expectOk(await mineCounts({ scope: 'assigned', state: 'open' })))).toEqual([['PENDING', 0], ['IN_PROGRESS', 0], ['AWAITING_INFORMATION', 0]]);
      expectErr(await mineCounts({ actor: CUSTOMER }), EscalationQueueNotAllowedError);
    });
  });
});
