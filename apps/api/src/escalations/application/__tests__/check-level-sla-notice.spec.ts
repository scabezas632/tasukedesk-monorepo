import { beforeEach, describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeEscalationTicketDigests, FakeLevelSlaTermsDirectory, levelSlaOn } from '../../../../test/fakes/fake-escalation-ports.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryEscalationRepository } from '../../../../test/in-memory/in-memory-escalation.repository.js';
import { InMemoryScheduler } from '../../../../test/in-memory/in-memory-scheduler.js';
import { expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import type { DomainContext } from '../../../shared/kernel/domain-context.js';
import { Escalation } from '../../domain/escalation.js';
import { CheckLevelSlaNotice } from '../check-level-sla-notice.js';
import { clockCalendarOf, EscalationSlaKeeper } from '../escalation-sla-keeper.js';
import { LevelSlaNotices } from '../level-sla-notices.js';
import type { LevelSlaNoticePayload } from '../level-sla-notices.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const TICKET = '00000000-0000-7000-8000-0000000000b1';
const HELP_DESK = '00000000-0000-7000-8000-0000000000c1';
const TECH = { id: '00000000-0000-7000-8000-0000000000c2', productId: PRODUCT, level: 2 };
const BILLING = { id: '00000000-0000-7000-8000-0000000000c3', productId: PRODUCT, level: 2 };
const HELPER = '00000000-0000-7000-8000-00000000a001';
const SPECIALIST = '00000000-0000-7000-8000-00000000a002';

const T0 = new Date('2026-03-02T10:00:00.000Z');
const at = (minutes: number): Date => new Date(T0.getTime() + minutes * 60_000);

/** ADR-0058 §5, §6: a notice task checks the escalation again when it runs (stale check), and says who must hear of it. */
describe('CheckLevelSlaNotice', () => {
  let clock: FakeClock;
  let contexts: DefaultDomainContextFactory;
  let escalations: InMemoryEscalationRepository;
  let terms: FakeLevelSlaTermsDirectory;
  let keeper: EscalationSlaKeeper;
  let digests: FakeEscalationTicketDigests;
  let check: CheckLevelSlaNotice;
  let frozen: Set<string>;

  const ctxOf = (agentId: string): DomainContext =>
    contexts.create({ actor: { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId, tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'AGENT' }], teamIds: [] } });

  beforeEach(() => {
    clock = new FakeClock(T0);
    contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
    escalations = new InMemoryEscalationRepository();
    terms = new FakeLevelSlaTermsDirectory();
    terms.configure(PRODUCT, levelSlaOn());
    digests = new FakeEscalationTicketDigests();
    digests.put({ id: TICKET, number: 'IBU-7', subject: null, excerpt: 'x', priority: 'URGENT' }); // 30 min to take, 240 to resolve
    keeper = new EscalationSlaKeeper({ terms, tickets: digests, logger: new FakeAppLogger(), notices: new LevelSlaNotices(new InMemoryScheduler(new FakeIdGenerator())) });
    frozen = new Set();
    check = new CheckLevelSlaNotice({ escalations, terms, tickets: { isFrozen: (ticketId) => Promise.resolve(frozen.has(ticketId)) }, clock });
  });

  const anEscalation = async (act: (escalation: Escalation) => void = () => undefined): Promise<string> => {
    const escalation = expectOk(Escalation.open({ productId: PRODUCT, ownerTeamId: HELP_DESK, ticketId: TICKET, windowKey: null, target: TECH, reason: 'Login fails', summary: 'Since Monday' }, ctxOf(HELPER)));
    await keeper.follow(escalation, ctxOf(HELPER));
    act(escalation);
    await keeper.follow(escalation, ctxOf(SPECIALIST));
    expectOk(await escalations.save(escalation));
    return escalation.id;
  };
  const notice = (escalationId: string, overrides: Partial<LevelSlaNoticePayload> = {}): LevelSlaNoticePayload => ({ escalationId, leg: 0, clock: 'TAKE', kind: 'AT_RISK', ...overrides });
  const advanceTo = (minutes: number): void => clock.advance({ milliseconds: at(minutes).getTime() - clock.now().getTime() });

  it('names the team of the current leg while nobody took it (its supervisors are told), with the tickets of the escalation', async () => {
    const id = await anEscalation();
    advanceTo(23);
    expect(await check.execute(notice(id))).toEqual({ kind: 'NOTIFY', productId: PRODUCT, ticketIds: [TICKET], takerId: null, teamId: TECH.id, level: 2, round: 0, dueAt: at(30) });
    advanceTo(30);
    expect(await check.execute(notice(id, { kind: 'BREACHED' }))).toEqual({ kind: 'NOTIFY', productId: PRODUCT, ticketIds: [TICKET], takerId: null, teamId: TECH.id, level: 2, round: 0, dueAt: at(30) });
  });

  // ADR-0136 §3, §4: a take notice already scheduled is not sent once the team does not measure it, even before the background task suspended the clock.
  it('tells nobody of a take notice while the live switch of the team is off, and still tells of the time to resolve', async () => {
    const id = await anEscalation();
    advanceTo(30);
    terms.configure(PRODUCT, levelSlaOn({ unmeasuredTakeTeamIds: [TECH.id] }));
    expect(await check.execute(notice(id))).toEqual({ kind: 'STALE' });
    expect(await check.execute(notice(id, { kind: 'BREACHED' }))).toEqual({ kind: 'STALE' });
    advanceTo(240);
    expect(await check.execute(notice(id, { clock: 'RESOLVE', kind: 'BREACHED' }))).toMatchObject({ kind: 'NOTIFY', teamId: TECH.id });
    terms.configure(PRODUCT, levelSlaOn({ unmeasuredTakeTeamIds: [BILLING.id] })); // another team off: this one measures it
    advanceTo(30);
    expect(await check.execute(notice(id, { kind: 'BREACHED' }))).toMatchObject({ kind: 'NOTIFY' });
  });

  it('tells nobody of an escalation opened from a ticket whose data are frozen (ADR-0191 §5)', async () => {
    const id = await anEscalation();
    frozen.add(TICKET);
    advanceTo(23);
    expect(await check.execute(notice(id))).toEqual({ kind: 'STALE' });
    frozen.clear();
    expect(await check.execute(notice(id))).toMatchObject({ kind: 'NOTIFY' });
  });

  it('tells who took it once somebody did', async () => {
    const id = await anEscalation((escalation) => expectOk(escalation.take(ctxOf(SPECIALIST))));
    advanceTo(240);
    expect(await check.execute(notice(id, { clock: 'RESOLVE', kind: 'BREACHED' }))).toEqual({ kind: 'NOTIFY', productId: PRODUCT, ticketIds: [TICKET], takerId: SPECIALIST, teamId: TECH.id, level: 2, round: 0, dueAt: at(240) });
  });

  // ADR-0130 §3: a PENDING assigned escalation is not taken, so its take clock runs on, and the assignee (its holder) hears of its risk and breach.
  it('tells the assignee of an escalation that is assigned and not taken, whose time to take keeps running', async () => {
    const id = await anEscalation((escalation) => expectOk(escalation.assign(SPECIALIST, ctxOf(HELPER))));
    advanceTo(23);
    expect(await check.execute(notice(id))).toEqual({ kind: 'NOTIFY', productId: PRODUCT, ticketIds: [TICKET], takerId: SPECIALIST, teamId: TECH.id, level: 2, round: 0, dueAt: at(30) });
    advanceTo(30);
    expect(await check.execute(notice(id, { kind: 'BREACHED' }))).toMatchObject({ kind: 'NOTIFY', takerId: SPECIALIST });
  });

  it('runs again later when the clock moved its instant ahead (a pause, a priority change)', async () => {
    const id = await anEscalation((escalation) => expectOk(escalation.take(ctxOf(SPECIALIST))));
    advanceTo(100);
    expect(await check.execute(notice(id, { clock: 'RESOLVE', kind: 'AT_RISK' }))).toEqual({ kind: 'LATER', runAt: at(180) });
  });

  it.each<[string, (escalation: Escalation) => void, Partial<LevelSlaNoticePayload>]>([
    ['its clock was met', (escalation) => expectOk(escalation.take(ctxOf(SPECIALIST))), {}],
    ['its clock is paused', (escalation) => { expectOk(escalation.take(ctxOf(SPECIALIST))); expectOk(escalation.requestInformation('Which?', ctxOf(SPECIALIST))); }, { clock: 'RESOLVE', kind: 'BREACHED' }],
    ['the escalation was returned', (escalation) => expectOk(escalation.returnToHelpDesk('Not ours', ctxOf(SPECIALIST))), { kind: 'BREACHED' }],
    ['the leg ended with a redirect', (escalation) => expectOk(escalation.redirect(BILLING, 'Billing', ctxOf(SPECIALIST))), { kind: 'BREACHED' }],
  ])('tells nobody when %s (stale)', async (_, act, overrides) => {
    const id = await anEscalation(act);
    advanceTo(1000);
    expect(await check.execute(notice(id, overrides))).toEqual({ kind: 'STALE' });
  });

  it('names the due stretch of the notice: a priority change that took the clock out of risk starts a new one, told again when it re-enters', async () => {
    const id = await anEscalation(); // URGENT: 30 minutes to take
    advanceTo(25);
    expect(await check.execute(notice(id))).toMatchObject({ kind: 'NOTIFY', round: 0 });
    const escalation = (await escalations.findById(id)).unwrap();
    digests.put({ id: TICKET, number: 'IBU-7', subject: null, excerpt: 'x', priority: 'LOW' });
    expect(await keeper.retarget(escalation, ctxOf(HELPER))).toBe(true); // 540 minutes to take: on time again
    expectOk(await escalations.save(escalation));
    advanceTo(25 + 400); // 425 of 540: at risk again
    expect(await check.execute(notice(id))).toMatchObject({ kind: 'NOTIFY', round: 1 });
  });

  it('tells nobody while the product SLA is off now, whatever its clocks say (no badge, no notice)', async () => {
    const id = await anEscalation();
    advanceTo(1000);
    terms.configure(PRODUCT, levelSlaOn({ enabled: false, enabledAt: null }));
    expect(await check.execute(notice(id, { kind: 'BREACHED' }))).toEqual({ kind: 'STALE' });
  });

  // ADR-0136 §4: a take notice already scheduled is not sent once the take is missing or suspended; the time to resolve keeps telling.
  describe('a take that is missing or suspended (ADR-0136)', () => {
    /**
     * An escalation whose take was suspended while its team did not measure it, and whose team measures it again NOW, before the background task resumed it: the
     * stored flag alone makes the notice stale (the keeper follows the switch of the team on every touch, so the team is off while it is kept).
     */
    const suspendedTake = async (): Promise<string> => {
      const id = await anEscalation((escalation) => {
        terms.configure(PRODUCT, levelSlaOn({ unmeasuredTakeTeamIds: [TECH.id] })); // the keeper reads it at the second follow
        expect(escalation.followTakeSwitch(false)).toBe(true);
      });
      terms.configure(PRODUCT, levelSlaOn());
      return id;
    };

    it.each<[string, Partial<LevelSlaNoticePayload>]>([
      ['at risk', { kind: 'AT_RISK' }],
      ['breached', { kind: 'BREACHED' }],
    ])('is stale for the %s notice of a suspended take, even past its instant', async (_, overrides) => {
      const id = await suspendedTake();
      advanceTo(40);
      expect(await check.execute(notice(id, overrides))).toEqual({ kind: 'STALE' });
    });

    it('tells the time to resolve of that leg as ever', async () => {
      const id = await suspendedTake();
      advanceTo(240);
      expect(await check.execute(notice(id, { clock: 'RESOLVE', kind: 'BREACHED' }))).toMatchObject({ kind: 'NOTIFY', teamId: TECH.id });
    });

    it('is stale for the take of a leg that has no take clock', async () => {
      const escalation = expectOk(Escalation.open({ productId: PRODUCT, ownerTeamId: HELP_DESK, ticketId: TICKET, windowKey: null, target: TECH, reason: 'Login fails', summary: 'Since Monday' }, ctxOf(HELPER)));
      escalation.startLevelSla({ policyId: null, priority: 'URGENT', targets: { takeMinutes: 30, resolveMinutes: 240 }, calendar: clockCalendarOf((await terms.termsOf(PRODUCT, null)).unwrap()), measureTake: false }, ctxOf(HELPER));
      expectOk(await escalations.save(escalation));
      advanceTo(40);
      expect(await check.execute(notice(escalation.id, { kind: 'BREACHED' }))).toEqual({ kind: 'STALE' });
    });

    it('tells the take again once it is resumed', async () => {
      const id = await suspendedTake();
      advanceTo(40);
      const stored = (await escalations.findById(id)).unwrap();
      expect(stored.followTakeSwitch(true)).toBe(true);
      expectOk(await escalations.save(stored));
      expect(await check.execute(notice(id, { kind: 'BREACHED' }))).toMatchObject({ kind: 'NOTIFY' });
    });
  });

  it('tells nobody that a clock already breached is at risk', async () => {
    const id = await anEscalation();
    advanceTo(31);
    expect(await check.execute(notice(id))).toEqual({ kind: 'STALE' });
  });

  it('is stale for an escalation that does not exist, a leg it does not have yet, or one without clocks', async () => {
    expect(await check.execute(notice('00000000-0000-7000-8000-0000000000ff'))).toEqual({ kind: 'STALE' });
    const id = await anEscalation();
    expect(await check.execute(notice(id, { leg: 1 }))).toEqual({ kind: 'STALE' });
    terms.configure(PRODUCT, levelSlaOn({ enabled: false, enabledAt: null }));
    const without = await anEscalation();
    advanceTo(1000);
    expect(await check.execute(notice(without, { kind: 'BREACHED' }))).toEqual({ kind: 'STALE' });
  });
});
