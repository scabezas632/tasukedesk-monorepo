import { beforeEach, expect, it } from 'vitest';
import { inTenant, OTHER_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { TicketDependencyFactIds, TicketDependencyFactStore, TicketDependencyTransition } from '../../../application/ports/ticket-dependency-fact.store.js';

const hex = (n: number): string => n.toString(16).padStart(2, '0');
export const factDependency = (n: number): string => `00000000-0000-7000-8000-0000000009${hex(n)}`;
const originTicket = (n: number): string => `00000000-0000-7000-8000-000000000a${hex(n)}`;
const dependentTicket = (n: number): string => `00000000-0000-7000-8000-000000000b${hex(n)}`;
export const ORIGIN_PRODUCT = '00000000-0000-7000-8000-0000000008f1';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000008f2';
export const TI = '00000000-0000-7000-8000-0000000008f3';
const AT = new Date('2026-10-20T10:00:00.000Z');
export const hoursAfter = (n: number): Date => new Date(AT.getTime() + n * 3_600_000);

export const dependencyIds = (n: number, overrides: Partial<TicketDependencyFactIds> = {}): TicketDependencyFactIds => ({
  dependencyId: factDependency(n),
  originTicketId: originTicket(n),
  originProductId: ORIGIN_PRODUCT,
  dependentTicketId: dependentTicket(n),
  dependentProductId: TI,
  ...overrides,
});
export const openedAt = (hours: number): TicketDependencyTransition => ({ kind: 'OPENED', at: hoursAfter(hours), version: 1 });
const resolvedAt = (hours: number, version: number): TicketDependencyTransition => ({ kind: 'RESOLVED', at: hoursAfter(hours), version });
const reopenedAt = (hours: number, version: number): TicketDependencyTransition => ({ kind: 'REOPENED', at: hoursAfter(hours), version });

/** The same suite for the in-memory store and the Mongo one (tdd-workflow): what the projection handler and the metrics query rely on. */
export function ticketDependencyFactStoreContract(make: () => Promise<{ readonly store: TicketDependencyFactStore; readonly reset: () => Promise<void> }>): void {
  let store: TicketDependencyFactStore;
  const waiting = (from = hoursAfter(-100), to = hoursAfter(100)) => store.listWaitingBetween(ORIGIN_PRODUCT, from, to);
  const ids = async (from?: Date, to?: Date) => (await waiting(from, to)).map((fact) => fact.dependencyId).sort();

  beforeEach(async () => {
    const made = await make();
    await made.reset();
    store = made.store;
  });

  it('stores a dependency with its ids and its transitions in version order', async () => {
    await store.record(dependencyIds(1), resolvedAt(3, 2));
    await store.record(dependencyIds(1), openedAt(1));
    expect(await waiting()).toEqual([{ ...dependencyIds(1), transitions: [openedAt(1), resolvedAt(3, 2)] }]);
  });

  it('records the same event again without a second transition', async () => {
    await store.record(dependencyIds(1), openedAt(1));
    await store.record(dependencyIds(1), openedAt(1));
    await store.record(dependencyIds(1), resolvedAt(3, 2));
    await store.record(dependencyIds(1), resolvedAt(3, 2));
    expect((await waiting())[0]?.transitions).toEqual([openedAt(1), resolvedAt(3, 2)]);
  });

  it('lists the dependencies that may have been open in [from, to): opened before `to` and not resolved for good before `from`', async () => {
    await store.record(dependencyIds(1), openedAt(1)); // still open
    await store.record(dependencyIds(2), openedAt(1));
    await store.record(dependencyIds(2), resolvedAt(4, 2)); // resolved before the period
    await store.record(dependencyIds(3), openedAt(20)); // opened after it
    await store.record(dependencyIds(4), openedAt(1));
    await store.record(dependencyIds(4), resolvedAt(4, 2));
    await store.record(dependencyIds(4), reopenedAt(8, 3)); // reopened inside it
    await store.record(dependencyIds(5), openedAt(1));
    await store.record(dependencyIds(5), resolvedAt(10, 2)); // resolved exactly at `from`: still listed, the computation clips it
    expect(await ids(hoursAfter(10), hoursAfter(20))).toEqual([factDependency(1), factDependency(4), factDependency(5)]);
  });

  it('lists the requests a product received, where they were first opened, the oldest first and never past the limit (ADR-0192)', async () => {
    const received = (product = TI, limit = 10) => store.listReceivedBetween(product, hoursAfter(10), hoursAfter(20), limit);
    await store.record(dependencyIds(1), openedAt(15));
    await store.record(dependencyIds(2), openedAt(10));
    await store.record(dependencyIds(3), openedAt(20)); // after it
    await store.record(dependencyIds(4), openedAt(1));
    await store.record(dependencyIds(4), resolvedAt(4, 2));
    await store.record(dependencyIds(4), reopenedAt(12, 3)); // a reopening is not another request
    await store.record(dependencyIds(5, { dependentProductId: OTHER_PRODUCT }), openedAt(12));
    await store.record(dependencyIds(6), resolvedAt(12, 2)); // its opening has not arrived

    expect((await received()).map((fact) => fact.dependencyId)).toEqual([factDependency(2), factDependency(1)]);
    expect((await received(TI, 1)).map((fact) => fact.dependencyId)).toEqual([factDependency(2)]);
    expect(await received('not-an-id')).toEqual([]);
    expect(await inTenant(OTHER_TENANT_ID, () => received())).toEqual([]);
  });

  it('never lists a resolution whose opening has not arrived, another origin product or a product that is not an id', async () => {
    await store.record(dependencyIds(1), resolvedAt(3, 2));
    await store.record(dependencyIds(2, { originProductId: OTHER_PRODUCT }), openedAt(1));
    expect(await waiting()).toEqual([]);
    expect(await store.listWaitingBetween('not-an-id', hoursAfter(-100), hoursAfter(100))).toEqual([]);
  });

  it('keeps each tenant to its own dependencies', async () => {
    await inTenant(OTHER_TENANT_ID, () => store.record(dependencyIds(1), openedAt(1)));
    expect(await waiting()).toEqual([]);
    expect(await inTenant(OTHER_TENANT_ID, () => ids())).toEqual([factDependency(1)]);
  });

  it('answers when the first dependency of each ticket was opened, resolved or not, in its product and tenant only', async () => {
    await store.record(dependencyIds(1), openedAt(5));
    await store.record(dependencyIds(2, { originTicketId: originTicket(1) }), openedAt(2));
    await store.record(dependencyIds(2, { originTicketId: originTicket(1) }), resolvedAt(3, 2));
    await store.record(dependencyIds(3), resolvedAt(3, 2)); // its opening has not arrived
    await store.record(dependencyIds(4, { originProductId: OTHER_PRODUCT }), openedAt(1));
    await store.record(dependencyIds(5), openedAt(1)); // not asked for
    await inTenant(OTHER_TENANT_ID, () => store.record(dependencyIds(6), openedAt(1)));
    const asked = [1, 3, 4, 6, 7].map(originTicket);
    expect([...(await store.firstOpenedAtOf(ORIGIN_PRODUCT, [...asked, 'not-an-id']))]).toEqual([[originTicket(1), hoursAfter(2)]]);
    expect(await store.firstOpenedAtOf(ORIGIN_PRODUCT, [])).toEqual(new Map());
    expect(await store.firstOpenedAtOf('not-an-id', asked)).toEqual(new Map());
  });

  it('answers which of the tickets opened a request to a product, whenever it was and resolved or not, in its origin product and tenant only', async () => {
    await store.record(dependencyIds(1), openedAt(500));
    await store.record(dependencyIds(2), openedAt(1));
    await store.record(dependencyIds(2), resolvedAt(3, 2));
    await store.record(dependencyIds(3), resolvedAt(3, 2)); // its opening has not arrived: the request exists all the same
    await store.record(dependencyIds(4, { dependentProductId: OTHER_PRODUCT }), openedAt(1));
    await store.record(dependencyIds(5, { originProductId: OTHER_PRODUCT }), openedAt(1));
    await store.record(dependencyIds(6), openedAt(1)); // not asked for
    await inTenant(OTHER_TENANT_ID, () => store.record(dependencyIds(7), openedAt(1)));
    const asked = [1, 2, 3, 4, 5, 7, 8].map(originTicket);
    expect([...(await store.requestedTo(ORIGIN_PRODUCT, [...asked, 'not-an-id'], TI))].sort()).toEqual([1, 2, 3].map(originTicket));
    expect(await store.requestedTo(ORIGIN_PRODUCT, asked, 'not-an-id')).toEqual(new Set());
    expect(await store.requestedTo('not-an-id', asked, TI)).toEqual(new Set());
    expect(await store.requestedTo(ORIGIN_PRODUCT, [], TI)).toEqual(new Set());
  });
}
