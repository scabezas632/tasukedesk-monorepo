import { expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { inTenant, OTHER_TENANT_ID, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../../shared/kernel/domain-error.js';
import type { DataRetentionRepository } from '../../../domain/data-retention.repository.js';

export interface DataRetentionStoreHarness {
  readonly store: DataRetentionRepository;
  /** The types of the events written, in order. */
  readonly events: () => Promise<string[]>;
}

const ADA = '019a0000-0000-7000-8000-0000000000f1';
const IBUILDER = '019a0000-0000-7000-8000-0000000000a1';
const ids = new FakeIdGenerator();
const ctx = (tenantId = TEST_TENANT_ID) =>
  new DefaultDomainContextFactory(new FakeClock(new Date('2027-03-10T15:00:00.000Z')), ids).create({ actor: { type: 'AGENT', tenantId, agentId: ADA, tenantAdmin: true, memberships: [], teamIds: [] } });

export function dataRetentionStoreContract(make: () => Promise<DataRetentionStoreHarness>): void {
  it('proposes one until it is saved, and keeps it whole with its events', async () => {
    const { store, events } = await make();
    const proposed = await store.current();
    expect(proposed.toSnapshot()).toMatchObject({ id: TEST_TENANT_ID, version: 0, configuredAt: null });
    proposed.configure({ ticketMonths: 12, auditMonths: 36, products: [{ productId: IBUILDER, ticketMonths: 36 }] }, 5, ctx()).unwrap();
    expect((await store.save(proposed)).isOk()).toBe(true);
    const saved = await store.current();
    expect(saved.toSnapshot()).toEqual({ ...proposed.toSnapshot(), version: 1 });
    saved.configure({ ticketMonths: 12, auditMonths: 36, products: [] }, 5, ctx()).unwrap();
    expect((await store.save(saved)).isOk()).toBe(true);
    expect((await store.current()).toSnapshot()).toEqual({ ...saved.toSnapshot(), version: 2 });
    expect(await events()).toEqual(['privacy.retention-configured', 'privacy.product-retention-configured', 'privacy.retention-configured', 'privacy.product-retention-configured']);
  });

  it('takes the first of two that save at the same time, also the first time', async () => {
    const { store, events } = await make();
    for (const months of [12, 6]) {
      const [one, other] = [await store.current(), await store.current()];
      one.configure({ ticketMonths: months, auditMonths: 36, products: [] }, 0, ctx()).unwrap();
      other.configure({ ticketMonths: months + 1, auditMonths: 36, products: [] }, 0, ctx()).unwrap();
      expect((await store.save(one)).isOk()).toBe(true);
      expect((await store.save(other)).unwrapErr()).toBeInstanceOf(ConcurrencyError);
      expect((await store.current()).terms.ticketMonths).toBe(months);
    }
    expect(await events()).toHaveLength(2);
  });

  it('is of one organization', async () => {
    const { store } = await make();
    const mine = await store.current();
    mine.configure({ ticketMonths: 12, auditMonths: 12, products: [] }, 0, ctx()).unwrap();
    expect((await store.save(mine)).isOk()).toBe(true);
    await inTenant(OTHER_TENANT_ID, async () => {
      const theirs = await store.current();
      expect(theirs.toSnapshot()).toMatchObject({ id: OTHER_TENANT_ID, version: 0, ticketMonths: 24 });
      theirs.configure({ ticketMonths: 6, auditMonths: 6, products: [] }, 0, ctx(OTHER_TENANT_ID)).unwrap();
      expect((await store.save(theirs)).isOk()).toBe(true);
    });
    expect((await store.current()).terms.ticketMonths).toBe(12);
  });
}
