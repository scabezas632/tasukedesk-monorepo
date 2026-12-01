import { beforeEach, describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeEscalationTicketDigests, FakeLevelSlaTermsDirectory, levelSlaOn } from '../../../../test/fakes/fake-escalation-ports.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { FakeProductAgentDirectory } from '../../../../test/fakes/fake-ticketing-ports.js';
import { InMemoryEscalationRepository } from '../../../../test/in-memory/in-memory-escalation.repository.js';
import { InMemoryScheduler } from '../../../../test/in-memory/in-memory-scheduler.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import type { DomainContext } from '../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { Err } from '../../../shared/kernel/result.js';
import { SlaClockState } from '../../../shared/kernel/sla-clock.js';
import { Escalation, EscalationState } from '../../domain/escalation.js';
import { EscalationSlaKeeper } from '../escalation-sla-keeper.js';
import { LevelSlaNotices } from '../level-sla-notices.js';
import { ReleaseDeactivatedAgentEscalations } from '../release-deactivated-agent-escalations.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000ab';
const OTHER_TECH = { id: '00000000-0000-7000-8000-0000000000c5', productId: OTHER_PRODUCT, level: 2 };
const TICKET = '00000000-0000-7000-8000-0000000000b1';
const HELP_DESK = '00000000-0000-7000-8000-0000000000c1';
const TECH = { id: '00000000-0000-7000-8000-0000000000c2', productId: PRODUCT, level: 2 };
const DEV = { id: '00000000-0000-7000-8000-0000000000c4', productId: PRODUCT, level: 3 };
const HELPER = '00000000-0000-7000-8000-00000000a001';
const AGENT = '00000000-0000-7000-8000-00000000a002';
const OTHER = '00000000-0000-7000-8000-00000000a003';
const EVENT = '00000000-0000-7000-8000-0000000000f1';

/**
 * ADR-0065 §2, §3: once an agent is deactivated, the system releases every escalation whose current leg they took and that is still being worked, each in its
 * own unit of work with its own event, deciding from the current state (an agent holding a role in the product again keeps it).
 */
describe('ReleaseDeactivatedAgentEscalations (ADR-0065)', () => {
  let clock: FakeClock;
  let contexts: DefaultDomainContextFactory;
  let escalations: InMemoryEscalationRepository;
  let agents: FakeProductAgentDirectory;
  let keeper: EscalationSlaKeeper;
  let logger: FakeAppLogger;
  let scheduler: InMemoryScheduler;

  const agentCtx = (agentId: string): DomainContext =>
    contexts.create({ actor: { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId, tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'AGENT' }], teamIds: [] } });
  const make = (options: { pageSize?: number; maxPages?: number } = {}) =>
    new ReleaseDeactivatedAgentEscalations({ escalations, agents, keeper, unitOfWork: new InMemoryUnitOfWork(), contexts, logger, ...options });
  const command = { tenantId: TEST_TENANT_ID, agentId: AGENT, causationId: EVENT, correlationId: 'corr-1' };

  beforeEach(() => {
    clock = new FakeClock(new Date('2026-10-15T09:00:00Z'));
    contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
    escalations = new InMemoryEscalationRepository();
    agents = new FakeProductAgentDirectory();
    const terms = new FakeLevelSlaTermsDirectory();
    terms.configure(PRODUCT, levelSlaOn());
    terms.configure(OTHER_PRODUCT, levelSlaOn());
    const digests = new FakeEscalationTicketDigests();
    digests.put({ id: TICKET, number: 'IBU-7', subject: null, excerpt: 'x', priority: 'NORMAL' });
    logger = new FakeAppLogger();
    scheduler = new InMemoryScheduler(new FakeIdGenerator());
    keeper = new EscalationSlaKeeper({ terms, tickets: digests, logger, notices: new LevelSlaNotices(scheduler) });
  });

  /** An escalation with its level clocks, after `act`, kept as a use case keeps it. */
  const anEscalation = async (act: (escalation: Escalation) => void = () => undefined, target = TECH): Promise<string> => {
    const escalation = expectOk(Escalation.open({ productId: target.productId, ownerTeamId: HELP_DESK, ticketId: TICKET, windowKey: null, target, reason: 'Login fails', summary: 'Since Monday' }, agentCtx(HELPER)));
    await keeper.follow(escalation, agentCtx(HELPER));
    act(escalation);
    await keeper.follow(escalation, agentCtx(HELPER));
    expectOk(await escalations.save(escalation));
    return escalation.id;
  };
  const takenBy = (agentId: string) => (escalation: Escalation) => expectOk(escalation.take(agentCtx(agentId)));
  const stored = async (id: string) => (await escalations.findById(id)).unwrap();
  const released = () => escalations.outbox.filter((event) => event.type === 'escalations.escalation-released');

  // ADR-0130 §4, ADR-0065 §2: what was only assigned to the agent (PENDING, never taken) is let go too.
  it('releases a PENDING escalation assigned to the agent, which stays PENDING without a holder, and leaves one assigned to someone else', async () => {
    const assigned = await anEscalation((escalation) => expectOk(escalation.assign(AGENT, agentCtx(HELPER))));
    const assignedElsewhere = await anEscalation((escalation) => expectOk(escalation.assign(OTHER, agentCtx(HELPER))));
    escalations.outbox.length = 0;

    expect(await make().execute(command)).toEqual({ released: 1, complete: true });

    expect(await stored(assigned)).toMatchObject({ state: EscalationState.PENDING, holderId: null });
    expect((await stored(assigned)).toSnapshot().legs[0]).toMatchObject({ takenBy: null, takenAt: null });
    expect((await stored(assignedElsewhere)).holderId).toBe(OTHER);
    expect(released().map((event) => [event.aggregateId, event.payload])).toEqual([[assigned, expect.objectContaining({ agentId: AGENT, releasedBy: null })]]);
  });

  it('releases what the agent holds, page after page: IN_PROGRESS back to PENDING, AWAITING_INFORMATION waiting without a taker; as the system, caused by the deactivation', async () => {
    const working = await anEscalation(takenBy(AGENT));
    const waiting = await anEscalation((escalation) => {
      takenBy(AGENT)(escalation);
      expectOk(escalation.requestInformation('Which account?', agentCtx(AGENT)));
    });
    const another = await anEscalation(takenBy(AGENT));
    const someoneElses = await anEscalation(takenBy(OTHER));
    escalations.outbox.length = 0;

    expect(await make({ pageSize: 2 }).execute(command)).toEqual({ released: 3, complete: true });

    expect((await stored(working)).state).toBe(EscalationState.PENDING);
    expect((await stored(another)).state).toBe(EscalationState.PENDING);
    expect((await stored(waiting)).state).toBe(EscalationState.AWAITING_INFORMATION);
    for (const id of [working, waiting, another]) expect((await stored(id)).holderId).toBeNull();
    expect((await stored(someoneElses)).holderId).toBe(OTHER);
    expect(released().map((event) => event.aggregateId).sort()).toEqual([working, waiting, another].sort());
    for (const event of released()) {
      expect(event.payload).toMatchObject({ agentId: AGENT, teamId: TECH.id, level: 2 });
      expect(event.actor).toEqual({ type: 'SYSTEM', id: 'agent-deactivated' });
      expect(event.causationId).toBe(EVENT);
      expect(event.correlationId).toBe('corr-1');
    }
  });

  it('keeps the time to take met, and the time to resolve running, of a released escalation', async () => {
    const id = await anEscalation((escalation) => {
      clock.advance({ minutes: 20 });
      takenBy(AGENT)(escalation);
    });
    clock.advance({ minutes: 60 });
    await make().execute(command);
    const sla = (await stored(id)).levelSla;
    expect(sla?.take).toMatchObject({ state: SlaClockState.STOPPED, metAt: new Date('2026-10-15T09:20:00Z') });
    expect(sla?.resolve.state).toBe(SlaClockState.RUNNING);
  });

  it('releases the current leg only: an escalation the agent took before a redirect and someone else holds now is left alone', async () => {
    const id = await anEscalation((escalation) => {
      takenBy(AGENT)(escalation);
      expectOk(escalation.redirect(DEV, 'Needs code', agentCtx(AGENT)));
      takenBy(OTHER)(escalation);
    });
    expect(await make().execute(command)).toEqual({ released: 0, complete: true });
    expect((await stored(id)).holderId).toBe(OTHER);
  });

  it('leaves what the agent holds in a product where they hold a role again (reactivated before the work ran)', async () => {
    const id = await anEscalation(takenBy(AGENT));
    agents.add(PRODUCT, AGENT, 'AGENT');
    expect(await make().execute(command)).toEqual({ released: 0, complete: true });
    expect((await stored(id)).holderId).toBe(AGENT);
  });

  // ADR-0121 §4: a VIEWER never works escalations, so a role below AGENT is no entitlement to keep one.
  it('releases what the agent holds in a product where they hold only VIEWER now', async () => {
    const id = await anEscalation(takenBy(AGENT));
    agents.add(PRODUCT, AGENT, 'VIEWER');
    expect(await make().execute(command)).toEqual({ released: 1, complete: true });
    expect((await stored(id)).holderId).toBeNull();
  });

  describe('scoped to one product (ADR-0121 §4: the agent was downgraded to VIEWER there)', () => {
    const scoped = { ...command, productId: PRODUCT };

    it('releases only what the agent holds in that product, as the system with the reason of the downgrade', async () => {
      const here = await anEscalation(takenBy(AGENT));
      const elsewhere = await anEscalation(takenBy(AGENT), OTHER_TECH); // no role there either: another event's work, not this one's
      agents.add(PRODUCT, AGENT, 'VIEWER');
      escalations.outbox.length = 0;
      expect(await make({ pageSize: 1 }).execute(scoped)).toEqual({ released: 1, complete: true });
      expect((await stored(here)).holderId).toBeNull();
      expect((await stored(elsewhere)).holderId).toBe(AGENT);
      expect(released().map((event) => [event.aggregateId, event.actor, event.causationId])).toEqual([[here, { type: 'SYSTEM', id: 'product-role-changed' }, EVENT]]);
    });

    it('keeps what the agent holds when they hold at least AGENT there again by the time the work runs', async () => {
      const id = await anEscalation(takenBy(AGENT));
      agents.add(PRODUCT, AGENT, 'AGENT');
      expect(await make().execute(scoped)).toEqual({ released: 0, complete: true });
      expect((await stored(id)).holderId).toBe(AGENT);
    });
  });

  it('passes by, with no side effect, an escalation the agent still names that was closed after the page was read', async () => {
    const id = await anEscalation(takenBy(AGENT));
    const read = escalations.findIdsTakenBy.bind(escalations);
    let follows = 0;
    let tasks: unknown;
    escalations.findIdsTakenBy = async (agentId, limit, after) => {
      const ids = await read(agentId, limit, after);
      const escalation = (await escalations.findById(id)).unwrap();
      if (escalation.state !== EscalationState.IN_PROGRESS) return ids;
      expectOk(escalation.resolve('Fixed', agentCtx(AGENT))); // the taker resolves it in between: RESOLVED, still naming them
      await keeper.follow(escalation, agentCtx(AGENT));
      expectOk(await escalations.save(escalation));
      escalations.outbox.length = 0;
      tasks = structuredClone(scheduler.tasks);
      const follow = keeper.follow.bind(keeper);
      keeper.follow = (...args) => {
        follows += 1;
        return follow(...args);
      };
      return ids;
    };

    expect(await make().execute(command)).toEqual({ released: 0, complete: true });

    expect(follows).toBe(0);
    expect(scheduler.tasks).toEqual(tasks);
    expect(escalations.outbox).toEqual([]);
    expect((await stored(id)).state).toBe(EscalationState.RESOLVED);
    expect((await stored(id)).holderId).toBe(AGENT);
  });

  it('is idempotent, and stops at its page budget saying it did not finish', async () => {
    for (let index = 0; index < 3; index += 1) await anEscalation(takenBy(AGENT));
    expect(await make({ pageSize: 1, maxPages: 2 }).execute(command)).toEqual({ released: 2, complete: false });
    expect(await make({ pageSize: 1, maxPages: 2 }).execute(command)).toEqual({ released: 1, complete: true });
    const written = escalations.outbox.length;
    expect(await make().execute(command)).toEqual({ released: 0, complete: true });
    expect(escalations.outbox).toHaveLength(written);
  });

  it('loads an escalation again when another write wins in between, and throws the conflict past its last attempt', async () => {
    const id = await anEscalation(takenBy(AGENT));
    const save = escalations.save.bind(escalations);
    let conflicts = 1;
    escalations.save = (escalation) => (conflicts-- > 0 ? Promise.resolve(Err(new ConcurrencyError('Escalation', escalation.id))) : save(escalation));
    expect(await make().execute(command)).toEqual({ released: 1, complete: true });
    expect((await stored(id)).holderId).toBeNull();

    await anEscalation(takenBy(AGENT));
    escalations.save = (escalation) => Promise.resolve(Err(new ConcurrencyError('Escalation', escalation.id)));
    await expect(make().execute(command)).rejects.toBeInstanceOf(ConcurrencyError);
  });
});
