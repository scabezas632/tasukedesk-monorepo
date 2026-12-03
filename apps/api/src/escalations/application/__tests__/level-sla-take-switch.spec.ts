import { beforeEach, describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeEscalationTicketDigests, FakeLevelSlaTermsDirectory, levelSlaOn } from '../../../../test/fakes/fake-escalation-ports.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryEscalationRepository } from '../../../../test/in-memory/in-memory-escalation.repository.js';
import { InMemoryScheduler } from '../../../../test/in-memory/in-memory-scheduler.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { BusinessCalendar } from '../../../shared/kernel/business-calendar.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import type { DomainContext } from '../../../shared/kernel/domain-context.js';
import { Escalation } from '../../domain/escalation.js';
import type { LegSlaSnapshot } from '../../domain/level-sla.js';
import { EscalationSlaKeeper } from '../escalation-sla-keeper.js';
import { LevelSlaNotices } from '../level-sla-notices.js';
import { RecomputeLevelSlaDueInstants } from '../recompute-level-sla.js';

// Regression probes of the independent verification of ADR-0136 (2026-12-03): the take switch of a team meets the
// calendar change, a redirect between unmeasured teams, a late resume and the product SLA switch.

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const TICKET = '00000000-0000-7000-8000-0000000000b1';
const HELP_DESK = '00000000-0000-7000-8000-0000000000c1';
const TECH = { id: '00000000-0000-7000-8000-0000000000c2', productId: PRODUCT, level: 2 };
const BILLING = { id: '00000000-0000-7000-8000-0000000000c3', productId: PRODUCT, level: 2 };
const HELPER = '00000000-0000-7000-8000-00000000a001';
const SPECIALIST = '00000000-0000-7000-8000-00000000a002';

const at = (iso: string): Date => new Date(iso);

describe('the take switch of an escalated team across the level SLA recomputes (ADR-0136 §2, §3)', () => {
  let clock: FakeClock;
  let contexts: DefaultDomainContextFactory;
  let escalations: InMemoryEscalationRepository;
  let terms: FakeLevelSlaTermsDirectory;
  let logger: FakeAppLogger;
  let scheduler: InMemoryScheduler;
  let keeper: EscalationSlaKeeper;

  const agentCtx = (agentId: string): DomainContext =>
    contexts.create({ actor: { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId, tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'AGENT' }], teamIds: [] } });

  beforeEach(() => {
    clock = new FakeClock(at('2026-10-15T09:00:00Z')); // a Thursday
    contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
    escalations = new InMemoryEscalationRepository();
    terms = new FakeLevelSlaTermsDirectory();
    terms.configure(PRODUCT, levelSlaOn());
    const digests = new FakeEscalationTicketDigests();
    digests.put({ id: TICKET, number: 'IBU-7', subject: null, excerpt: 'x', priority: 'NORMAL' });
    logger = new FakeAppLogger();
    scheduler = new InMemoryScheduler(new FakeIdGenerator());
    keeper = new EscalationSlaKeeper({ terms, tickets: digests, logger, notices: new LevelSlaNotices(scheduler) });
  });

  /** An escalation of the ticket at TECH with its level clocks (NORMAL: 240 min to take, 1080 to resolve, every minute counts). */
  const anEscalation = async (): Promise<string> => {
    const escalation = expectOk(Escalation.open({ productId: PRODUCT, ownerTeamId: HELP_DESK, ticketId: TICKET, windowKey: null, target: TECH, reason: 'Login fails', summary: 'Since Monday' }, agentCtx(HELPER)));
    await keeper.follow(escalation, agentCtx(HELPER));
    expectOk(await escalations.save(escalation));
    return escalation.id;
  };
  const touched = async (id: string, act: (escalation: Escalation) => void = () => undefined): Promise<void> => {
    const escalation = (await escalations.findById(id)).unwrap();
    act(escalation);
    await keeper.follow(escalation, agentCtx(SPECIALIST));
    expectOk(await escalations.save(escalation));
  };
  const slaOf = async (id: string): Promise<LegSlaSnapshot | null> => (await escalations.findById(id)).unwrap().levelSla;
  const dueKeyOf = async (id: string): Promise<Date> => (await escalations.findById(id)).unwrap().levelSlaDueKey;
  const unmeasuredAt = (...teamIds: string[]): void => terms.configure(PRODUCT, levelSlaOn({ unmeasuredTakeTeamIds: teamIds }));
  const recompute = () =>
    new RecomputeLevelSlaDueInstants({ escalations, terms, keeper, unitOfWork: new InMemoryUnitOfWork(), contexts, logger, pageSize: 2 }).execute({ tenantId: TEST_TENANT_ID, productId: PRODUCT });
  const takeNotices = (id: string) => scheduler.pending().filter((task) => task.payload['escalationId'] === id && task.payload['clock'] === 'TAKE');

  it('rebases a suspended take on a calendar change, keeps it suspended and schedules no take notice for it', async () => {
    const id = await anEscalation();
    unmeasuredAt(TECH.id);
    await recompute();
    clock.advance({ minutes: 60 });
    const office = BusinessCalendar.defaultIn('UTC').unwrap();
    terms.configure(PRODUCT, levelSlaOn({ unmeasuredTakeTeamIds: [TECH.id], calendar: office, calendarHistory: [{ calendar: levelSlaOn().calendar, until: at('2026-10-15T10:00:00Z') }] }));
    clock.advance({ minutes: 60 });
    expect((await recompute()).rescheduled).toBe(1);
    expect(await slaOf(id)).toMatchObject({ takeSuspended: true, take: { elapsedMinutes: 120, since: at('2026-10-15T11:00:00Z') } });
    expect(takeNotices(id)).toEqual([]);
  });

  it('gives no take to a leg redirected between unmeasured teams, not even after both are measured again', async () => {
    unmeasuredAt(TECH.id, BILLING.id);
    const id = await anEscalation();
    await touched(id, (escalation) => expectOk(escalation.redirect(BILLING, 'Billing owns it', agentCtx(SPECIALIST))));
    expect(await slaOf(id)).toMatchObject({ take: null, takeSuspended: false, resolve: { state: 'RUNNING' } });
    unmeasuredAt();
    expect((await recompute()).rescheduled).toBe(0);
    await touched(id);
    expect(await slaOf(id)).toMatchObject({ take: null });
    expect(takeNotices(id)).toEqual([]);
  });

  it('resumes a take past its target with the time it kept counting: its notices come back and it leads the due key again', async () => {
    const id = await anEscalation();
    unmeasuredAt(TECH.id);
    await recompute();
    expect(await dueKeyOf(id)).toEqual(at('2026-10-16T03:00:00Z')); // the time to resolve alone (1080 min)
    clock.advance({ minutes: 300 });
    unmeasuredAt();
    await recompute();
    expect(await slaOf(id)).toMatchObject({ takeSuspended: false, take: { state: 'RUNNING', dueAt: at('2026-10-15T13:00:00Z') } });
    expect(await dueKeyOf(id)).toEqual(at('2026-10-15T13:00:00Z')); // the take (240 min), already past
    expect(takeNotices(id).length).toBeGreaterThan(0);
  });

  it('leaves the take alone while the product SLA is off and suspends it once the SLA is back on', async () => {
    const id = await anEscalation();
    terms.configure(PRODUCT, { ...levelSlaOn({ unmeasuredTakeTeamIds: [TECH.id] }), enabled: false });
    expect((await recompute()).rescheduled).toBe(1); // the whole-SLA switch
    expect(await slaOf(id)).toMatchObject({ takeSuspended: false });
    terms.configure(PRODUCT, levelSlaOn({ unmeasuredTakeTeamIds: [TECH.id] }));
    await recompute();
    expect(await slaOf(id)).toMatchObject({ takeSuspended: true });
  });
});
