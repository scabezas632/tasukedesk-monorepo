import { expect, it } from 'vitest';
import type { KnownCustomer } from '../../../../../test/in-memory/in-memory-bulletin-customers.js';
import { inTenant, OTHER_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { BulletinCustomers } from '../../../../bulletins/application/ports/bulletin-customers.js';

export interface BulletinCustomersHarness {
  readonly customers: BulletinCustomers;
  /** Adds a customer to the organization in context. */
  readonly put: (customer: KnownCustomer) => Promise<void>;
  readonly remove: (contactId: string) => Promise<void>;
  readonly reset: () => Promise<void>;
}

const id = (n: string) => `019a0000-0000-7000-8000-0000000000${n}`;
const [ANA, BETO, CARLA, ELSEWHERE, NOBODY] = [id('a1'), id('a2'), id('a3'), id('a4'), id('a9')];
const [DOWN, SLOW, QUIET] = [id('b1'), id('b2'), id('b3')];
const [DESK, TECH, NORTH] = [id('d1'), id('d2'), id('e1')];
const minute = (n: number): Date => new Date(Date.UTC(2026, 11, 26, 12, n));

/** ADR-0173 §4, §10: what the contacts context keeps of «Me pasa lo mismo». */
export function bulletinCustomersContract(make: () => Promise<BulletinCustomersHarness>): void {
  const fresh = async (): Promise<BulletinCustomersHarness> => {
    const h = await make();
    await h.reset();
    await h.put({ id: ANA, displayName: 'Ana Pérez', companyId: NORTH, knownIn: [DESK, TECH] });
    await h.put({ id: BETO, displayName: 'Beto Díaz', companyId: null, knownIn: [TECH] });
    await h.put({ id: CARLA, displayName: 'Carla Ruiz', companyId: NORTH, knownIn: [] });
    return h;
  };
  const say = (customers: BulletinCustomers, contactId: string, bulletinId: string, at: Date) => customers.markAffected({ contactId, bulletinId, at });
  const named = async (customers: BulletinCustomers, productIds: readonly string[], over: { limit?: number; after?: { at: Date; id: string } } = {}) => customers.affectedOf(DOWN, { productIds, limit: 10, ...over });

  it('tells the company somebody has now and what they said, and nothing of whoever is no longer there', async () => {
    const { customers } = await fresh();
    expect(await customers.factsOf(ANA)).toEqual({ companyId: NORTH, affectedBy: new Set() });
    await say(customers, ANA, DOWN, minute(1));
    await say(customers, ANA, SLOW, minute(2));
    expect(await customers.factsOf(ANA)).toEqual({ companyId: NORTH, affectedBy: new Set([DOWN, SLOW]) });
    expect([await customers.factsOf(BETO), await customers.factsOf(NOBODY)]).toEqual([{ companyId: null, affectedBy: new Set() }, { companyId: null, affectedBy: new Set() }]);
  });

  it('counts each one once however many times they say it, also at once, and keeps the first date', async () => {
    const { customers } = await fresh();
    await say(customers, ANA, DOWN, minute(1));
    await Promise.all([say(customers, ANA, DOWN, minute(5)), say(customers, ANA, DOWN, minute(5)), say(customers, BETO, DOWN, minute(3)), say(customers, BETO, DOWN, minute(3))]);
    await say(customers, CARLA, SLOW, minute(4));
    await say(customers, NOBODY, SLOW, minute(4));
    expect(await customers.affectedCounts([DOWN, SLOW, QUIET])).toEqual(new Map([[DOWN, 2], [SLOW, 1]]));
    expect(await customers.affectedCounts([QUIET])).toEqual(new Map());
    expect((await named(customers, [DESK])).customers).toEqual([{ id: ANA, displayName: 'Ana Pérez', companyId: NORTH, at: minute(1) }]);
  });

  it('says since when the data of each one are frozen (ADR-0191 §5)', async () => {
    const { customers, put } = await fresh();
    await put({ id: ELSEWHERE, displayName: 'Delia Paz', companyId: NORTH, knownIn: [DESK], frozenAt: minute(30) });
    for (const contactId of [ANA, ELSEWHERE]) await say(customers, contactId, DOWN, minute(1));
    expect((await named(customers, [DESK])).customers).toEqual([
      { id: ELSEWHERE, displayName: 'Delia Paz', companyId: NORTH, at: minute(1), frozenAt: minute(30) },
      { id: ANA, displayName: 'Ana Pérez', companyId: NORTH, at: minute(1) },
    ]);
  });

  it('names only those that a product of the reader knows, the last one first, a page at a time', async () => {
    const { customers } = await fresh();
    for (const [contactId, at] of [[ANA, minute(1)], [CARLA, minute(2)], [BETO, minute(1)]] as const) await say(customers, contactId, DOWN, at);
    await say(customers, ANA, SLOW, minute(9));
    const [ana, beto] = [{ id: ANA, displayName: 'Ana Pérez', companyId: NORTH, at: minute(1) }, { id: BETO, displayName: 'Beto Díaz', companyId: null, at: minute(1) }];
    expect(await named(customers, [DESK, TECH])).toEqual({ total: 2, customers: [beto, ana] });
    expect(await named(customers, [DESK])).toEqual({ total: 1, customers: [ana] });
    expect(await named(customers, [id('d9')])).toEqual({ total: 0, customers: [] });
    expect(await named(customers, [TECH], { limit: 1 })).toEqual({ total: 2, customers: [beto] });
    expect(await named(customers, [TECH], { limit: 1, after: { at: beto.at, id: beto.id } })).toEqual({ total: 2, customers: [ana] });
    expect(await named(customers, [TECH], { after: { at: ana.at, id: ana.id } })).toEqual({ total: 2, customers: [] });
  });

  it('forgets one bulletin for everybody, and nothing else they said', async () => {
    const { customers } = await fresh();
    for (const contactId of [ANA, BETO]) for (const bulletinId of [DOWN, SLOW]) await say(customers, contactId, bulletinId, minute(1));
    await customers.forgetAffected(DOWN);
    await customers.forgetAffected(QUIET);
    expect(await customers.affectedCounts([DOWN, SLOW])).toEqual(new Map([[SLOW, 2]]));
    expect((await customers.factsOf(ANA)).affectedBy).toEqual(new Set([SLOW]));
  });

  it('tells what each of those contacts said and when, the first first, and of nobody else', async () => {
    const { customers, put } = await fresh();
    await say(customers, ANA, SLOW, minute(3));
    await say(customers, CARLA, DOWN, minute(1));
    await say(customers, ANA, DOWN, minute(2));
    await say(customers, BETO, QUIET, minute(1));
    expect(await customers.saidBy([ANA, CARLA, NOBODY])).toEqual([{ bulletinId: DOWN, at: minute(1) }, { bulletinId: DOWN, at: minute(2) }, { bulletinId: SLOW, at: minute(3) }]);
    expect(await customers.saidBy([])).toEqual([]);
    await inTenant(OTHER_TENANT_ID, async () => {
      await put({ id: ELSEWHERE, displayName: 'Eva', companyId: null, knownIn: [] });
      expect(await customers.saidBy([ANA, ELSEWHERE])).toEqual([]);
    });
  });

  it('loses what somebody said with them', async () => {
    const { customers, remove } = await fresh();
    for (const contactId of [ANA, BETO]) await say(customers, contactId, DOWN, minute(1));
    await remove(ANA);
    expect(await customers.affectedCounts([DOWN])).toEqual(new Map([[DOWN, 1]]));
  });

  it('keeps the customers of each organization out of the other’s sight', async () => {
    const { customers, put } = await fresh();
    await say(customers, ANA, DOWN, minute(1));
    await inTenant(OTHER_TENANT_ID, async () => {
      await put({ id: ELSEWHERE, displayName: 'Eva', companyId: NORTH, knownIn: [DESK] });
      expect(await customers.affectedCounts([DOWN])).toEqual(new Map());
      expect((await customers.factsOf(ANA)).affectedBy).toEqual(new Set());
      await say(customers, ANA, SLOW, minute(2));
      await say(customers, ELSEWHERE, DOWN, minute(2));
      expect((await named(customers, [DESK])).customers.map((customer) => customer.id)).toEqual([ELSEWHERE]);
      await customers.forgetAffected(DOWN);
    });
    expect(await customers.affectedCounts([DOWN, SLOW])).toEqual(new Map([[DOWN, 1]]));
  });
}
