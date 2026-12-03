import { beforeEach, describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { DEFAULT_LEVEL_SLA_POLICY, FakeEscalationTicketDigests, FakeLevelSlaTermsDirectory, levelSlaOn } from '../../../../test/fakes/fake-escalation-ports.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryEscalationRepository } from '../../../../test/in-memory/in-memory-escalation.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { BusinessCalendar } from '../../../shared/kernel/business-calendar.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import type { DomainContext } from '../../../shared/kernel/domain-context.js';
import { Err, None, Some } from '../../../shared/kernel/result.js';
import { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { Escalation } from '../../domain/escalation.js';
import { NO_LEVEL_SLA_DUE } from '../../domain/level-sla.js';
import type { LegSlaSnapshot } from '../../domain/level-sla.js';
import { EscalationSlaKeeper } from '../escalation-sla-keeper.js';
import { LevelSlaNotices } from '../level-sla-notices.js';
import { InMemoryScheduler } from '../../../../test/in-memory/in-memory-scheduler.js';
import { RecalculateEscalationLevelSla, RecomputeLevelSlaDueInstants, RetargetEscalationLevelSlaForCompany } from '../recompute-level-sla.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000ab';
const TICKET = '00000000-0000-7000-8000-0000000000b1';
const OTHER_TICKET = '00000000-0000-7000-8000-0000000000b2';
const HELP_DESK = '00000000-0000-7000-8000-0000000000c1';
const TECH = { id: '00000000-0000-7000-8000-0000000000c2', productId: PRODUCT, level: 2 };
const BILLING = { id: '00000000-0000-7000-8000-0000000000c3', productId: PRODUCT, level: 2 };
const HELPER = '00000000-0000-7000-8000-00000000a001';
const SPECIALIST = '00000000-0000-7000-8000-00000000a002';

const at = (iso: string): Date => new Date(iso);

describe('the level SLA recomputes (ADR-0059 §2, §3)', () => {
  let clock: FakeClock;
  let contexts: DefaultDomainContextFactory;
  let escalations: InMemoryEscalationRepository;
  let terms: FakeLevelSlaTermsDirectory;
  let digests: FakeEscalationTicketDigests;
  let logger: FakeAppLogger;
  let keeper: EscalationSlaKeeper;
  let scheduler: InMemoryScheduler;

  const agentCtx = (agentId: string, productId = PRODUCT): DomainContext =>
    contexts.create({ actor: { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId, tenantAdmin: false, memberships: [{ productId, role: 'AGENT' }], teamIds: [] } });

  beforeEach(() => {
    clock = new FakeClock(at('2026-10-15T09:00:00Z')); // a Thursday
    contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
    escalations = new InMemoryEscalationRepository();
    terms = new FakeLevelSlaTermsDirectory();
    terms.configure(PRODUCT, levelSlaOn());
    digests = new FakeEscalationTicketDigests();
    digests.put({ id: TICKET, number: 'IBU-7', subject: null, excerpt: 'x', priority: 'NORMAL' });
    digests.put({ id: OTHER_TICKET, number: 'IBU-8', subject: null, excerpt: 'y', priority: 'NORMAL' });
    logger = new FakeAppLogger();
    scheduler = new InMemoryScheduler(new FakeIdGenerator());
    keeper = new EscalationSlaKeeper({ terms, tickets: digests, logger, notices: new LevelSlaNotices(scheduler) });
  });

  /** An escalation of the ticket with its level clocks (NORMAL: 240 min to take, 1080 to resolve, every minute counts). */
  const anEscalation = async (ticketId = TICKET, productId = PRODUCT, act: (escalation: Escalation) => void = () => undefined): Promise<string> => {
    const target = { ...TECH, productId };
    const escalation = expectOk(Escalation.open({ productId, ownerTeamId: HELP_DESK, ticketId, windowKey: null, target, reason: 'Login fails', summary: 'Since Monday' }, agentCtx(HELPER, productId)));
    await keeper.follow(escalation, agentCtx(HELPER, productId));
    act(escalation);
    await keeper.follow(escalation, agentCtx(HELPER, productId));
    expectOk(await escalations.save(escalation));
    return escalation.id;
  };
  const slaOf = async (id: string): Promise<LegSlaSnapshot | null> => (await escalations.findById(id)).unwrap().levelSla;

  describe('RecalculateEscalationLevelSla (a priority change of the ticket)', () => {
    /** The ticket's priority changed in ticketing (which the recalculation reads), then its event arrives. */
    const recalculate = (priority: 'URGENT' | 'HIGH' | 'NORMAL' | 'LOW', ticketId = TICKET) => {
      digests.put({ id: ticketId, number: 'IBU-7', subject: null, excerpt: 'x', priority });
      return new RecalculateEscalationLevelSla({ escalations, keeper, unitOfWork: new InMemoryUnitOfWork(), contexts }).execute({ tenantId: TEST_TENANT_ID, ticketId });
    };

    it('retargets the open escalations of the ticket with the targets in force now for the new priority, keeping the elapsed time', async () => {
      const id = await anEscalation();
      const other = await anEscalation(OTHER_TICKET);
      clock.advance({ minutes: 20 });
      expect(await recalculate('URGENT')).toEqual({ recalculated: 1 });
      expect(await slaOf(id)).toMatchObject({ priority: 'URGENT', take: { targetMinutes: 30, elapsedMinutes: 20, dueAt: at('2026-10-15T09:30:00Z') }, resolve: { targetMinutes: 240 } });
      expect((await slaOf(other))?.priority).toBe('NORMAL');
      // its notices move with it (ADR-0058 §5: a priority change reschedules them)
      expect(scheduler.pending().filter((task) => task.payload['escalationId'] === id).map((task) => [task.payload['clock'], task.payload['kind'], task.runAt])).toEqual([
        ['TAKE', 'AT_RISK', at('2026-10-15T09:23:00Z')],
        ['TAKE', 'BREACHED', at('2026-10-15T09:30:00Z')],
        ['RESOLVE', 'AT_RISK', at('2026-10-15T12:00:00Z')],
        ['RESOLVE', 'BREACHED', at('2026-10-15T13:00:00Z')],
      ]);
    });

    it('changes nothing for a closed escalation, one without clocks, or the same priority', async () => {
      const returned = await anEscalation(TICKET, PRODUCT, (escalation) => expectOk(escalation.returnToHelpDesk('Not ours', agentCtx(SPECIALIST))));
      terms.configure(PRODUCT, levelSlaOn({ enabled: false, enabledAt: null }));
      const without = await anEscalation();
      terms.configure(PRODUCT, levelSlaOn());
      expect(await recalculate('URGENT')).toEqual({ recalculated: 0 });
      expect((await slaOf(returned))?.priority).toBe('NORMAL');
      expect(await slaOf(without)).toBeNull();
      expect(await recalculate('NORMAL')).toEqual({ recalculated: 0 });
    });
  });

  describe('RecomputeLevelSlaDueInstants (a calendar change)', () => {
    const office = BusinessCalendar.defaultIn('UTC').unwrap(); // weekdays 09:00-18:00
    const changeAt = (iso: string) => terms.configure(PRODUCT, levelSlaOn({ calendar: office, calendarHistory: [{ calendar: levelSlaOn().calendar, until: at(iso) }] }));
    const recompute = (pageSize = 2) =>
      new RecomputeLevelSlaDueInstants({ escalations, terms, keeper, unitOfWork: new InMemoryUnitOfWork(), contexts, logger, pageSize }).execute({ tenantId: TEST_TENANT_ID, productId: PRODUCT });

    it('rebases every running level clock of the product from now with the new calendar, page after page, keeping the time counted', async () => {
      terms.configure(OTHER_PRODUCT, levelSlaOn());
      const ids = [await anEscalation(), await anEscalation(), await anEscalation()];
      const elsewhere = await anEscalation(TICKET, OTHER_PRODUCT);
      clock.advance({ minutes: 60 }); // 10:00
      changeAt('2026-10-15T10:00:00Z');
      clock.advance({ minutes: 60 }); // 11:00
      expect(await recompute()).toEqual({ rescheduled: 3, complete: true });
      for (const id of ids) {
        // 60 minutes every minute (09-10), 60 of office hours (10-11): 120 of 240 left to take, from 11:00 → 13:00.
        expect((await slaOf(id))?.take).toMatchObject({ elapsedMinutes: 120, since: at('2026-10-15T11:00:00Z'), dueAt: at('2026-10-15T13:00:00Z') });
        expect(scheduler.pending().find((task) => task.payload['escalationId'] === id && task.payload['clock'] === 'TAKE' && task.payload['kind'] === 'BREACHED')?.runAt).toEqual(at('2026-10-15T13:00:00Z'));
      }
      expect((await slaOf(elsewhere))?.take?.since).toEqual(at('2026-10-15T09:00:00Z'));
      expect(await recompute()).toEqual({ rescheduled: 0, complete: true }); // idempotent
    });

    describe('another write of the escalation in between (R3 review)', () => {
      /** The store, where the next `conflicts` saves lose to another write; it counts the loads. */
      const contended = (conflicts: number) => {
        let left = conflicts;
        let loads = 0;
        const store = Object.create(escalations) as InMemoryEscalationRepository;
        store.findById = (id: string) => ((loads += 1), escalations.findById(id));
        store.save = (escalation) => (left-- > 0 ? Promise.resolve(Err(new ConcurrencyError('Escalation', escalation.id))) : escalations.save(escalation));
        return { store, loads: () => loads };
      };
      const run = (store: InMemoryEscalationRepository) =>
        new RecomputeLevelSlaDueInstants({ escalations: store, terms, keeper, unitOfWork: new InMemoryUnitOfWork(), contexts, logger }).execute({ tenantId: TEST_TENANT_ID, productId: PRODUCT });

      it('loads the escalation again and retries, up to three attempts', async () => {
        const id = await anEscalation();
        clock.advance({ minutes: 60 });
        changeAt('2026-10-15T10:00:00Z');
        const { store, loads } = contended(2);
        expect(await run(store)).toEqual({ rescheduled: 1, complete: true });
        expect(loads()).toBe(3);
        expect((await slaOf(id))?.take?.since).toEqual(at('2026-10-15T10:00:00Z'));
      });

      it('throws the conflict after the third attempt, so the scheduler runs the task again (what is done stays done)', async () => {
        await anEscalation();
        clock.advance({ minutes: 60 });
        changeAt('2026-10-15T10:00:00Z');
        const { store, loads } = contended(3);
        await expect(run(store)).rejects.toBeInstanceOf(ConcurrencyError);
        expect(loads()).toBe(3);
      });
    });

    // ADR-0058 §8: products.sla-configured runs this walk on every change of the SLA, so turning it off or on rewrites the due key of the queues.
    it('makes the open escalations of the product follow its SLA switch, page after page, idempotent, and leaves the others alone', async () => {
      terms.configure(OTHER_PRODUCT, levelSlaOn());
      const ids = [await anEscalation(), await anEscalation(), await anEscalation()];
      const elsewhere = await anEscalation(TICKET, OTHER_PRODUCT);
      const keyOf = async (id: string) => (await escalations.findById(id)).unwrap().levelSlaDueKey;
      terms.configure(PRODUCT, levelSlaOn({ enabled: false, enabledAt: null }));
      expect(await recompute()).toEqual({ rescheduled: 3, complete: true });
      for (const id of ids) expect(await keyOf(id)).toEqual(NO_LEVEL_SLA_DUE);
      expect(await keyOf(elsewhere)).toEqual(at('2026-10-15T13:00:00Z'));
      expect(await recompute()).toEqual({ rescheduled: 0, complete: true }); // idempotent
      terms.configure(PRODUCT, levelSlaOn());
      expect(await recompute()).toEqual({ rescheduled: 3, complete: true });
      for (const id of ids) expect(await keyOf(id)).toEqual(at('2026-10-15T13:00:00Z')); // 240 minutes to take, from 09:00: the clocks kept counting
    });

    // ADR-0136 §3: products.sla-configured runs this walk on every change of the SLA, so a team switch reaches the escalations nobody touches.
    describe('the take switch of a team (ADR-0136 §3)', () => {
      const takeTasks = () => scheduler.pending().filter((task) => task.payload['clock'] === 'TAKE').length;
      const offFor = (...teamIds: string[]) => terms.configure(PRODUCT, levelSlaOn({ unmeasuredTakeTeamIds: teamIds }));
      const leg = async (id: string) => (await escalations.findById(id)).unwrap().levelSla;
      const redirectToBilling = (escalation: Escalation): void => {
        expectOk(escalation.redirect(BILLING, 'Billing', agentCtx(SPECIALIST)));
        escalation.keepLevelSla(levelSlaOn().calendar, agentCtx(SPECIALIST));
      };

      it('suspends the take of the pending legs of an off team, page after page, with its notices, leaving taken, ended and other teams legs, idempotent', async () => {
        const pendings = [await anEscalation(), await anEscalation(), await anEscalation()];
        const taken = await anEscalation(OTHER_TICKET, PRODUCT, (escalation) => expectOk(escalation.take(agentCtx(SPECIALIST))));
        const ended = await anEscalation(TICKET, PRODUCT, (escalation) => expectOk(escalation.returnToHelpDesk('Not ours', agentCtx(SPECIALIST))));
        const elsewhere = await anEscalation(TICKET, PRODUCT, redirectToBilling);
        terms.configure(OTHER_PRODUCT, levelSlaOn({ unmeasuredTakeTeamIds: [TECH.id] }));
        const other = await anEscalation(TICKET, OTHER_PRODUCT);
        offFor(TECH.id);
        const before = takeTasks();
        expect(before).toBeGreaterThan(0);
        expect(await new RecomputeLevelSlaDueInstants({ escalations, terms, keeper, unitOfWork: new InMemoryUnitOfWork(), contexts, logger, pageSize: 2 }).execute({ tenantId: TEST_TENANT_ID, productId: PRODUCT })).toEqual({ rescheduled: 3, complete: true });
        for (const id of pendings) expect(await leg(id)).toMatchObject({ takeSuspended: true, take: { state: 'RUNNING' } });
        expect(await leg(taken)).toMatchObject({ takeSuspended: false, take: { state: 'STOPPED' } });
        expect(await leg(ended)).toMatchObject({ takeSuspended: false });
        expect(await leg(elsewhere)).toMatchObject({ takeSuspended: false, take: { state: 'RUNNING' } }); // its current leg is at BILLING
        expect(await leg(other)).toMatchObject({ takeSuspended: false }); // another product: its own switch rules, not this walk
        expect(scheduler.pending().filter((task) => pendings.includes(task.payload['escalationId'] as string) && task.payload['clock'] === 'TAKE')).toEqual([]); // their take notices are cancelled
        expect(takeTasks()).toBeLessThan(before);
        expect(await recompute()).toEqual({ rescheduled: 0, complete: true }); // idempotent
      });

      it('resumes the take of the legs of a team that measures it again, with the time it counted, and re-arms its notices', async () => {
        const id = await anEscalation();
        offFor(TECH.id);
        await recompute();
        expect(await leg(id)).toMatchObject({ takeSuspended: true });
        clock.advance({ minutes: 200 });
        offFor();
        expect(await recompute()).toEqual({ rescheduled: 1, complete: true });
        expect(await leg(id)).toMatchObject({ takeSuspended: false, take: { state: 'RUNNING', dueAt: at('2026-10-15T13:00:00Z') } }); // the due instant keeps the 200 minutes it counted while suspended
        expect(scheduler.pending().filter((task) => task.payload['escalationId'] === id && task.payload['clock'] === 'TAKE').map((task) => task.payload['kind'])).toEqual(['AT_RISK', 'BREACHED']);
        expect(await recompute()).toEqual({ rescheduled: 0, complete: true });
      });

      it('counts only the current leg: the stale suspension of an earlier leg of a redirected escalation is no business of the walk', async () => {
        const redirected = await anEscalation(TICKET, PRODUCT, (escalation) => {
          offFor(TECH.id);
          expect(escalation.followTakeSwitch(false)).toBe(true);
          redirectToBilling(escalation);
        });
        offFor(TECH.id);
        expect(await recompute()).toEqual({ rescheduled: 0, complete: true }); // the current leg at BILLING runs its take; the old suspension is no business of the walk
        offFor();
        expect(await recompute()).toEqual({ rescheduled: 0, complete: true });
        expect(await leg(redirected)).toMatchObject({ takeSuspended: false, take: { state: 'RUNNING' } });
      });

      it('leaves a product with its SLA off alone: the whole-SLA switch rules and the team switch is applied once it is on', async () => {
        const id = await anEscalation();
        terms.configure(PRODUCT, levelSlaOn({ enabled: false, enabledAt: null, unmeasuredTakeTeamIds: [TECH.id] }));
        await recompute();
        expect(await leg(id)).toMatchObject({ takeSuspended: false });
        expect((await escalations.findById(id)).unwrap().toSnapshot().levelSlaSuspended).toBe(true);
        terms.configure(PRODUCT, levelSlaOn({ unmeasuredTakeTeamIds: [TECH.id] }));
        await recompute();
        expect(await leg(id)).toMatchObject({ takeSuspended: true });
      });
    });

    it('does nothing when the calendar never changed', async () => {
      await anEscalation();
      expect(await recompute()).toEqual({ rescheduled: 0, complete: true });
    });

    it('starts over with the newest change when the calendar changes while it runs, and says it did not finish after its last round', async () => {
      await anEscalation();
      clock.advance({ minutes: 60 });
      changeAt('2026-10-15T10:00:00Z');
      let reads = 0;
      const moving = new FakeLevelSlaTermsDirectory();
      const base = levelSlaOn({ calendar: office });
      moving.termsOf = () => {
        reads += 1;
        return Promise.resolve(Some({ ...base, calendarHistory: [{ calendar: levelSlaOn().calendar, until: new Date(at('2026-10-15T10:00:00Z').getTime() + reads) }] }));
      };
      const result = await new RecomputeLevelSlaDueInstants({ escalations, terms: moving, keeper, unitOfWork: new InMemoryUnitOfWork(), contexts, logger }).execute({ tenantId: TEST_TENANT_ID, productId: PRODUCT });
      expect(result.complete).toBe(false);
    });
  });
});

/**
 * ADR-0060 §4, §5: the level clocks of a leg take the policy of the company of the escalated ticket when the leg starts, a priority change takes the policy that
 * company has now, and a change of the ticket's company retargets the current leg of its open escalations (the consumer of `ticketing.ticket-company-changed`).
 */
describe('the level clocks and the SLA policy of the ticket company (ADR-0060)', () => {
  const COMPANY = '00000000-0000-7000-8000-00000000c0a1';
  const PREMIUM = '00000000-0000-7000-8000-00000000f0a1';
  const premiumTargets = { URGENT: { takeMinutes: 10, resolveMinutes: 60 }, HIGH: { takeMinutes: 20, resolveMinutes: 90 }, NORMAL: { takeMinutes: 60, resolveMinutes: 300 }, LOW: { takeMinutes: 120, resolveMinutes: 600 } };
  let clock: FakeClock;
  let contexts: DefaultDomainContextFactory;
  let escalations: InMemoryEscalationRepository;
  let terms: FakeLevelSlaTermsDirectory;
  let digests: FakeEscalationTicketDigests;
  let keeper: EscalationSlaKeeper;
  const agentCtx = (): DomainContext =>
    contexts.create({ actor: { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: HELPER, tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'AGENT' }], teamIds: [] } });

  beforeEach(() => {
    clock = new FakeClock(at('2026-10-15T09:00:00Z'));
    contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
    escalations = new InMemoryEscalationRepository();
    terms = new FakeLevelSlaTermsDirectory();
    terms.configure(PRODUCT, levelSlaOn()); // the default policy: NORMAL 240 / 1080
    terms.configureCompany(PRODUCT, COMPANY, levelSlaOn({ policyId: PREMIUM, targets: premiumTargets }));
    digests = new FakeEscalationTicketDigests();
    digests.put({ id: TICKET, number: 'IBU-7', subject: null, excerpt: 'x', priority: 'NORMAL' });
    keeper = new EscalationSlaKeeper({ terms, tickets: digests, logger: new FakeAppLogger(), notices: new LevelSlaNotices(new InMemoryScheduler(new FakeIdGenerator())) });
  });
  const anEscalation = async (): Promise<string> => {
    const escalation = expectOk(Escalation.open({ productId: PRODUCT, ownerTeamId: HELP_DESK, ticketId: TICKET, windowKey: null, target: TECH, reason: 'Login fails', summary: 'Since Monday' }, agentCtx()));
    await keeper.follow(escalation, agentCtx());
    expectOk(await escalations.save(escalation));
    return escalation.id;
  };
  const slaOf = async (id: string): Promise<LegSlaSnapshot | null> => (await escalations.findById(id)).unwrap().levelSla;
  const deps = () => ({ escalations, keeper, unitOfWork: new InMemoryUnitOfWork(), contexts });

  it('starts the clocks of a leg with the policy of the company of the ticket, and with the default policy without one (§4)', async () => {
    const without = await anEscalation();
    expect(await slaOf(without)).toMatchObject({ policyId: DEFAULT_LEVEL_SLA_POLICY, take: { targetMinutes: 240 }, resolve: { targetMinutes: 1080 } });
    digests.setCompany(TICKET, COMPANY);
    const ofCompany = await anEscalation();
    expect(await slaOf(ofCompany)).toMatchObject({ policyId: PREMIUM, take: { targetMinutes: 60 }, resolve: { targetMinutes: 300 } });
  });

  it('recalculates a priority change with the policy the company of the ticket has now', async () => {
    const id = await anEscalation();
    digests.setCompany(TICKET, COMPANY); // linked since the leg started
    digests.put({ id: TICKET, number: 'IBU-7', subject: null, excerpt: 'x', priority: 'URGENT' });
    expect(await new RecalculateEscalationLevelSla(deps()).execute({ tenantId: TEST_TENANT_ID, ticketId: TICKET })).toEqual({ recalculated: 1 });
    expect(await slaOf(id)).toMatchObject({ policyId: PREMIUM, priority: 'URGENT', take: { targetMinutes: 10 }, resolve: { targetMinutes: 60 } });
  });

  it('leaves the clocks as they are on a priority change when ticketing cannot answer the ticket, never falling back to the default policy (R3)', async () => {
    digests.setCompany(TICKET, COMPANY);
    const id = await anEscalation();
    const logger = new FakeAppLogger();
    const blind = new EscalationSlaKeeper({ terms, tickets: new FakeEscalationTicketDigests(), logger, notices: new LevelSlaNotices(new InMemoryScheduler(new FakeIdGenerator())) });
    const recalculate = new RecalculateEscalationLevelSla({ ...deps(), keeper: blind });
    expect(await recalculate.execute({ tenantId: TEST_TENANT_ID, ticketId: TICKET })).toEqual({ recalculated: 0 });
    expect(await slaOf(id)).toMatchObject({ policyId: PREMIUM, priority: 'NORMAL', take: { targetMinutes: 60 } });
    expect(logger.warnings).toEqual([{ event: 'escalation_sla_priority_missing', fields: { escalationId: id, ticketId: TICKET } }]);
  });

  it('retargets the current leg of the open escalations of a ticket whose company changed, keeping the elapsed time, once (§5)', async () => {
    const id = await anEscalation();
    clock.advance({ minutes: 20 });
    digests.setCompany(TICKET, COMPANY);
    const retarget = () => new RetargetEscalationLevelSlaForCompany(deps()).execute({ tenantId: TEST_TENANT_ID, ticketId: TICKET });
    expect(await retarget()).toEqual({ retargeted: 1 });
    expect(await slaOf(id)).toMatchObject({ policyId: PREMIUM, priority: 'NORMAL', take: { targetMinutes: 60, elapsedMinutes: 20, dueAt: at('2026-10-15T10:00:00Z') }, resolve: { targetMinutes: 300 } });
    expect(await retarget()).toEqual({ retargeted: 0 }); // a redelivered event changes nothing
    digests.setCompany(TICKET, null); // unlinked: the default policy
    expect(await retarget()).toEqual({ retargeted: 1 });
    expect(await slaOf(id)).toMatchObject({ policyId: DEFAULT_LEVEL_SLA_POLICY, take: { targetMinutes: 240 } });
  });

  it('keeps the company of every escalation of the ticket, open or closed, current with the ticket (R3 review: the history of a company)', async () => {
    const CONTACT = '00000000-0000-7000-8000-0000000000d1';
    const open = expectOk(Escalation.open({ productId: PRODUCT, ownerTeamId: HELP_DESK, ticketId: TICKET, windowKey: null, target: TECH, reason: 'Login fails', summary: 'Since Monday', customer: { contactId: CONTACT, companyId: null } }, agentCtx()));
    expectOk(await escalations.save(open));
    const closed = expectOk(Escalation.open({ productId: PRODUCT, ownerTeamId: HELP_DESK, ticketId: TICKET, windowKey: null, target: TECH, reason: 'Login fails', summary: 'Since Monday', customer: { contactId: CONTACT, companyId: null } }, agentCtx()));
    expectOk(closed.returnToHelpDesk('Not ours', agentCtx()));
    expectOk(await escalations.save(closed));
    digests.setCompany(TICKET, COMPANY);
    await new RetargetEscalationLevelSlaForCompany(deps()).execute({ tenantId: TEST_TENANT_ID, ticketId: TICKET });
    expect(escalations.snapshots().map((s) => s.tickets[0]?.customer)).toEqual([{ contactId: CONTACT, companyId: COMPANY }, { contactId: CONTACT, companyId: COMPANY }]);
  });

  it('links the escalation of a free-mail customer, and one recorded without ids, to the company their ticket gets later (R3 review)', async () => {
    const opened = (customer: { contactId: string | null; companyId: string | null }) =>
      expectOk(Escalation.open({ productId: PRODUCT, ownerTeamId: HELP_DESK, ticketId: TICKET, windowKey: null, target: TECH, reason: 'Login fails', summary: 'Since Monday', customer }, agentCtx()));
    expectOk(await escalations.save(opened({ contactId: '00000000-0000-7000-8000-0000000000d1', companyId: null })));
    expectOk(await escalations.save(opened({ contactId: null, companyId: null })));
    digests.setCompany(TICKET, COMPANY);
    await new RetargetEscalationLevelSlaForCompany(deps()).execute({ tenantId: TEST_TENANT_ID, ticketId: TICKET });
    expect(escalations.snapshots().map((s) => s.tickets[0]?.customer?.companyId)).toEqual([COMPANY, COMPANY]);
  });
});

/**
 * ADR-0066 §3: an escalation with several linked tickets counts with the priority and the company of its GOVERNING ticket: the one whose priority and company
 * policy give the shortest resolve target for the current level; on a tie, the origin ticket, then the one linked first. Recomputed on a priority or company
 * change of any linked ticket, reading the facts every linked ticket has now (never the priority an event carries), keeping the elapsed time (ADR-0059 §2).
 */
describe('the governing ticket of an escalation with several linked tickets (ADR-0066 §3)', () => {
  const B = '00000000-0000-7000-8000-0000000000b2';
  const C = '00000000-0000-7000-8000-0000000000b3';
  const COMPANY = '00000000-0000-7000-8000-00000000c0a1';
  const PREMIUM = '00000000-0000-7000-8000-00000000f0a1';
  // the default HIGH resolve target and the premium NORMAL one are both 300: a tie between two different (priority, policy) pairs
  const defaultTargets = { URGENT: { takeMinutes: 30, resolveMinutes: 240 }, HIGH: { takeMinutes: 120, resolveMinutes: 300 }, NORMAL: { takeMinutes: 240, resolveMinutes: 1080 }, LOW: { takeMinutes: 540, resolveMinutes: 2160 } };
  const premiumTargets = { URGENT: { takeMinutes: 10, resolveMinutes: 60 }, HIGH: { takeMinutes: 20, resolveMinutes: 90 }, NORMAL: { takeMinutes: 60, resolveMinutes: 300 }, LOW: { takeMinutes: 120, resolveMinutes: 600 } };
  let clock: FakeClock;
  let contexts: DefaultDomainContextFactory;
  let escalations: InMemoryEscalationRepository;
  let digests: FakeEscalationTicketDigests;
  let keeper: EscalationSlaKeeper;
  let terms: FakeLevelSlaTermsDirectory;
  let logger: FakeAppLogger;
  const agentCtx = (): DomainContext =>
    contexts.create({ actor: { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: HELPER, tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'AGENT' }], teamIds: [] } });
  const ticket = (id: string, priority: 'URGENT' | 'HIGH' | 'NORMAL' | 'LOW', companyId: string | null = null): void => {
    digests.put({ id, number: `IBU-${id.slice(-2)}`, subject: null, excerpt: 'x', priority });
    digests.setCompany(id, companyId);
  };

  beforeEach(() => {
    clock = new FakeClock(at('2026-10-15T09:00:00Z'));
    contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
    escalations = new InMemoryEscalationRepository();
    terms = new FakeLevelSlaTermsDirectory();
    logger = new FakeAppLogger();
    terms.configure(PRODUCT, levelSlaOn({ targets: defaultTargets }));
    terms.configureCompany(PRODUCT, COMPANY, levelSlaOn({ policyId: PREMIUM, targets: premiumTargets }));
    digests = new FakeEscalationTicketDigests();
    ticket(TICKET, 'NORMAL');
    keeper = new EscalationSlaKeeper({ terms, tickets: digests, logger, notices: new LevelSlaNotices(new InMemoryScheduler(new FakeIdGenerator())) });
  });

  /** An escalation of TICKET with its clocks, then `linked` linked to it (each in its own window), saved. */
  const anEscalation = async (...linked: string[]): Promise<string> => {
    const escalation = expectOk(Escalation.open({ productId: PRODUCT, ownerTeamId: HELP_DESK, ticketId: TICKET, windowKey: null, target: TECH, reason: 'Login fails', summary: 'Since Monday' }, agentCtx()));
    await keeper.follow(escalation, agentCtx());
    for (const ticketId of linked) expectOk(escalation.linkTicket({ ticketId, windowKey: ticketId }, agentCtx()));
    expectOk(await escalations.save(escalation));
    return escalation.id;
  };
  const slaOf = async (id: string): Promise<LegSlaSnapshot | null> => (await escalations.findById(id)).unwrap().levelSla;
  const deps = () => ({ escalations, keeper, unitOfWork: new InMemoryUnitOfWork(), contexts });
  const priorityChanged = (ticketId: string) => new RecalculateEscalationLevelSla(deps()).execute({ tenantId: TEST_TENANT_ID, ticketId });
  const companyChanged = (ticketId: string) => new RetargetEscalationLevelSlaForCompany(deps()).execute({ tenantId: TEST_TENANT_ID, ticketId });
  const retarget = async (id: string): Promise<boolean> => {
    const escalation = (await escalations.findById(id)).unwrap();
    const changed = await keeper.retarget(escalation, agentCtx());
    expectOk(await escalations.save(escalation));
    return changed;
  };

  it('follows a linked ticket whose priority becomes the strictest, keeping the elapsed time, and reads the facts of every ticket instead of the event', async () => {
    ticket(B, 'NORMAL');
    const id = await anEscalation(B);
    clock.advance({ minutes: 20 });
    ticket(B, 'URGENT');
    expect(await priorityChanged(B)).toEqual({ recalculated: 1 });
    expect(await slaOf(id)).toMatchObject({ priority: 'URGENT', resolve: { targetMinutes: 240, elapsedMinutes: 20, dueAt: at('2026-10-15T13:00:00Z') } });
    ticket(TICKET, 'HIGH'); // the origin changed, but B still governs
    expect(await priorityChanged(TICKET)).toEqual({ recalculated: 0 });
    expect((await slaOf(id))?.priority).toBe('URGENT');
    ticket(B, 'LOW'); // B no longer governs: the origin's HIGH does
    expect(await priorityChanged(B)).toEqual({ recalculated: 1 });
    expect(await slaOf(id)).toMatchObject({ priority: 'HIGH', resolve: { targetMinutes: 300 } });
  });

  it('follows the policy of a linked ticket whose company change makes it the strictest (ADR-0060 §5)', async () => {
    ticket(B, 'NORMAL');
    const id = await anEscalation(B);
    digests.setCompany(B, COMPANY);
    expect(await companyChanged(B)).toEqual({ retargeted: 1 });
    expect(await slaOf(id)).toMatchObject({ policyId: PREMIUM, priority: 'NORMAL', resolve: { targetMinutes: 300 } });
  });

  it('breaks a tie with the origin ticket, then with the ticket linked first', async () => {
    ticket(TICKET, 'LOW');
    ticket(B, 'NORMAL', COMPANY); // premium NORMAL: 300
    ticket(C, 'HIGH'); // default HIGH: 300
    const bFirst = await anEscalation(B, C);
    expect(await retarget(bFirst)).toBe(true);
    expect(await slaOf(bFirst)).toMatchObject({ policyId: PREMIUM, priority: 'NORMAL' });
    const cFirst = await anEscalation(C, B);
    expect(await retarget(cFirst)).toBe(true);
    expect(await slaOf(cFirst)).toMatchObject({ policyId: DEFAULT_LEVEL_SLA_POLICY, priority: 'HIGH' });
    ticket(TICKET, 'HIGH'); // the origin ties too: it governs
    expect(await retarget(bFirst)).toBe(true);
    expect(await slaOf(bFirst)).toMatchObject({ policyId: DEFAULT_LEVEL_SLA_POLICY, priority: 'HIGH' });
  });

  it('makes a smaller target that is already exceeded due at the instant of the change', async () => {
    ticket(B, 'URGENT');
    const id = await anEscalation();
    clock.advance({ minutes: 600 });
    const escalation = (await escalations.findById(id)).unwrap();
    expectOk(escalation.linkTicket({ ticketId: B, windowKey: B }, agentCtx()));
    expect(await keeper.retarget(escalation, agentCtx())).toBe(true);
    expect(escalation.levelSla?.resolve).toMatchObject({ targetMinutes: 240, dueAt: at('2026-10-15T19:00:00Z'), breachedAt: at('2026-10-15T19:00:00Z') });
  });

  it('starts the clocks of a redirect with the ticket that governs then', async () => {
    ticket(B, 'URGENT');
    const id = await anEscalation(B); // linked after the clocks of the first leg started: they keep NORMAL until a change
    const escalation = (await escalations.findById(id)).unwrap();
    expectOk(escalation.redirect({ id: '00000000-0000-7000-8000-0000000000c3', productId: PRODUCT, level: 2 }, 'Billing', contexts.create({ actor: { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: SPECIALIST, tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'AGENT' }], teamIds: [TECH.id] } })));
    await keeper.follow(escalation, agentCtx());
    expect(escalation.levelSla).toMatchObject({ priority: 'URGENT', resolve: { targetMinutes: 240 } });
  });

  describe('a partial read of the linked tickets (R3 review)', () => {
    it('leaves out a linked ticket ticketing does not answer: a known one governs, and the unknown one is logged once with ids only', async () => {
      const unknown = '00000000-0000-7000-8000-0000000000b4'; // linked, but ticketing has no facts of it
      ticket(B, 'URGENT');
      const id = await anEscalation(unknown, B);
      logger.warnings.length = 0;

      expect(await retarget(id)).toBe(true);

      expect(await slaOf(id)).toMatchObject({ priority: 'URGENT', resolve: { targetMinutes: 240 } });
      const missing = logger.warnings.filter((line) => line.event === 'escalation_sla_priority_missing');
      expect(missing).toEqual([{ event: 'escalation_sla_priority_missing', fields: { escalationId: id, ticketId: unknown } }]);
    });

    it('never retargets when the policy of one linked ticket company cannot be read: the clocks stay as they are', async () => {
      const BROKEN_COMPANY = '00000000-0000-7000-8000-00000000c0a2';
      const readable = terms.termsOf.bind(terms);
      terms.termsOf = (productId, companyId) => (companyId === BROKEN_COMPANY ? Promise.resolve(None) : readable(productId, companyId));
      ticket(B, 'URGENT'); // would govern
      ticket(C, 'LOW', BROKEN_COMPANY);
      const id = await anEscalation(B, C);
      const before = await slaOf(id);

      expect(await retarget(id)).toBe(false);

      expect(await slaOf(id)).toEqual(before);
      expect(before).toMatchObject({ priority: 'NORMAL' });
      const missing = logger.warnings.filter((line) => line.event === 'escalation_sla_terms_missing');
      expect(missing).toEqual([{ event: 'escalation_sla_terms_missing', fields: { escalationId: id, productId: PRODUCT } }]);
    });
  });
});
