import { beforeEach, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../../test/support/result.js';
import { contextOfCurrentTenant, inTenant, OTHER_TENANT_ID, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import type { DomainContext } from '../../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../../shared/kernel/domain-error.js';
import type { DomainEvent } from '../../../../shared/kernel/domain-event.js';
import { INTERNAL_REQUEST_OPENED, ORIGIN_TICKET_ENDED, ORIGIN_TICKET_REOPENED, TICKET_DEPENDENCY_REOPENED, TICKET_DEPENDENCY_RESOLVED, TicketDependency } from '../../../domain/ticket-dependency.js';
import type { TicketDependencyRepository } from '../../../domain/ticket-dependency.repository.js';

export interface TicketDependencyRepositoryWorld {
  readonly repository: TicketDependencyRepository;
  reset(): Promise<void>;
  /** The events written with the dependencies, oldest first. */
  events(): Promise<readonly Pick<DomainEvent, 'type' | 'payload'>[]>;
}

const ORIGIN_PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const TARGET_PRODUCT = '00000000-0000-7000-8000-0000000000bb';
const AGENT = '00000000-0000-7000-8000-0000000000e1';
const ORIGIN = '00000000-0000-7000-8000-0000000000a1';
const OTHER_ORIGIN = '00000000-0000-7000-8000-0000000000a2';
const D1 = '00000000-0000-7000-8000-0000000000d1';
const D2 = '00000000-0000-7000-8000-0000000000d2';
const D3 = '00000000-0000-7000-8000-0000000000d3';

/** The suite both the in-memory and the Mongo ticket dependency repository must pass (ADR-0110 §3). */
export function ticketDependencyRepositoryContract(make: () => Promise<TicketDependencyRepositoryWorld>): void {
  let world: TicketDependencyRepositoryWorld;
  const clock = new FakeClock(new Date('2026-11-12T12:00:00.000Z'));
  const contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
  const ctx = (): DomainContext =>
    contextOfCurrentTenant(contexts.create({ actor: { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: AGENT, tenantAdmin: false, memberships: [{ productId: ORIGIN_PRODUCT, role: 'AGENT' }], teamIds: [] } }));
  beforeEach(async () => {
    world = await make();
    await world.reset();
  });
  const dependency = (dependentTicketId: string, originTicketId = ORIGIN): TicketDependency =>
    expectOk(TicketDependency.open({ originTicketId, originProductId: ORIGIN_PRODUCT, dependentTicketId, dependentProductId: TARGET_PRODUCT, openedBy: AGENT }, ctx()));
  const saved = async (dependentTicketId: string, originTicketId = ORIGIN): Promise<TicketDependency> => {
    const made = dependency(dependentTicketId, originTicketId);
    expectOk(await world.repository.save(made));
    clock.advance({ seconds: 1 });
    return made;
  };
  const ids = (dependentTicketId: string) => ({ originTicketId: ORIGIN, originProductId: ORIGIN_PRODUCT, dependentTicketId, dependentProductId: TARGET_PRODUCT });

  it('stores a dependency with its event and finds it by its dependent ticket', async () => {
    const made = await saved(D1);
    const found = await world.repository.findByDependentTicket(D1);
    expect(found.isSome()).toBe(true);
    expect(found.unwrap().toSnapshot()).toEqual({ ...made.toSnapshot(), version: 1 });
    expect(made.peekEvents()).toEqual([]); // acknowledged once written
    expect(await world.events()).toEqual([{ type: INTERNAL_REQUEST_OPENED, payload: ids(D1) }]);
  });

  it('finds nothing for a ticket that no internal request opened', async () => {
    await saved(D1);
    expect((await world.repository.findByDependentTicket(D2)).isNone()).toBe(true);
    expect((await world.repository.findByDependentTicket(ORIGIN)).isNone()).toBe(true);
  });

  it('keeps one dependency per dependent ticket: a second one is a conflict that writes nothing', async () => {
    await saved(D1);
    expectErr(await world.repository.save(dependency(D1, OTHER_ORIGIN)), ConcurrencyError);
    expect(await world.repository.listByOriginTicket(OTHER_ORIGIN)).toEqual([]);
    expect((await world.events()).map((e) => e.type)).toEqual([INTERNAL_REQUEST_OPENED]);
  });

  it('lists the dependencies of an origin ticket in the order they were opened, open and resolved, and none of another ticket', async () => {
    const first = await saved(D1);
    await saved(D3, OTHER_ORIGIN);
    const second = await saved(D2);
    const resolved = (await world.repository.findByDependentTicket(D1)).unwrap();
    resolved.markResolved(clock.now(), ctx());
    expectOk(await world.repository.save(resolved));
    expect((await world.repository.listByOriginTicket(ORIGIN)).map((d) => [d.id, d.isOpen])).toEqual([[first.id, false], [second.id, true]]);
    expect((await world.repository.listByOriginTicket(D1)).map((d) => d.id)).toEqual([]);
  });

  it('saves a resolve and a reopen of a loaded dependency, each with its event and a new version', async () => {
    await saved(D1);
    const loaded = (await world.repository.findByDependentTicket(D1)).unwrap();
    const solvedAt = new Date('2026-11-13T09:30:00.000Z');
    loaded.markResolved(solvedAt, ctx());
    expectOk(await world.repository.save(loaded));
    const resolved = (await world.repository.findByDependentTicket(D1)).unwrap();
    expect(resolved.version).toBe(2);
    expect(resolved.toSnapshot().resolvedAt).toEqual(solvedAt);
    resolved.markReopened(ctx());
    expectOk(await world.repository.save(resolved));
    const reopened = (await world.repository.findByDependentTicket(D1)).unwrap();
    expect(reopened.version).toBe(3);
    expect(reopened.toSnapshot().resolvedAt).toBeNull();
    expect(await world.events()).toEqual([
      { type: INTERNAL_REQUEST_OPENED, payload: ids(D1) },
      { type: TICKET_DEPENDENCY_RESOLVED, payload: ids(D1) },
      { type: TICKET_DEPENDENCY_REOPENED, payload: ids(D1) },
    ]);
  });

  it('keeps how the origin ticket ended: stored, read back, changed and cleared, with its events (ADR-0154 §8)', async () => {
    const made = await saved(D1);
    expect(made.toSnapshot().originEnded).toBeNull();
    const ended = (await world.repository.findByDependentTicket(D1)).unwrap();
    const at = new Date('2026-11-14T08:00:00.000Z');
    ended.markOriginEnded('SOLVED', at, { type: 'AGENT', id: AGENT }, ctx());
    expectOk(await world.repository.save(ended));
    expect((await world.repository.findByDependentTicket(D1)).unwrap().toSnapshot().originEnded).toEqual({ state: 'SOLVED', at });
    expect((await world.repository.listByOriginTicket(ORIGIN))[0]?.toSnapshot().originEnded).toEqual({ state: 'SOLVED', at });
    const reopened = (await world.repository.findByDependentTicket(D1)).unwrap();
    reopened.markOriginReopened(ctx());
    expectOk(await world.repository.save(reopened));
    expect((await world.repository.findByDependentTicket(D1)).unwrap().toSnapshot().originEnded).toBeNull();
    expect((await world.events()).map((e) => e.type)).toEqual([INTERNAL_REQUEST_OPENED, ORIGIN_TICKET_ENDED, ORIGIN_TICKET_REOPENED]);
    expect((await world.events())[1]?.payload).toEqual({ ...ids(D1), state: 'SOLVED', first: true, endedBy: { type: 'AGENT', id: AGENT } });
  });

  it('refuses a stale write with a ConcurrencyError and writes neither the change nor its event', async () => {
    await saved(D1);
    const first = (await world.repository.findByDependentTicket(D1)).unwrap();
    const second = (await world.repository.findByDependentTicket(D1)).unwrap();
    first.markResolved(clock.now(), ctx());
    expectOk(await world.repository.save(first));
    clock.advance({ seconds: 5 });
    second.markResolved(clock.now(), ctx());
    expectErr(await world.repository.save(second), ConcurrencyError);
    expect((await world.repository.findByDependentTicket(D1)).unwrap().toSnapshot().resolvedAt).toEqual(first.toSnapshot().resolvedAt);
    expect((await world.events()).filter((e) => e.type === TICKET_DEPENDENCY_RESOLVED)).toHaveLength(1);
  });

  it('never shows nor overwrites a dependency of another tenant (ADR-0030), and the same dependent id is free there', async () => {
    const made = await saved(D1);
    await inTenant(OTHER_TENANT_ID, async () => {
      expect((await world.repository.findByDependentTicket(D1)).isNone()).toBe(true);
      expect(await world.repository.listByOriginTicket(ORIGIN)).toEqual([]);
      const theirs = TicketDependency.fromSnapshot({ ...made.toSnapshot(), version: 1, tenantId: OTHER_TENANT_ID });
      theirs.markResolved(clock.now(), ctx());
      expectErr(await world.repository.save(theirs), ConcurrencyError);
      expectOk(await world.repository.save(dependency(D1)));
    });
    expect((await world.repository.findByDependentTicket(D1)).unwrap().isOpen).toBe(true);
    expect(await world.repository.listByOriginTicket(ORIGIN)).toHaveLength(1);
  });
}
