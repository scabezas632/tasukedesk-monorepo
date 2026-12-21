import { beforeEach, describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import {
  FakeEscalatedTickets,
  FakeEscalationAgentAccess,
  FakeEscalationTeamDirectory,
  FakeEscalationTicketDigests,
  FakeLevelSlaTermsDirectory,
  levelSlaOn,
  DEFAULT_LEVEL_SLA_POLICY,
  noRelatedLinks,
} from '../../../../test/fakes/fake-escalation-ports.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryEscalationNames } from '../../../../test/in-memory/in-memory-escalation-names.js';
import { InMemoryEscalationRepository } from '../../../../test/in-memory/in-memory-escalation.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { InvalidListQueryError } from '../../../shared/kernel/domain-error.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef, ProductRole } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import type { LegSlaSnapshot } from '../../domain/level-sla.js';
import { EscalationPolicy } from '../escalation.policy.js';
import type { EscalationDeps } from '../escalation-deps.js';
import { EscalateTicket } from '../escalate-ticket.js';
import { AssignEscalation, ProvideEscalationInformation, RedirectEscalation, ReleaseEscalation, RequestEscalationInformation, ResolveEscalation, ReturnEscalation, TakeEscalation } from '../escalation-actions.js';
import { SlaReadUnavailableError } from '../ports/sla-read-unavailable.error.js';
import { clockCalendarOf, EscalationSlaKeeper } from '../escalation-sla-keeper.js';
import { LevelSlaViews } from '../level-sla-views.js';
import { GetEscalation, ListMyHelpDeskEscalations, ListTeamEscalations, ListTicketEscalations } from '../escalation-queries.js';
import { decodeTeamQueueCursor } from '../escalation-queue-cursor.js';
import { NO_LEVEL_SLA_DUE } from '../../domain/level-sla.js';
import { Escalation, levelSlaDueKeyOf } from '../../domain/escalation.js';
import { LEVEL_SLA_NOTICE_TASK, LevelSlaNotices, markOf } from '../level-sla-notices.js';
import { InMemoryScheduler } from '../../../../test/in-memory/in-memory-scheduler.js';
import { AddEscalationNote } from '../escalation-actions.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const TICKET = '00000000-0000-7000-8000-0000000000b1';
const HELP_DESK = '00000000-0000-7000-8000-0000000000c1';
const TECH = '00000000-0000-7000-8000-0000000000c2';
const BILLING = '00000000-0000-7000-8000-0000000000c3';
const DEV = '00000000-0000-7000-8000-0000000000c4';

const agent = (agentId: string, teamIds: string[], role: ProductRole = 'AGENT'): ActorRef => ({ type: 'AGENT', tenantId: TEST_TENANT_ID, agentId, tenantAdmin: false, memberships: [{ productId: PRODUCT, role }], teamIds });
const HELPER = agent('00000000-0000-7000-8000-00000000a001', [HELP_DESK]);
const SPECIALIST = agent('00000000-0000-7000-8000-00000000a002', [TECH]);
const BILLER = agent('00000000-0000-7000-8000-00000000a006', [BILLING]);
const COLLEAGUE_ID = '00000000-0000-7000-8000-00000000a003';

const T0 = new Date('2026-03-02T10:00:00.000Z');
const at = (minutes: number): Date => new Date(T0.getTime() + minutes * 60_000);

describe('the level SLA clocks in the escalation use cases (ADR-0058 §6, ADR-0059)', () => {
  let clock: FakeClock;
  let escalations: InMemoryEscalationRepository;
  let terms: FakeLevelSlaTermsDirectory;
  let digests: FakeEscalationTicketDigests;
  let logger: FakeAppLogger;
  let scheduler: InMemoryScheduler;
  let deps: EscalationDeps;

  beforeEach(() => {
    clock = new FakeClock(T0);
    escalations = new InMemoryEscalationRepository();
    const tickets = new FakeEscalatedTickets();
    tickets.put({ id: TICKET, productId: PRODUCT, ownerTeamId: HELP_DESK, place: 'OPEN' });
    const teams = new FakeEscalationTeamDirectory();
    teams.put({ id: HELP_DESK, productId: PRODUCT, level: 1, memberIds: [] });
    teams.put({ id: TECH, productId: PRODUCT, level: 2, memberIds: [COLLEAGUE_ID] });
    teams.put({ id: BILLING, productId: PRODUCT, level: 2, memberIds: [] });
    teams.put({ id: DEV, productId: PRODUCT, level: 3, memberIds: [] });
    digests = new FakeEscalationTicketDigests();
    digests.put({ id: TICKET, number: 'IBU-7', subject: 'Cannot log in', excerpt: 'It fails', priority: 'URGENT' });
    terms = new FakeLevelSlaTermsDirectory();
    terms.configure(PRODUCT, levelSlaOn());
    logger = new FakeAppLogger();
    scheduler = new InMemoryScheduler(new FakeIdGenerator());
    deps = {
      escalations,
      queue: escalations,
      tickets,
      ticketDigests: digests,
      teams,
      policy: new EscalationPolicy(),
      unitOfWork: new InMemoryUnitOfWork(),
      contexts: new DefaultDomainContextFactory(clock, new FakeIdGenerator()),
      levelSla: new EscalationSlaKeeper({ terms, tickets: digests, logger, notices: new LevelSlaNotices(scheduler) }),
      slaViews: new LevelSlaViews({ terms, clock }),
      clock,
      names: new InMemoryEscalationNames(),
    };
  });

  const advance = (minutes: number): void => clock.advance({ minutes });
  const escalate = async (): Promise<string> => expectOk(await new EscalateTicket(deps, noRelatedLinks()).execute({ actor: HELPER, ticketId: TICKET, teamId: TECH, reason: 'Login fails', summary: 'Since Monday' })).escalationId;
  const legs = (id: string): Array<LegSlaSnapshot | null> => escalations.snapshots().find((s) => s.id === id)?.legs.map((leg) => leg.sla) ?? [];
  const current = (id: string): LegSlaSnapshot | null | undefined => legs(id).at(-1);

  it('starts both clocks of the first leg when the escalation is opened, with the targets of its level and its ticket priority', async () => {
    const id = await escalate();
    expect(current(id)).toMatchObject({ priority: 'URGENT', take: { state: 'RUNNING', targetMinutes: 30, dueAt: at(30) }, resolve: { state: 'RUNNING', targetMinutes: 240, dueAt: at(240) } });
  });

  it('gives no clock when the product SLA is off, or when the product is unknown', async () => {
    terms.configure(PRODUCT, levelSlaOn({ enabled: false, enabledAt: null }));
    expect(current(await escalate())).toBeNull();
    terms = new FakeLevelSlaTermsDirectory();
    deps = { ...deps, levelSla: new EscalationSlaKeeper({ terms, tickets: digests, logger, notices: new LevelSlaNotices(scheduler) }) };
    expect(current(await escalate())).toBeNull();
  });

  it('gives no clock to an escalation opened before the SLA was turned on, not even on a later redirect (ADR-0059 §1)', async () => {
    terms.configure(PRODUCT, levelSlaOn({ enabled: false, enabledAt: null }));
    const id = await escalate();
    advance(5);
    terms.configure(PRODUCT, levelSlaOn({ enabledAt: clock.now() }));
    expectOk(await new RedirectEscalation(deps).execute({ actor: SPECIALIST, escalationId: id, teamId: BILLING, reason: 'Billing' }));
    expect(legs(id)).toEqual([null, null]);
  });

  it('gives clocks to an escalation opened at the instant the SLA was turned on', async () => {
    terms.configure(PRODUCT, levelSlaOn({ enabledAt: clock.now() }));
    expect(current(await escalate())).not.toBeNull();
  });

  it('meets the time to take when a member takes it', async () => {
    const id = await escalate();
    advance(20);
    expectOk(await new TakeEscalation(deps).execute({ actor: SPECIALIST, escalationId: id }));
    expect(current(id)?.take).toMatchObject({ state: 'STOPPED', metAt: at(20), breachedAt: null });
  });

  // ADR-0130 §3: assigning never touches the clocks; only taking meets the time to take. Reassigning and releasing never restart it either.
  it('keeps the time to take running while it is assigned from PENDING or released, and meets it only when it is taken', async () => {
    const agents = new FakeEscalationAgentAccess();
    agents.grant(COLLEAGUE_ID, PRODUCT);
    const id = await escalate();
    advance(10);
    expectOk(await new AssignEscalation(deps, agents).execute({ actor: SPECIALIST, escalationId: id, agentId: COLLEAGUE_ID }));
    expect(current(id)).toMatchObject({ take: { state: 'RUNNING', metAt: null, dueAt: at(30) }, resolve: { state: 'RUNNING', dueAt: at(240) } });
    advance(10);
    expectOk(await new ReleaseEscalation(deps).execute({ actor: SPECIALIST, escalationId: id }));
    expect(current(id)?.take).toMatchObject({ state: 'RUNNING', metAt: null, dueAt: at(30) });
    advance(5);
    expectOk(await new TakeEscalation(deps).execute({ actor: agent(COLLEAGUE_ID, [TECH]), escalationId: id }));
    expect(current(id)?.take).toMatchObject({ state: 'STOPPED', metAt: at(25), breachedAt: null });
  });

  it('meets the time to take when an assigned PENDING escalation is taken, by the assignee or by another member', async () => {
    const agents = new FakeEscalationAgentAccess();
    agents.grant(COLLEAGUE_ID, PRODUCT);
    const id = await escalate();
    expectOk(await new AssignEscalation(deps, agents).execute({ actor: SPECIALIST, escalationId: id, agentId: COLLEAGUE_ID }));
    advance(12);
    expectOk(await new TakeEscalation(deps).execute({ actor: SPECIALIST, escalationId: id }));
    expect(current(id)?.take).toMatchObject({ state: 'STOPPED', metAt: at(12) });
  });

  it('pauses the time to resolve while it waits for information and resumes it when answered', async () => {
    const id = await escalate();
    expectOk(await new TakeEscalation(deps).execute({ actor: SPECIALIST, escalationId: id }));
    advance(30);
    expectOk(await new RequestEscalationInformation(deps).execute({ actor: SPECIALIST, escalationId: id, question: 'Which account?' }));
    expect(current(id)?.resolve).toMatchObject({ state: 'PAUSED', elapsedMinutes: 30 });
    advance(60);
    expectOk(await new ProvideEscalationInformation(deps).execute({ actor: HELPER, escalationId: id, answer: 'ACME' }));
    expect(current(id)?.resolve).toMatchObject({ state: 'RUNNING', elapsedMinutes: 30, dueAt: at(90 + 210) });
  });

  it('meets the time to resolve when resolved, and stops both clocks unmet when returned', async () => {
    const resolved = await escalate();
    expectOk(await new TakeEscalation(deps).execute({ actor: SPECIALIST, escalationId: resolved }));
    advance(100);
    expectOk(await new ResolveEscalation(deps).execute({ actor: SPECIALIST, escalationId: resolved, resolution: 'Fixed' }));
    expect(current(resolved)?.resolve).toMatchObject({ state: 'STOPPED', metAt: at(100) });

    const returned = await escalate();
    advance(10);
    expectOk(await new ReturnEscalation(deps).execute({ actor: SPECIALIST, escalationId: returned, reason: 'Not ours' }));
    expect(current(returned)).toMatchObject({ take: { state: 'STOPPED', metAt: null }, resolve: { state: 'STOPPED', metAt: null } });
  });

  it('restarts the clocks on a redirect to a team of the same level, with the targets in force at the redirect', async () => {
    const id = await escalate();
    advance(25);
    terms.configure(PRODUCT, levelSlaOn({ targets: { URGENT: { takeMinutes: 45, resolveMinutes: 300 }, HIGH: { takeMinutes: 1, resolveMinutes: 1 }, NORMAL: { takeMinutes: 1, resolveMinutes: 1 }, LOW: { takeMinutes: 1, resolveMinutes: 1 } } }));
    expectOk(await new RedirectEscalation(deps).execute({ actor: SPECIALIST, escalationId: id, teamId: BILLING, reason: 'Billing' }));
    const [left, now] = legs(id);
    expect(left).toMatchObject({ take: { state: 'STOPPED', targetMinutes: 30, elapsedMinutes: 25, metAt: null }, resolve: { state: 'STOPPED', targetMinutes: 240 } });
    expect(now).toMatchObject({ take: { state: 'RUNNING', targetMinutes: 45, elapsedMinutes: 0, dueAt: at(70) }, resolve: { targetMinutes: 300, dueAt: at(325) } });
  });

  it('applies the targets of the new level on a redirect to a team of another level', async () => {
    terms.configure(PRODUCT, levelSlaOn({ byLevel: { 3: { URGENT: { takeMinutes: 120, resolveMinutes: 960 }, HIGH: { takeMinutes: 1, resolveMinutes: 1 }, NORMAL: { takeMinutes: 1, resolveMinutes: 1 }, LOW: { takeMinutes: 1, resolveMinutes: 1 } } } }));
    const id = await escalate();
    expectOk(await new TakeEscalation(deps).execute({ actor: SPECIALIST, escalationId: id }));
    advance(10);
    expectOk(await new RedirectEscalation(deps).execute({ actor: SPECIALIST, escalationId: id, teamId: DEV, reason: 'Needs a fix' }));
    expect(current(id)).toMatchObject({ take: { targetMinutes: 120, dueAt: at(130) }, resolve: { targetMinutes: 960, dueAt: at(970) } });
    expect(legs(id)[0]?.take?.metAt).toEqual(at(0));
  });

  it('keeps the escalation going when the product SLA cannot be read: its clocks stay as they are', async () => {
    const id = await escalate();
    terms = new FakeLevelSlaTermsDirectory();
    deps = { ...deps, levelSla: new EscalationSlaKeeper({ terms, tickets: digests, logger, notices: new LevelSlaNotices(scheduler) }) };
    advance(5);
    expectOk(await new TakeEscalation(deps).execute({ actor: SPECIALIST, escalationId: id }));
    expect(current(id)?.take?.state).toBe('RUNNING');
    expect(logger.warnings.map((line) => line.event)).toContain('escalation_sla_terms_missing');
  });

  describe('a failing SLA read never blocks an escalation command (R3 review)', () => {
    const throwing = (): FakeLevelSlaTermsDirectory => {
      const broken = new FakeLevelSlaTermsDirectory();
      broken.termsOf = () => Promise.reject(new SlaReadUnavailableError({ cause: new Error('products store unavailable') }));
      return broken;
    };

    it('goes on when the product SLA cannot be read, keeps the clocks as they are, and logs ids only; the next change catches up', async () => {
      const id = await escalate();
      expectOk(await new TakeEscalation(deps).execute({ actor: SPECIALIST, escalationId: id }));
      const working = deps.levelSla;
      deps = { ...deps, levelSla: new EscalationSlaKeeper({ terms: throwing(), tickets: digests, logger, notices: new LevelSlaNotices(scheduler) }) };
      advance(30);
      expectOk(await new RequestEscalationInformation(deps).execute({ actor: SPECIALIST, escalationId: id, question: 'Which account?' }));
      advance(100);
      expectOk(await new ProvideEscalationInformation(deps).execute({ actor: HELPER, escalationId: id, answer: 'ACME' }));
      expect(current(id)?.resolve).toMatchObject({ state: 'RUNNING', elapsedMinutes: 0, since: at(0) }); // as they were
      const warning = logger.warnings.find((line) => line.event === 'escalation_sla_unavailable');
      expect(warning?.fields).toEqual({ escalationId: id, productId: PRODUCT });
      expect(JSON.stringify(logger.warnings)).not.toMatch(/ACME|Which account/);
      deps = { ...deps, levelSla: working };
      advance(10);
      expectOk(await new AddEscalationNote(deps).execute({ actor: SPECIALIST, escalationId: id, body: 'Looking' }));
      expect(current(id)?.resolve).toMatchObject({ state: 'RUNNING', elapsedMinutes: 30, since: at(130) }); // the wait left out
    });

    it('opens the escalation without clocks when the ticket priority read throws, and logs ids only', async () => {
      const broken = new FakeEscalationTicketDigests();
      broken.slaFactsOf = () => Promise.reject(new SlaReadUnavailableError({ cause: new Error('tickets store unavailable') }));
      deps = { ...deps, levelSla: new EscalationSlaKeeper({ terms, tickets: broken, logger, notices: new LevelSlaNotices(scheduler) }) };
      const id = await escalate();
      expect(current(id)).toBeNull();
      expect(logger.warnings.find((line) => line.event === 'escalation_sla_unavailable')?.fields).toEqual({ escalationId: id, productId: PRODUCT });
    });

    it.each([
      ['TypeError', new TypeError('Cannot read properties of undefined')],
      ['ReferenceError', new ReferenceError('targets is not defined')],
      ['RangeError', new RangeError('Invalid time value')],
      ['an Error the adapters did not translate', new Error('Unexpected state')],
      ['a TypeError like a failed fetch, but not translated by an adapter', new TypeError('fetch failed')],
    ])('lets any failure of a read other than an unavailable store surface (%s): only the typed failure of an adapter degrades', async (_, bug) => {
      const broken = new FakeEscalationTicketDigests();
      broken.slaFactsOf = () => Promise.reject(bug);
      deps = { ...deps, levelSla: new EscalationSlaKeeper({ terms, tickets: broken, logger, notices: new LevelSlaNotices(scheduler) }) };
      await expect(escalate()).rejects.toBe(bug);
      expect(logger.warnings.filter((line) => line.event === 'escalation_sla_unavailable')).toEqual([]);
    });
  });

  it('gives no clock when the ticket priority cannot be read', async () => {
    digests = new FakeEscalationTicketDigests();
    deps = { ...deps, levelSla: new EscalationSlaKeeper({ terms, tickets: digests, logger, notices: new LevelSlaNotices(scheduler) }) };
    expect(current(await escalate())).toBeNull();
  });

  describe('the at-risk and breach notices (ADR-0058 §5, §6)', () => {
    const pending = () => scheduler.pending().map((task) => [task.payload['clock'], task.payload['kind'], task.payload['leg'], task.runAt]);

    it('schedules an at-risk and a breach notice for each running clock, ids only, one task per escalation, leg, clock and kind', async () => {
      const id = await escalate();
      // URGENT: 30 min to take (at risk with less than 25 % left: from 22.5, rounded up to 23), 240 to resolve (at risk from 180).
      expect(pending()).toEqual([
        ['TAKE', 'AT_RISK', 0, at(23)],
        ['TAKE', 'BREACHED', 0, at(30)],
        ['RESOLVE', 'AT_RISK', 0, at(180)],
        ['RESOLVE', 'BREACHED', 0, at(240)],
      ]);
      const [task] = scheduler.pending();
      expect(task).toMatchObject({ type: LEVEL_SLA_NOTICE_TASK, payload: { escalationId: id, leg: 0, clock: 'TAKE', kind: 'AT_RISK' }, dedupeKey: `${LEVEL_SLA_NOTICE_TASK}:${id}:0:TAKE:AT_RISK` });
      expect(Object.keys(task?.payload ?? {}).sort()).toEqual(['clock', 'escalationId', 'kind', 'leg']);
    });

    it('cancels the notices of a met clock, and moves those of a paused and resumed one', async () => {
      const id = await escalate();
      advance(10);
      expectOk(await new TakeEscalation(deps).execute({ actor: SPECIALIST, escalationId: id }));
      expect(pending()).toEqual([
        ['RESOLVE', 'AT_RISK', 0, at(180)],
        ['RESOLVE', 'BREACHED', 0, at(240)],
      ]);
      advance(20);
      expectOk(await new RequestEscalationInformation(deps).execute({ actor: SPECIALIST, escalationId: id, question: 'Which account?' }));
      expect(pending()).toEqual([]);
      advance(60);
      expectOk(await new ProvideEscalationInformation(deps).execute({ actor: HELPER, escalationId: id, answer: 'ACME' }));
      expect(pending()).toEqual([
        ['RESOLVE', 'AT_RISK', 0, at(240)],
        ['RESOLVE', 'BREACHED', 0, at(300)],
      ]);
      expectOk(await new ResolveEscalation(deps).execute({ actor: SPECIALIST, escalationId: id, resolution: 'Fixed' }));
      expect(pending()).toEqual([]);
    });

    it('cancels the notices of the leg a redirect ends, and schedules those of the new leg', async () => {
      const id = await escalate();
      advance(5);
      expectOk(await new RedirectEscalation(deps).execute({ actor: SPECIALIST, escalationId: id, teamId: BILLING, reason: 'Billing' }));
      expect(pending()).toEqual([
        ['TAKE', 'AT_RISK', 1, at(28)],
        ['TAKE', 'BREACHED', 1, at(35)],
        ['RESOLVE', 'AT_RISK', 1, at(185)],
        ['RESOLVE', 'BREACHED', 1, at(245)],
      ]);
    });

    it('cancels every notice when the escalation is returned', async () => {
      const id = await escalate();
      expectOk(await new ReturnEscalation(deps).execute({ actor: SPECIALIST, escalationId: id, reason: 'Not ours' }));
      expect(pending()).toEqual([]);
    });

    it('schedules no at-risk notice for a clock already breached, and the breach notice at once', async () => {
      const id = await escalate();
      advance(250); // past both targets
      expectOk(await new TakeEscalation(deps).execute({ actor: SPECIALIST, escalationId: id }));
      expectOk(await new RequestEscalationInformation(deps).execute({ actor: SPECIALIST, escalationId: id, question: 'Which account?' }));
      advance(300);
      expectOk(await new ProvideEscalationInformation(deps).execute({ actor: HELPER, escalationId: id, answer: 'ACME' }));
      expect(pending()).toEqual([['RESOLVE', 'BREACHED', 0, at(240)]]);
    });

    it('writes nothing to the scheduler when a change leaves the clocks as they were', async () => {
      const id = await escalate();
      const before = scheduler.tasks.length;
      expectOk(await new AddEscalationNote(deps).execute({ actor: SPECIALIST, escalationId: id, body: 'Looking' }));
      expect(scheduler.tasks.length).toBe(before);
    });

    it('schedules nothing for an escalation without clocks', async () => {
      terms.configure(PRODUCT, levelSlaOn({ enabled: false, enabledAt: null }));
      await escalate();
      expect(scheduler.tasks).toEqual([]);
    });
  });

  // ADR-0136 §4: a take clock that is missing or suspended is shown, notified and queued by nowhere; the time to resolve always is.
  describe('a leg without a live take clock (ADR-0136)', () => {
    const pending = () => scheduler.pending().map((task) => [task.payload['clock'], task.payload['kind']]);
    const calendar = async () => clockCalendarOf((await terms.termsOf(PRODUCT, null)).unwrap());
    const ctx = () => deps.contexts.create({ actor: SPECIALIST });
    const dueKeyOf = (id: string): Date | undefined => escalations.snapshots().flatMap((snapshot) => (snapshot.id === id ? [levelSlaDueKeyOf(snapshot)] : []))[0];
    /** Suspends or resumes the take of the current leg of a stored escalation, the way the keeper will: change, keep, notices, save. */
    const followTake = async (id: string, measured: boolean): Promise<void> => {
      const escalation = (await escalations.findById(id)).unwrap();
      const before = markOf(escalation);
      expect(escalation.followTakeSwitch(measured)).toBe(true);
      escalation.keepLevelSla(await calendar(), ctx());
      await new LevelSlaNotices(scheduler).follow(escalation, before, await calendar());
      expectOk(await escalations.save(escalation));
    };

    it('schedules no take notice when the leg has no take clock, and the notices of the time to resolve as ever', async () => {
      const escalation = expectOk(Escalation.open({ productId: PRODUCT, ownerTeamId: HELP_DESK, ticketId: TICKET, windowKey: null, target: { id: TECH, productId: PRODUCT, level: 2 }, reason: 'Login fails', summary: 'Since Monday' }, ctx()));
      escalation.startLevelSla({ policyId: null, priority: 'URGENT', targets: { takeMinutes: 30, resolveMinutes: 240 }, calendar: await calendar(), measureTake: false }, ctx());
      await new LevelSlaNotices(scheduler).follow(escalation, [null], await calendar());
      expect(pending()).toEqual([
        ['RESOLVE', 'AT_RISK'],
        ['RESOLVE', 'BREACHED'],
      ]);
    });

    it('cancels the take notices already scheduled when the take is suspended, and schedules them again, with the elapsed time, when it is resumed', async () => {
      const id = await escalate();
      expect(pending()).toHaveLength(4);
      advance(10);
      await followTake(id, false);
      expect(pending()).toEqual([
        ['RESOLVE', 'AT_RISK'],
        ['RESOLVE', 'BREACHED'],
      ]);
      advance(5);
      await followTake(id, true);
      expect(scheduler.pending().map((task) => [task.payload['clock'], task.payload['kind'], task.runAt])).toEqual([
        ['TAKE', 'AT_RISK', at(23)],
        ['TAKE', 'BREACHED', at(30)],
        ['RESOLVE', 'AT_RISK', at(180)],
        ['RESOLVE', 'BREACHED', at(240)],
      ]);
    });

    it('shows the time to resolve alone, with `take: null`, in the view and in every list, and never a breach of a suspended take', async () => {
      const id = await escalate();
      await followTake(id, false);
      advance(45); // past the 30 minutes of the take: it would be breached if it were shown
      const view = expectOk(await new GetEscalation(deps).execute({ actor: SPECIALIST, escalationId: id }));
      expect(view.sla).toMatchObject({ take: null, resolve: { state: 'RUNNING', standing: 'ON_TIME' } });
      const queue = expectOk(await new ListTeamEscalations(deps).execute({ actor: SPECIALIST, teamId: TECH }));
      expect(queue.items.map((row) => row.sla?.take)).toEqual([null]);
      const ofTicket = expectOk(await new ListTicketEscalations(deps).execute({ actor: HELPER, ticketId: TICKET }));
      expect(ofTicket.map((row) => [row.sla?.take, row.sla?.resolve.standing])).toEqual([[null, 'ON_TIME']]);
    });

    it('orders the queue by the due of the time to resolve while the take is suspended, and by the take again once it is resumed', async () => {
      const id = await escalate();
      await followTake(id, false);
      expect(dueKeyOf(id)).toEqual(at(240));
      await followTake(id, true);
      expect(dueKeyOf(id)).toEqual(at(30));
    });
  });

  describe('a team that does not measure the time to take (ADR-0136 §2, §3)', () => {
    const takePending = () => scheduler.pending().filter((task) => task.payload['clock'] === 'TAKE').length;
    // Two ways to touch a pending escalation that leave its take clock to the keeper: assigning it and releasing it.
    const agents = new FakeEscalationAgentAccess();
    agents.grant(COLLEAGUE_ID, PRODUCT);
    const touch = async (id: string): Promise<void> => {
      expectOk(await new AssignEscalation(deps, agents).execute({ actor: SPECIALIST, escalationId: id, agentId: COLLEAGUE_ID }));
    };
    const touchAgain = async (id: string): Promise<void> => {
      expectOk(await new ReleaseEscalation(deps).execute({ actor: SPECIALIST, escalationId: id }));
    };
    const offFor = (...teamIds: string[]): void => terms.configure(PRODUCT, levelSlaOn({ unmeasuredTakeTeamIds: teamIds }));

    it('starts a leg at an off team with the time to resolve alone, when the escalation is opened, and schedules no take notice', async () => {
      offFor(TECH);
      const id = await escalate();
      expect(current(id)).toMatchObject({ take: null, takeSuspended: false, resolve: { state: 'RUNNING', targetMinutes: 240 } });
      expect(takePending()).toBe(0);
      expect(scheduler.pending()).toHaveLength(2);
    });

    it('starts a leg at a team that measures it with both clocks, as ever, while another team is off', async () => {
      offFor(BILLING);
      expect(current(await escalate())).toMatchObject({ take: { state: 'RUNNING', targetMinutes: 30 }, takeSuspended: false, resolve: { state: 'RUNNING' } });
    });

    it('reads the switch of the team the leg starts at on a redirect, in both directions', async () => {
      offFor(BILLING);
      const id = await escalate();
      expectOk(await new RedirectEscalation(deps).execute({ actor: SPECIALIST, escalationId: id, teamId: BILLING, reason: 'Billing' }));
      expect(legs(id)[0]).toMatchObject({ take: { state: 'STOPPED' } });
      expect(current(id)).toMatchObject({ take: null, resolve: { state: 'RUNNING' } });
      expectOk(await new RedirectEscalation(deps).execute({ actor: BILLER, escalationId: id, teamId: TECH, reason: 'Back' }));
      expect(current(id)).toMatchObject({ take: { state: 'RUNNING' }, takeSuspended: false });
    });

    it('never gives a take clock later to a leg that started without it, when the team measures it again', async () => {
      offFor(TECH);
      const id = await escalate();
      offFor();
      await touch(id);
      expect(current(id)?.take).toBeNull();
      expect(takePending()).toBe(0);
    });

    it('suspends the take of a pending leg on a touch when its team is off now, and resumes it with the elapsed time when it is on again', async () => {
      const id = await escalate();
      expect(takePending()).toBe(2);
      advance(10);
      offFor(TECH);
      await touch(id);
      expect(current(id)).toMatchObject({ takeSuspended: true, take: { state: 'RUNNING' } });
      expect(takePending()).toBe(0);
      advance(5);
      offFor();
      await touchAgain(id);
      expect(current(id)).toMatchObject({ takeSuspended: false, take: { state: 'RUNNING' } });
      expect(scheduler.pending().filter((task) => task.payload['clock'] === 'TAKE').map((task) => [task.payload['kind'], task.runAt])).toEqual([
        ['AT_RISK', at(23)],
        ['BREACHED', at(30)],
      ]);
    });

    it('leaves a taken leg alone whatever the switch says', async () => {
      const id = await escalate();
      expectOk(await new TakeEscalation(deps).execute({ actor: SPECIALIST, escalationId: id }));
      offFor(TECH);
      await touchAgain(id);
      expect(current(id)).toMatchObject({ takeSuspended: false, take: { state: 'STOPPED', metAt: at(0) } });
    });

    it('does not let the team switch interfere with the whole-SLA switch', async () => {
      const id = await escalate();
      terms.configure(PRODUCT, levelSlaOn({ enabled: false, enabledAt: null, unmeasuredTakeTeamIds: [TECH] }));
      await touch(id);
      expect(escalations.snapshots().find((snapshot) => snapshot.id === id)?.levelSlaSuspended).toBe(true);
    });

    it('shows no take in the view while the live switch of the team is off, before any walk or touch has suspended it', async () => {
      const id = await escalate();
      advance(45); // past the take's target: it would read as breached
      offFor(TECH);
      const view = expectOk(await new GetEscalation(deps).execute({ actor: SPECIALIST, escalationId: id }));
      expect(view.sla).toMatchObject({ take: null, resolve: { state: 'RUNNING' } });
      const queue = expectOk(await new ListTeamEscalations(deps).execute({ actor: SPECIALIST, teamId: TECH }));
      expect(queue.items.map((row) => row.sla?.take)).toEqual([null]);
      offFor();
      expect(expectOk(await new GetEscalation(deps).execute({ actor: SPECIALIST, escalationId: id })).sla?.take).toMatchObject({ standing: 'BREACHED' });
    });
  });

  // Product decision of 2026-10-16: both queues keep their grouping and, within it, put the nearest due instant of a running clock of the current leg first.
  describe('the queues ordered by SLA urgency', () => {
    /** URGENT, every minute counts: 30 minutes to take, 240 to resolve. */
    const seed = async () => {
      const early = await escalate(); // due to be taken at 30
      advance(10);
      const taken = await escalate(); // taken at 15: due to be resolved at 250
      advance(5);
      expectOk(await new TakeEscalation(deps).execute({ actor: SPECIALIST, escalationId: taken }));
      const late = await escalate(); // due to be taken at 45
      const waiting = await escalate(); // taken and waiting for information: no clock runs
      expectOk(await new TakeEscalation(deps).execute({ actor: SPECIALIST, escalationId: waiting }));
      expectOk(await new RequestEscalationInformation(deps).execute({ actor: SPECIALIST, escalationId: waiting, question: 'Which account?' }));
      return { early, taken, late, waiting };
    };
    const teamQueue = (query: { limit?: number; cursor?: string } = {}) => new ListTeamEscalations(deps).execute({ actor: SPECIALIST, teamId: TECH, ...query });
    const mine = (query: { limit?: number; cursor?: string } = {}) => new ListMyHelpDeskEscalations(deps, { openAssignedTo: () => Promise.resolve([]) }).execute({ actor: HELPER, scope: 'all', ...query });
    const everyPage = async (list: (query: { limit?: number; cursor?: string }) => ReturnType<typeof teamQueue>): Promise<string[]> => {
      const ids: string[] = [];
      let cursor: string | undefined;
      for (let pages = 0; pages < 10; pages += 1) {
        const page = expectOk(await list({ limit: 1, ...(cursor === undefined ? {} : { cursor }) }));
        ids.push(...page.items.map((row) => row.id));
        if (page.nextCursor === null) return ids;
        cursor = page.nextCursor;
      }
      throw new Error('the pages never ended');
    };

    it('lists the queue of a team by the nearest running due of the current leg, those without a running clock last, a page at a time', async () => {
      const { early, taken, late, waiting } = await seed();
      expect(expectOk(await teamQueue()).items.map((row) => row.id)).toEqual([early, late, taken, waiting]);
      expect(await everyPage(teamQueue)).toEqual([early, late, taken, waiting]);
      const first = expectOk(await teamQueue({ limit: 1 }));
      expect(decodeTeamQueueCursor(first.nextCursor ?? '').unwrap()).toEqual({ dueKey: at(30), id: early });
    });

    it('lists «Mis derivaciones» with those waiting for information first and, in each group, the nearest running due first', async () => {
      const { early, taken, late, waiting } = await seed();
      expect(expectOk(await mine()).items.map((row) => row.id)).toEqual([waiting, early, late, taken]);
      expect(await everyPage(mine)).toEqual([waiting, early, late, taken]);
    });

    it('puts the escalations of a product whose SLA is off with those without a running clock, from their next change, and back when it is on', async () => {
      const { early, taken, late, waiting } = await seed();
      terms.configure(PRODUCT, levelSlaOn({ enabled: false, enabledAt: null }));
      expectOk(await new AddEscalationNote(deps).execute({ actor: SPECIALIST, escalationId: early, body: 'Looking' })); // a change follows the switch
      expect(escalations.snapshots().find((s) => s.id === early)?.levelSlaSuspended).toBe(true);
      expect(expectOk(await teamQueue()).items.map((row) => row.id)).toEqual([late, taken, waiting, early]); // without a running clock: newest first
      terms.configure(PRODUCT, levelSlaOn());
      expectOk(await new AddEscalationNote(deps).execute({ actor: SPECIALIST, escalationId: early, body: 'Still looking' }));
      expect(expectOk(await teamQueue()).items.map((row) => row.id)).toEqual([early, late, taken, waiting]);
    });

    it('refuses a cursor of either queue made before the due key, and one of the other queue', async () => {
      const { early } = await seed();
      const old = Buffer.from(JSON.stringify([early])).toString('base64url');
      expect(expectErr(await teamQueue({ cursor: old }), InvalidListQueryError).field).toBe('cursor');
      expect(expectErr(await mine({ cursor: `o${old}` }), InvalidListQueryError).field).toBe('cursor');
      const ofTheOther = expectOk(await mine({ limit: 1 })).nextCursor ?? '';
      expect(expectErr(await teamQueue({ cursor: ofTheOther }), InvalidListQueryError).field).toBe('cursor');
      expect(NO_LEVEL_SLA_DUE.getTime()).toBe(8.64e15);
    });
  });

  describe('the read side: the level SLA of the current leg, as it stands when read', () => {
    it('shows each clock with its standing in the view and in every list', async () => {
      const id = await escalate();
      advance(25); // 5 minutes left of 30 to take: at risk
      const view = expectOk(await new GetEscalation(deps).execute({ actor: SPECIALIST, escalationId: id }));
      expect(view.sla).toMatchObject({
        take: { state: 'RUNNING', standing: 'AT_RISK', dueAt: at(30), breachedAt: null, metAt: null },
        resolve: { state: 'RUNNING', standing: 'ON_TIME', dueAt: at(240), breachedAt: null, metAt: null },
      });
      const queue = expectOk(await new ListTeamEscalations(deps).execute({ actor: SPECIALIST, teamId: TECH }));
      expect(queue.items.map((row) => row.sla?.take?.standing)).toEqual(['AT_RISK']);
      const ofTicket = expectOk(await new ListTicketEscalations(deps).execute({ actor: HELPER, ticketId: TICKET }));
      expect(ofTicket.map((row) => row.sla?.resolve.standing)).toEqual(['ON_TIME']);
    });

    it('shows a breach that the stored clock has not recorded yet at its due instant, a met clock and a paused one', async () => {
      const id = await escalate();
      advance(40);
      expect(expectOk(await new GetEscalation(deps).execute({ actor: SPECIALIST, escalationId: id })).sla?.take).toEqual({ state: 'RUNNING', standing: 'BREACHED', dueAt: at(30), breachedAt: at(30), metAt: null });
      expectOk(await new TakeEscalation(deps).execute({ actor: SPECIALIST, escalationId: id }));
      expectOk(await new RequestEscalationInformation(deps).execute({ actor: SPECIALIST, escalationId: id, question: 'Which account?' }));
      const sla = expectOk(await new GetEscalation(deps).execute({ actor: SPECIALIST, escalationId: id })).sla;
      expect(sla?.take).toEqual({ state: 'STOPPED', standing: 'MET', dueAt: null, breachedAt: at(30), metAt: at(40) });
      expect(sla?.resolve).toEqual({ state: 'PAUSED', standing: 'PAUSED', dueAt: null, breachedAt: null, metAt: null });
    });

    it('names the SLA policy of the leg in the view and in every list, and marks it deleted once the product deleted it (ADR-0060 §8.6, §8.8)', async () => {
      terms.namePolicies(PRODUCT, { [DEFAULT_LEVEL_SLA_POLICY]: 'Estándar' });
      const id = await escalate();
      const view = expectOk(await new GetEscalation(deps).execute({ actor: SPECIALIST, escalationId: id }));
      expect(view.sla).toMatchObject({ policyId: DEFAULT_LEVEL_SLA_POLICY, policyName: 'Estándar', policyDeleted: false });
      const queue = expectOk(await new ListTeamEscalations(deps).execute({ actor: SPECIALIST, teamId: TECH }));
      expect(queue.items.map((row) => row.sla?.policyName)).toEqual(['Estándar']);
      terms.namePolicies(PRODUCT, {}); // deleted since: the leg keeps its id and its targets
      const ofTicket = expectOk(await new ListTicketEscalations(deps).execute({ actor: HELPER, ticketId: TICKET }));
      expect(ofTicket.map((row) => row.sla && [row.sla.policyId, row.sla.policyName, row.sla.policyDeleted])).toEqual([[DEFAULT_LEVEL_SLA_POLICY, null, true]]);
    });

    it('shows none for an escalation without clocks, or once the product SLA is turned off', async () => {
      terms.configure(PRODUCT, levelSlaOn({ enabled: false, enabledAt: null }));
      const without = await escalate();
      expect(expectOk(await new GetEscalation(deps).execute({ actor: SPECIALIST, escalationId: without })).sla).toBeNull();
      terms.configure(PRODUCT, levelSlaOn());
      const id = await escalate();
      terms.configure(PRODUCT, levelSlaOn({ enabled: false, enabledAt: null }));
      expect(expectOk(await new GetEscalation(deps).execute({ actor: SPECIALIST, escalationId: id })).sla).toBeNull();
    });
  });

  it('starts the clocks of a redirect by a member of the other team too (any command of the current leg keeps them)', async () => {
    const id = await escalate();
    expectOk(await new RedirectEscalation(deps).execute({ actor: SPECIALIST, escalationId: id, teamId: BILLING, reason: 'Billing' }));
    advance(15);
    expectOk(await new TakeEscalation(deps).execute({ actor: BILLER, escalationId: id }));
    expect(current(id)?.take).toMatchObject({ metAt: at(15) });
  });
});
