import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import type { DomainContext } from '../../../shared/kernel/domain-context.js';
import { INTERNAL_REQUEST_OPENED, ORIGIN_TICKET_ENDED, ORIGIN_TICKET_REOPENED, TICKET_DEPENDENCY_REOPENED, TICKET_DEPENDENCY_RESOLVED, TicketDependency } from '../ticket-dependency.js';
import type { OpenTicketDependencyInput } from '../ticket-dependency.js';
import { InternalRequestTargetNotAvailableError } from '../ticketing.errors.js';

const ORIGIN_PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const TARGET_PRODUCT = '00000000-0000-7000-8000-0000000000bb';
const AGENT = '00000000-0000-7000-8000-00000000a001';
const ORIGIN = '00000000-0000-7000-8000-0000000000c1';
const DEPENDENT = '00000000-0000-7000-8000-0000000000c2';

const input: OpenTicketDependencyInput = { originTicketId: ORIGIN, originProductId: ORIGIN_PRODUCT, dependentTicketId: DEPENDENT, dependentProductId: TARGET_PRODUCT, openedBy: AGENT };
const ids = { originTicketId: ORIGIN, originProductId: ORIGIN_PRODUCT, dependentTicketId: DEPENDENT, dependentProductId: TARGET_PRODUCT };

describe('TicketDependency (ADR-0110 §3)', () => {
  const clock = new FakeClock(new Date('2026-11-12T12:00:00.000Z'));
  let ctx: DomainContext;
  beforeEach(() => {
    ctx = new DefaultDomainContextFactory(clock, new FakeIdGenerator()).create({
      actor: { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: AGENT, tenantAdmin: false, memberships: [{ productId: ORIGIN_PRODUCT, role: 'AGENT' }], teamIds: [] },
    });
  });

  it('opens with the two tickets, the two products, who opened it and when, unresolved and unversioned', () => {
    const dependency = expectOk(TicketDependency.open(input, ctx));
    expect(dependency.toSnapshot()).toEqual({
      id: dependency.id,
      version: 0,
      tenantId: TEST_TENANT_ID,
      ...ids,
      openedBy: AGENT,
      openedAt: new Date('2026-11-12T12:00:00.000Z'),
      resolvedAt: null,
      originEnded: null,
    });
    expect(dependency.isOpen).toBe(true);
  });

  it('records internal-request-opened with ids only, under the product of the origin ticket', () => {
    const dependency = expectOk(TicketDependency.open(input, ctx));
    expect(dependency.peekEvents().map((e) => [e.type, e.payload, e.productId, e.aggregateType, e.aggregateId, e.actor])).toEqual([
      [INTERNAL_REQUEST_OPENED, ids, ORIGIN_PRODUCT, 'TicketDependency', dependency.id, { type: 'AGENT', id: AGENT }],
    ]);
  });

  it.each([
    ['the same ticket', { dependentTicketId: ORIGIN }],
    ['a ticket of the same product', { dependentProductId: ORIGIN_PRODUCT }],
  ])('refuses to depend on %s, and records nothing', (_, change) => {
    expectErr(TicketDependency.open({ ...input, ...change }, ctx), InternalRequestTargetNotAvailableError);
  });

  it('is resolved at the time it is told, once: a second resolve changes and records nothing', () => {
    const dependency = expectOk(TicketDependency.open(input, ctx));
    dependency.acknowledgeEvents(dependency.peekEvents());
    const solvedAt = new Date('2026-11-13T09:30:00.000Z');
    expect(dependency.markResolved(solvedAt, ctx)).toBe(true);
    expect(dependency.isOpen).toBe(false);
    expect(dependency.toSnapshot().resolvedAt).toEqual(solvedAt);
    expect(dependency.markResolved(new Date('2026-11-14T00:00:00.000Z'), ctx)).toBe(false);
    expect(dependency.toSnapshot().resolvedAt).toEqual(solvedAt);
    expect(dependency.peekEvents().map((e) => [e.type, e.payload, e.productId])).toEqual([[TICKET_DEPENDENCY_RESOLVED, ids, ORIGIN_PRODUCT]]);
  });

  it('opens again when the dependent ticket is reopened, clearing when it was resolved; an open one changes and records nothing', () => {
    const dependency = expectOk(TicketDependency.open(input, ctx));
    dependency.acknowledgeEvents(dependency.peekEvents());
    expect(dependency.markReopened(ctx)).toBe(false);
    dependency.markResolved(new Date('2026-11-13T09:30:00.000Z'), ctx);
    expect(dependency.markReopened(ctx)).toBe(true);
    expect(dependency.isOpen).toBe(true);
    expect(dependency.toSnapshot().resolvedAt).toBeNull();
    expect(dependency.peekEvents().map((e) => e.type)).toEqual([TICKET_DEPENDENCY_RESOLVED, TICKET_DEPENDENCY_REOPENED]);
    expect(dependency.peekEvents()[1]?.payload).toEqual(ids);
  });

  it('round-trips through its snapshot without sharing dates', () => {
    const dependency = expectOk(TicketDependency.open(input, ctx));
    const copy = TicketDependency.fromSnapshot({ ...dependency.toSnapshot(), version: 3 });
    expect(copy.toSnapshot()).toEqual({ ...dependency.toSnapshot(), version: 3 });
    expect(copy.version).toBe(3);
    copy.toSnapshot().openedAt.setFullYear(2000);
    expect(copy.toSnapshot().openedAt).toEqual(new Date('2026-11-12T12:00:00.000Z'));
  });

  describe('the end of its origin ticket (ADR-0154 §8)', () => {
    const ended = new Date('2026-11-14T08:00:00.000Z');
    const by = { type: 'AGENT', id: AGENT } as const;
    const opened = () => {
      const dependency = expectOk(TicketDependency.open(input, ctx));
      dependency.acknowledgeEvents(dependency.peekEvents());
      return dependency;
    };

    it('remembers the first end and records origin-ticket-ended with first, the state and who ended it, ids only, under the origin product', () => {
      const dependency = opened();
      expect(dependency.markOriginEnded('SOLVED', ended, by, ctx)).toBe(true);
      expect(dependency.toSnapshot().originEnded).toEqual({ state: 'SOLVED', at: ended });
      expect(dependency.peekEvents().map((e) => [e.type, e.payload, e.productId])).toEqual([[ORIGIN_TICKET_ENDED, { ...ids, state: 'SOLVED', first: true, endedBy: by }, ORIGIN_PRODUCT]]);
    });

    it('records SOLVED then CLOSED as a second end that is not the first, and the same state again as nothing', () => {
      const dependency = opened();
      dependency.markOriginEnded('SOLVED', ended, by, ctx);
      expect(dependency.markOriginEnded('SOLVED', new Date('2026-11-15T00:00:00.000Z'), by, ctx)).toBe(false);
      expect(dependency.toSnapshot().originEnded).toEqual({ state: 'SOLVED', at: ended });
      const closedAt = new Date('2026-11-16T00:00:00.000Z');
      expect(dependency.markOriginEnded('CLOSED', closedAt, by, ctx)).toBe(true);
      expect(dependency.toSnapshot().originEnded).toEqual({ state: 'CLOSED', at: closedAt });
      expect(dependency.peekEvents().map((e) => [e.type, (e.payload as { state: string; first: boolean }).state, (e.payload as { first: boolean }).first])).toEqual([
        [ORIGIN_TICKET_ENDED, 'SOLVED', true],
        [ORIGIN_TICKET_ENDED, 'CLOSED', false],
      ]);
    });

    it('forgets the end when the origin ticket is reopened, recording origin-ticket-reopened once; with nothing remembered it records nothing', () => {
      const dependency = opened();
      expect(dependency.markOriginReopened(ctx)).toBe(false);
      dependency.markOriginEnded('DISCARDED', ended, by, ctx);
      dependency.acknowledgeEvents(dependency.peekEvents());
      expect(dependency.markOriginReopened(ctx)).toBe(true);
      expect(dependency.toSnapshot().originEnded).toBeNull();
      expect(dependency.markOriginReopened(ctx)).toBe(false);
      expect(dependency.peekEvents().map((e) => [e.type, e.payload, e.productId])).toEqual([[ORIGIN_TICKET_REOPENED, ids, ORIGIN_PRODUCT]]);
    });

    it('is the first end again after a reopening', () => {
      const dependency = opened();
      dependency.markOriginEnded('SOLVED', ended, by, ctx);
      dependency.markOriginReopened(ctx);
      dependency.markOriginEnded('SOLVED', ended, by, ctx);
      expect(dependency.peekEvents().filter((e) => e.type === ORIGIN_TICKET_ENDED).map((e) => (e.payload as { first: boolean }).first)).toEqual([true, true]);
    });

    it('leaves the dependent ticket lifecycle as it was: resolving and reopening it neither touch nor record the origin end', () => {
      const dependency = opened();
      dependency.markOriginEnded('SOLVED', ended, by, ctx);
      dependency.markResolved(ended, ctx);
      dependency.markReopened(ctx);
      expect(dependency.toSnapshot().originEnded).toEqual({ state: 'SOLVED', at: ended });
      expect(dependency.peekEvents().map((e) => e.type)).toEqual([ORIGIN_TICKET_ENDED, TICKET_DEPENDENCY_RESOLVED, TICKET_DEPENDENCY_REOPENED]);
    });

    it('reads a snapshot stored without the field as not ended, and never shares the date', () => {
      const stored = opened().toSnapshot();
      delete (stored as { originEnded?: unknown }).originEnded; // a document written before ADR-0154
      const copy = TicketDependency.fromSnapshot(stored);
      expect(copy.toSnapshot().originEnded).toBeNull();
      const withEnd = TicketDependency.fromSnapshot({ ...stored, originEnded: { state: 'CLOSED', at: ended } });
      withEnd.toSnapshot().originEnded?.at.setFullYear(2000);
      expect(withEnd.toSnapshot().originEnded?.at).toEqual(ended);
    });
  });
});
