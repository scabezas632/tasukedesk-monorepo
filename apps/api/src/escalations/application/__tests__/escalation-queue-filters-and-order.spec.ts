import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';
import { FakeEscalatedTickets, FakeEscalationTeamDirectory, FakeEscalationTicketDigests, FakeLevelSlaTermsDirectory } from '../../../../test/fakes/fake-escalation-ports.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryEscalationNames } from '../../../../test/in-memory/in-memory-escalation-names.js';
import { InMemoryEscalationRepository } from '../../../../test/in-memory/in-memory-escalation.repository.js';
import { InMemoryScheduler } from '../../../../test/in-memory/in-memory-scheduler.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { contextOfCurrentTenant, TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import type { DomainContext } from '../../../shared/kernel/domain-context.js';
import { InvalidListQueryError } from '../../../shared/kernel/domain-error.js';
import { Escalation } from '../../domain/escalation.js';
import { CountEscalationQueuesByState, CountMyHelpDeskEscalationsByState, ListEscalationQueues, ListMyHelpDeskEscalations } from '../escalation-queries.js';
import type { EscalationDeps } from '../escalation-deps.js';
import { EscalationPolicy } from '../escalation.policy.js';
import { EscalationSlaKeeper } from '../escalation-sla-keeper.js';
import { LevelSlaNotices } from '../level-sla-notices.js';
import { LevelSlaViews } from '../level-sla-views.js';
import type { HelpDeskTickets } from '../ports/help-desk-tickets.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const HELP_DESK = '00000000-0000-7000-8000-0000000000c1';
const TECH = { id: '00000000-0000-7000-8000-0000000000c2', productId: PRODUCT, level: 2 };
const BILLING = { id: '00000000-0000-7000-8000-0000000000c3', productId: PRODUCT, level: 2 };
const T = (n: number): string => `00000000-0000-7000-8000-0000000000e${n}`;
const EVERY_MINUTE = { businessMinutesBetween: (from: Date, to: Date) => (to.getTime() - from.getTime()) / 60_000, addBusinessMinutes: (from: Date, minutes: number) => new Date(from.getTime() + minutes * 60_000) };

const agent = (agentId: string, teamIds: string[]): ActorRef => ({ type: 'AGENT', tenantId: TEST_TENANT_ID, agentId, tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'AGENT' }], teamIds });
const HELPER = agent('00000000-0000-7000-8000-00000000a001', [HELP_DESK]);
const SPECIALIST = agent('00000000-0000-7000-8000-00000000a002', [TECH.id, BILLING.id]);
const idOf = (actor: ActorRef): string => (actor.type === 'AGENT' ? actor.agentId : '');

// ADR-0161 §8, §9: the SLA filters and the order by column of the two lists, and the counts of the filters.
describe('the filters and the order of the lists of escalations (ADR-0161)', () => {
  let escalations: InMemoryEscalationRepository;
  let names: InMemoryEscalationNames;
  let deps: EscalationDeps;
  let clock: FakeClock;
  let contexts: DefaultDomainContextFactory;
  const helpDeskTickets: HelpDeskTickets = { openAssignedTo: () => Promise.resolve([]) };

  beforeEach(() => {
    clock = new FakeClock();
    contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
    escalations = new InMemoryEscalationRepository();
    names = new InMemoryEscalationNames();
    const teams = new FakeEscalationTeamDirectory();
    teams.put({ id: HELP_DESK, productId: PRODUCT, level: 1, memberIds: [idOf(HELPER)] });
    for (const team of [TECH, BILLING]) teams.put({ ...team, memberIds: [] });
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
      names,
    };
  });

  const ctxOf = (actor: ActorRef): DomainContext => contextOfCurrentTenant(contexts.create({ actor }));
  const open = async (ticketId: string, target = TECH, takeMinutes?: number, copy?: { priorityRank: number; subject: string | null }): Promise<Escalation> => {
    const escalation = expectOk(Escalation.open({ productId: PRODUCT, ownerTeamId: HELP_DESK, ticketId, windowKey: null, target, reason: 'Login fails', summary: 'Jane cannot log in' }, ctxOf(HELPER)));
    if (takeMinutes !== undefined) escalation.startLevelSla({ policyId: null, priority: 'NORMAL', targets: { takeMinutes, resolveMinutes: 1080 }, calendar: EVERY_MINUTE }, ctxOf(HELPER));
    expectOk(await escalations.save(escalation));
    if (copy !== undefined) await escalations.writeFirstTicket(escalation.id, { ticketId, version: 1, priorityRank: copy.priorityRank, subject: copy.subject });
    return escalation;
  };
  const queue = (query: Partial<Parameters<ListEscalationQueues['execute']>[0]> = {}) => new ListEscalationQueues(deps).execute({ actor: SPECIALIST, productId: PRODUCT, state: 'all', ...query });
  const mine = (query: Partial<Parameters<ListMyHelpDeskEscalations['execute']>[0]> = {}) => new ListMyHelpDeskEscalations(deps, helpDeskTickets).execute({ actor: HELPER, state: 'all', ...query });
  const ids = async (read: ReturnType<typeof queue> | ReturnType<typeof mine>): Promise<string[]> => expectOk(await read).items.map((row) => row.id);

  describe('the SLA filters', () => {
    /** Opened in this order; the two closed ones close 5 minutes apart. */
    const seed = async () => {
      const late = await open(T(1), TECH, 10);
      const risky = await open(T(2), TECH, 100);
      const fine = await open(T(3), TECH, 1000);
      const [closed, closedLater] = [await open(T(4), TECH, 10), await open(T(5), TECH, 10)];
      for (const escalation of [closed, closedLater]) {
        const loaded = (await escalations.findById(escalation.id)).unwrap();
        expectOk(loaded.returnToHelpDesk('Not ours', ctxOf(SPECIALIST)));
        loaded.keepLevelSla(EVERY_MINUTE, ctxOf(SPECIALIST));
        expectOk(await escalations.save(loaded));
        clock.advance({ minutes: 5 });
      }
      return { late: late.id, risky: risky.id, fine: fine.id, closed: closed.id };
    };

    it('lists the breached ones at the instant of the request, only open ones, in the order of the queue, and the at-risk ones not breached', async () => {
      const s = await seed();
      clock.advance({ minutes: 70 }); // the seed already moved the clock 10 minutes
      expect(await ids(queue({ breached: true }))).toEqual([s.late]);
      expect(await ids(queue({ slaAtRiskOnly: true }))).toEqual([s.risky]);
      clock.advance({ minutes: 30 });
      expect(await ids(queue({ breached: true }))).toEqual([s.late, s.risky]); // the order of the queue: the nearest due first
    });

    it('lists nothing when both are asked, counts nothing, and leaves the closed states out of a state of all', async () => {
      await seed();
      clock.advance({ minutes: 5000 });
      expect(await ids(queue({ breached: true, slaAtRiskOnly: true }))).toEqual([]);
      const counts = expectOk(await new CountEscalationQueuesByState(deps).execute({ actor: SPECIALIST, productId: PRODUCT, breached: true, slaAtRiskOnly: true }));
      expect(counts.counts.map((entry) => entry.count)).toEqual([0, 0, 0, 0, 0]);
      expect(await ids(queue({ breached: true, state: 'closed' }))).toEqual([]);
    });

    it('counts under the filter with the scope of the list, for the queue and for «Mis derivaciones»', async () => {
      await seed();
      clock.advance({ minutes: 80 });
      const queueCounts = expectOk(await new CountEscalationQueuesByState(deps).execute({ actor: SPECIALIST, productId: PRODUCT, breached: true }));
      expect(queueCounts.counts.map((entry) => [entry.state, entry.count])).toEqual([['PENDING', 1], ['IN_PROGRESS', 0], ['AWAITING_INFORMATION', 0], ['RESOLVED', 0], ['RETURNED', 0]]);
      const mineCounts = expectOk(await new CountMyHelpDeskEscalationsByState(deps, helpDeskTickets).execute({ actor: HELPER, slaAtRiskOnly: true }));
      expect(mineCounts.counts.map((entry) => entry.count)).toEqual([1, 0, 0, 0, 0]);
    });

    it('filters «Mis derivaciones» in the query, with its own view and cursors', async () => {
      const s = await seed();
      clock.advance({ minutes: 100 });
      const first = expectOk(await mine({ breached: true, limit: 1 }));
      expect(first.items.map((row) => row.id)).toEqual([s.late]);
      expect(first.nextCursor).not.toBeNull();
      const second = expectOk(await mine({ breached: true, limit: 1, cursor: first.nextCursor as string }));
      expect(second.items.map((row) => row.id)).toEqual([s.risky]);
      expect(second.nextCursor).toBeNull();
    });

    it('refuses a cursor of the closed group under a filter: that group is not read', async () => {
      await seed();
      const closedPage = expectOk(await queue({ state: 'closed', limit: 1 }));
      expect(closedPage.nextCursor).not.toBeNull();
      expect(expectErr(await queue({ breached: true, cursor: closedPage.nextCursor as string }), InvalidListQueryError).field).toBe('cursor');
    });
  });

  describe('the order by column', () => {
    it('orders the queue by the copy of the first ticket and pages with a cursor that has no subject', async () => {
      const a = await open(T(1), TECH, undefined, { priorityRank: 2, subject: 'Beta secret' });
      const b = await open(T(2), TECH, undefined, { priorityRank: 0, subject: 'Árbol secret' });
      const c = await open(T(3), TECH);
      expect(await ids(queue({ sort: 'priority' }))).toEqual([b.id, a.id, c.id]);
      expect(await ids(queue({ sort: 'priority', direction: 'desc' }))).toEqual([a.id, b.id, c.id]);
      const first = expectOk(await queue({ sort: 'subject', limit: 1 }));
      expect(first.items.map((row) => row.id)).toEqual([b.id]);
      const cursor = first.nextCursor as string;
      expect(Buffer.from(cursor, 'base64url').toString('utf8')).not.toMatch(/secret|Beta|rbol/);
      const second = expectOk(await queue({ sort: 'subject', limit: 1, cursor }));
      expect(second.items.map((row) => row.id)).toEqual([a.id]);
      expect(JSON.stringify(second)).not.toMatch(/secret/); // the copy is in no row
    });

    it('orders by the name of the team and of the holder, asking the names only of those it reads', async () => {
      const a = await open(T(1), TECH);
      const b = await open(T(2), BILLING);
      names.nameTeam(TECH.id, 'Soporte técnico');
      names.nameTeam(BILLING.id, 'Facturación');
      expect(await ids(queue({ sort: 'team' }))).toEqual([b.id, a.id]);
      expect(await ids(queue({ sort: 'team', direction: 'desc' }))).toEqual([a.id, b.id]);
      expect(names.asked.filter((ask) => ask.kind === 'team').every((ask) => ask.ids.length === 2)).toBe(true);
      const taken = (await escalations.findById(a.id)).unwrap();
      expectOk(taken.take(ctxOf(SPECIALIST)));
      expectOk(await escalations.save(taken));
      names.nameAgent(idOf(SPECIALIST), 'Ana');
      expect(await ids(queue({ sort: 'assignee' }))).toEqual([a.id, b.id]); // nobody last
      expect(await ids(queue({ sort: 'assignee', direction: 'desc' }))).toEqual([a.id, b.id]);
    });

    it('refuses a cursor of another list, view, sort or direction, and a subject cursor whose row is gone', async () => {
      await open(T(1), TECH, undefined, { priorityRank: 0, subject: 'A' });
      await open(T(2), TECH, undefined, { priorityRank: 1, subject: 'B' });
      const page = expectOk(await queue({ sort: 'priority', limit: 1 }));
      const cursor = page.nextCursor as string;
      for (const other of [{ sort: 'due' as const }, { sort: 'priority' as const, direction: 'desc' as const }]) expect(expectErr(await queue({ ...other, limit: 1, cursor }), InvalidListQueryError).field).toBe('cursor');
      expect(expectErr(await queue({ limit: 1, cursor }), InvalidListQueryError).field).toBe('cursor'); // the unsorted queue does not read it
      expect(expectErr(await mine({ sort: 'priority', limit: 1, cursor }), InvalidListQueryError).field).toBe('cursor');
      const bySubject = expectOk(await queue({ sort: 'subject', limit: 1 }));
      const gone = Buffer.from(JSON.stringify(['sqjA', '00000000000070008000' + '0000000000ff'])).toString('base64url');
      expect(bySubject.nextCursor).not.toBeNull();
      expect(expectErr(await queue({ sort: 'subject', limit: 1, cursor: gone }), InvalidListQueryError).field).toBe('cursor');
    });

    it('orders «Mis derivaciones» in its own default order on a tie, with its own cursor per view', async () => {
      const a = await open(T(1), TECH, undefined, { priorityRank: 1, subject: 'A' });
      const b = await open(T(2), TECH, undefined, { priorityRank: 1, subject: 'B' });
      const waiting = (await escalations.findById(b.id)).unwrap();
      expectOk(waiting.take(ctxOf(SPECIALIST)));
      expectOk(waiting.requestInformation('Which card?', ctxOf(SPECIALIST)));
      expectOk(await escalations.save(waiting));
      expect(await ids(mine({ sort: 'priority' }))).toEqual([b.id, a.id]);
      const first = expectOk(await mine({ sort: 'priority', limit: 1 }));
      expect(expectOk(await mine({ sort: 'priority', limit: 1, cursor: first.nextCursor as string })).items.map((row) => row.id)).toEqual([a.id]);
      expect(expectErr(await mine({ sort: 'priority', scope: 'opened', limit: 1, cursor: first.nextCursor as string }), InvalidListQueryError).field).toBe('cursor');
    });

    it('keeps the answer of a list without a sort as it was, cursors included', async () => {
      await open(T(1), TECH, 10);
      await open(T(2), TECH, 20);
      const first = expectOk(await queue({ limit: 1 }));
      expect(JSON.parse(Buffer.from(first.nextCursor as string, 'base64url').toString('utf8'))[0]).toBe('q');
    });
  });
});
