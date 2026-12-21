import { beforeEach, describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeLevelSlaTermsDirectory, levelSlaOn } from '../../../../test/fakes/fake-escalation-ports.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryEscalationRepository } from '../../../../test/in-memory/in-memory-escalation.repository.js';
import { expectOk } from '../../../../test/support/result.js';
import { contextOfCurrentTenant, TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { Escalation } from '../../domain/escalation.js';
import type { EscalationFirstTicketFacts } from '../ports/escalation-first-ticket-facts.js';
import { RefreshEscalationQueueOrder } from '../refresh-escalation-queue-order.js';
import { REPAIR_EVERY_MS, RepairEscalationQueueOrder } from '../repair-escalation-queue-order.js';

const NOW = new Date('2026-12-21T08:00:00.000Z');
const LATER = new Date(NOW.getTime() + 24 * REPAIR_EVERY_MS);
const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const HELP_DESK = '00000000-0000-7000-8000-0000000000c1';
const TECH = { id: '00000000-0000-7000-8000-0000000000c2', productId: PRODUCT, level: 2 };
const T = (n: number): string => `00000000-0000-7000-8000-0000000000e${n}`;
const HELPER: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-00000000a001', tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'AGENT' }], teamIds: [HELP_DESK] };

/** ADR-0161 §10: what a replica of the previous version opened, moved or closed after the backfill gets the fields the filters and orders read on a later run. */
describe('RepairEscalationQueueOrder', () => {
  let escalations: InMemoryEscalationRepository;
  let clock: FakeClock;
  let logger: FakeAppLogger;
  let terms: FakeLevelSlaTermsDirectory;
  let facts: Map<string, EscalationFirstTicketFacts>;
  let repair: RepairEscalationQueueOrder;
  let contexts: DefaultDomainContextFactory;

  beforeEach(() => {
    clock = new FakeClock(NOW);
    contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
    escalations = new InMemoryEscalationRepository();
    logger = new FakeAppLogger();
    terms = new FakeLevelSlaTermsDirectory();
    terms.configure(PRODUCT, levelSlaOn());
    facts = new Map([[T(1), { version: 3, priority: 'HIGH', subject: 'Invoice' }]]);
    const refresh = new RefreshEscalationQueueOrder({ escalations, copies: escalations, tickets: { factsOf: (id) => Promise.resolve(facts.get(id)) } });
    repair = new RepairEscalationQueueOrder({ escalations, repairs: escalations, terms, refresh, clock, logger });
  });

  const ctx = () => contextOfCurrentTenant(contexts.create({ actor: HELPER }));
  /** An escalation whose at-risk instant and copy were never written, as an older replica stores it. */
  const leftBehind = async (options: { clocks?: boolean; close?: boolean } = {}): Promise<string> => {
    const escalation = expectOk(Escalation.open({ productId: PRODUCT, ownerTeamId: HELP_DESK, ticketId: T(1), windowKey: null, target: TECH, reason: 'Login fails', summary: 'Jane cannot log in' }, ctx()));
    if (options.clocks !== false) escalation.startLevelSla({ policyId: null, priority: 'HIGH', targets: { takeMinutes: 120, resolveMinutes: 540 }, calendar: levelSlaOn().calendar }, ctx());
    if (options.close === true) expectOk(escalation.returnToHelpDesk('Not ours', ctx()));
    expectOk(await escalations.save(Escalation.fromSnapshot({ ...escalation.toSnapshot(), levelSlaAtRiskAt: null })));
    return escalation.id;
  };
  const atRiskAt = async (id: string): Promise<Date | null> => (await escalations.findById(id)).unwrap().levelSlaAtRiskAt;

  it('writes when an open escalation enters risk and the copy of its first ticket, and changes nothing else of it', async () => {
    const id = await leftBehind();
    const before = (await escalations.findById(id)).unwrap().toSnapshot();
    await repair.execute(LATER);
    const after = (await escalations.findById(id)).unwrap().toSnapshot();
    expect(after).toEqual({ ...before, levelSlaAtRiskAt: new Date('2026-12-21T09:30:00.000Z') }); // a quarter of the 120 minutes left; the same version
    expect(escalations.copyOf(id)).toMatchObject({ ticketId: T(1), version: 3, priorityRank: 1, subject: 'Invoice' });
    expect(logger.infos).toEqual([{ event: 'escalation_queue_order_repaired', fields: { count: 1 } }]);
  });

  it('gives a closed escalation its copy, and no instant', async () => {
    const id = await leftBehind({ close: true });
    await repair.execute(LATER);
    expect(escalations.copyOf(id)).toMatchObject({ version: 3 });
    expect(await atRiskAt(id)).toBeNull();
  });

  it('is idempotent: a second run writes and logs nothing', async () => {
    await leftBehind();
    await repair.execute(LATER);
    await repair.execute(LATER);
    expect(logger.infos).toHaveLength(1);
  });

  it('goes on without the SLA of a product it cannot find, or the ticket of an escalation', async () => {
    terms = new FakeLevelSlaTermsDirectory();
    facts.clear();
    const id = await leftBehind();
    const without = new RepairEscalationQueueOrder({ escalations, repairs: escalations, terms, refresh: new RefreshEscalationQueueOrder({ escalations, copies: escalations, tickets: { factsOf: () => Promise.resolve(undefined) } }), clock, logger });
    expect((await without.execute(LATER)).kind).toBe('RESCHEDULED');
    expect(await atRiskAt(id)).toBeNull();
    expect(logger.lines()).toEqual([]);
  });

  it('skips an escalation it cannot read, repairs the ones after it, and says how many it skipped', async () => {
    const unreadable = await leftBehind();
    const after = await leftBehind();
    const findById = escalations.findById.bind(escalations);
    const refresh = new RefreshEscalationQueueOrder({ escalations, copies: escalations, tickets: { factsOf: (id) => Promise.resolve(facts.get(id)) } });
    const skipping = new RepairEscalationQueueOrder({ escalations: { findById: (id) => (id === unreadable ? Promise.reject(new Error('clocks it cannot read')) : findById(id)) }, repairs: escalations, terms, refresh, clock, logger });
    expect((await skipping.execute(LATER)).kind).toBe('RESCHEDULED');
    expect(await atRiskAt(after)).not.toBeNull();
    expect(logger.lines()).toEqual([
      { event: 'escalation_queue_order_repaired', fields: { count: 1 } },
      { event: 'escalation_queue_order_repair_skipped', fields: { count: 1 } },
    ]);
  });

  it('walks more escalations than one page holds', async () => {
    for (let n = 0; n < 105; n += 1) await leftBehind({ clocks: false });
    await repair.execute(LATER);
    expect(logger.infos).toEqual([{ event: 'escalation_queue_order_repaired', fields: { count: 105 } }]);
  });

  it('runs again in an hour until its day has passed, and ends after repairing one last time', async () => {
    expect(await repair.execute(LATER)).toEqual({ kind: 'RESCHEDULED', runAt: new Date(NOW.getTime() + REPAIR_EVERY_MS) });
    const id = await leftBehind();
    expect(await repair.execute(NOW)).toEqual({ kind: 'COMPLETED' });
    expect(await atRiskAt(id)).not.toBeNull();
  });
});
