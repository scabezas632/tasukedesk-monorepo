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
import { Err, Some } from '../../../shared/kernel/result.js';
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
    const recalculate = (priority: 'URGENT' | 'HIGH' | 'NORMAL' | 'LOW', ticketId = TICKET) =>
      new RecalculateEscalationLevelSla({ escalations, keeper, unitOfWork: new InMemoryUnitOfWork(), contexts }).execute({ tenantId: TEST_TENANT_ID, ticketId, priority });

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
      expect((await slaOf(elsewhere))?.take.since).toEqual(at('2026-10-15T09:00:00Z'));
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
        expect((await slaOf(id))?.take.since).toEqual(at('2026-10-15T10:00:00Z'));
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
    expect(await new RecalculateEscalationLevelSla(deps()).execute({ tenantId: TEST_TENANT_ID, ticketId: TICKET, priority: 'URGENT' })).toEqual({ recalculated: 1 });
    expect(await slaOf(id)).toMatchObject({ policyId: PREMIUM, priority: 'URGENT', take: { targetMinutes: 10 }, resolve: { targetMinutes: 60 } });
  });

  it('leaves the clocks as they are on a priority change when ticketing cannot answer the ticket, never falling back to the default policy (R3)', async () => {
    digests.setCompany(TICKET, COMPANY);
    const id = await anEscalation();
    const logger = new FakeAppLogger();
    const blind = new EscalationSlaKeeper({ terms, tickets: new FakeEscalationTicketDigests(), logger, notices: new LevelSlaNotices(new InMemoryScheduler(new FakeIdGenerator())) });
    const recalculate = new RecalculateEscalationLevelSla({ ...deps(), keeper: blind });
    expect(await recalculate.execute({ tenantId: TEST_TENANT_ID, ticketId: TICKET, priority: 'URGENT' })).toEqual({ recalculated: 0 });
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
