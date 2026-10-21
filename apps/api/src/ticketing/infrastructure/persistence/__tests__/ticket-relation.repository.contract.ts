import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../../test/support/result.js';
import { contextOfCurrentTenant, inTenant, OTHER_TENANT_ID, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import type { DomainContext } from '../../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../../shared/kernel/domain-error.js';
import type { DomainEvent } from '../../../../shared/kernel/domain-event.js';
import { TICKETS_RELATED, TICKETS_UNRELATED, TicketRelation } from '../../../domain/ticket-relation.js';
import type { TicketRelationRepository } from '../../../domain/ticket-relation.repository.js';

export interface TicketRelationRepositoryWorld {
  readonly repository: TicketRelationRepository;
  reset(): Promise<void>;
  /** The events written with the relations, oldest first. */
  events(): Promise<readonly Pick<DomainEvent, 'type' | 'payload'>[]>;
}

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const AGENT = '00000000-0000-7000-8000-0000000000e1';
const T1 = '00000000-0000-7000-8000-0000000000a1';
const T2 = '00000000-0000-7000-8000-0000000000a2';
const T3 = '00000000-0000-7000-8000-0000000000a3';
const T4 = '00000000-0000-7000-8000-0000000000a4';

/** The suite both the in-memory and the Mongo ticket relation repository must pass (ADR-0076 §1). */
export function ticketRelationRepositoryContract(make: () => Promise<TicketRelationRepositoryWorld>): void {
  let world: TicketRelationRepositoryWorld;
  const clock = new FakeClock(new Date('2026-10-21T12:00:00.000Z'));
  const contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
  const ctx = (): DomainContext =>
    contextOfCurrentTenant(contexts.create({ actor: { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: AGENT, tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'AGENT' }], teamIds: [] } }));
  beforeEach(async () => {
    world = await make();
    await world.reset();
  });
  const relation = (ticketId: string, relatedTicketId: string): TicketRelation => expectOk(TicketRelation.relate({ ticketId, relatedTicketId, productId: PRODUCT }, ctx()));
  const added = async (ticketId: string, relatedTicketId: string): Promise<TicketRelation> => {
    const made = relation(ticketId, relatedTicketId);
    expectOk(await world.repository.add(made));
    clock.advance({ seconds: 1 });
    return made;
  };

  it('stores a relation with its event and finds it from either ticket', async () => {
    const made = await added(T2, T1);
    const found = await world.repository.find(T1, T2);
    expect(found.isSome()).toBe(true);
    expect(found.unwrap().toSnapshot()).toEqual({ ...made.toSnapshot(), version: 1 });
    expect((await world.repository.find(T2, T1)).unwrap().id).toBe(made.id);
    expect(await world.repository.exists(T1, T2)).toBe(true);
    expect(await world.repository.exists(T2, T1)).toBe(true);
    expect(await world.events()).toEqual([{ type: TICKETS_RELATED, payload: { ticketId: T2, relatedTicketId: T1, productId: PRODUCT } }]);
  });

  it('acknowledges the events it wrote, so a relation saved once records nothing more', async () => {
    const made = await added(T1, T2);
    expect(made.peekEvents()).toEqual([]);
  });

  it('keeps one relation per pair: a second one of the same pair, in either order, is a conflict that writes nothing', async () => {
    await added(T1, T2);
    expectErr(await world.repository.add(relation(T2, T1)), ConcurrencyError);
    expect(await world.repository.countOf(T1)).toBe(1);
    expect((await world.events()).map((e) => e.type)).toEqual([TICKETS_RELATED]);
  });

  it('finds nothing for a pair that is not related', async () => {
    await added(T1, T2);
    expect((await world.repository.find(T1, T3)).isNone()).toBe(true);
    expect(await world.repository.exists(T3, T2)).toBe(false);
  });

  it('lists and counts the relations of a ticket, newest first, whichever side it is on', async () => {
    const first = await added(T2, T1);
    const second = await added(T2, T3);
    await added(T3, T4);
    expect((await world.repository.relatedOf(T2)).map((r) => r.id)).toEqual([second.id, first.id]);
    expect((await world.repository.relatedOf(T2)).map((r) => r.otherThan(T2))).toEqual([T3, T1]);
    expect(await world.repository.countOf(T2)).toBe(2);
    expect(await world.repository.countOf(T3)).toBe(2);
    expect(await world.repository.countOf(T4)).toBe(1);
    expect(await world.repository.relatedOf(PRODUCT)).toEqual([]);
  });

  it('removes a relation with its unrelate event; removing it again changes and writes nothing', async () => {
    await added(T1, T2);
    const found = (await world.repository.find(T2, T1)).unwrap();
    found.unrelate(T2, ctx());
    expect(await world.repository.remove(found)).toBe(true);
    expect(found.peekEvents()).toEqual([]);
    expect(await world.repository.exists(T1, T2)).toBe(false);
    const stale = relation(T1, T2);
    stale.acknowledgeEvents(stale.peekEvents());
    stale.unrelate(T1, ctx());
    expect(await world.repository.remove(stale)).toBe(false);
    expect(await world.events()).toEqual([
      { type: TICKETS_RELATED, payload: { ticketId: T1, relatedTicketId: T2, productId: PRODUCT } },
      { type: TICKETS_UNRELATED, payload: { ticketId: T2, relatedTicketId: T1, productId: PRODUCT } },
    ]);
  });

  it('lets a pair be related again once it was unrelated', async () => {
    const first = await added(T1, T2);
    first.unrelate(T1, ctx());
    expect(await world.repository.remove(first)).toBe(true);
    await added(T2, T1);
    expect(await world.repository.countOf(T1)).toBe(1);
  });

  it('removes several relations at once, each with its event, and counts the ones that were there', async () => {
    await added(T1, T2);
    await added(T1, T3);
    const relations = await world.repository.relatedOf(T1);
    for (const r of relations) r.unrelate(T1, ctx());
    expect(await world.repository.removeAllOf(relations)).toBe(2);
    expect(await world.repository.countOf(T1)).toBe(0);
    expect((await world.events()).filter((e) => e.type === TICKETS_UNRELATED)).toHaveLength(2);
    expect(await world.repository.removeAllOf([])).toBe(0);
  });

  describe('isolation between tenants (ADR-0030)', () => {
    it('never shows, counts nor removes a relation of another tenant', async () => {
      const made = await added(T1, T2);
      await inTenant(OTHER_TENANT_ID, async () => {
        expect((await world.repository.find(T1, T2)).isNone()).toBe(true);
        expect(await world.repository.exists(T1, T2)).toBe(false);
        expect(await world.repository.relatedOf(T1)).toEqual([]);
        expect(await world.repository.countOf(T1)).toBe(0);
        const theirs = TicketRelation.fromSnapshot({ ...made.toSnapshot(), version: 1, tenantId: OTHER_TENANT_ID });
        theirs.unrelate(T1, ctx());
        expect(await world.repository.remove(theirs)).toBe(false);
        // the same pair is free in another organization
        expectOk(await world.repository.add(relation(T1, T2)));
      });
      expect(await world.repository.countOf(T1)).toBe(1);
    });
  });
}
