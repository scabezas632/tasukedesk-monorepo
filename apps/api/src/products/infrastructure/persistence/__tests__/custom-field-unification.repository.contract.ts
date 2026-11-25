import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../../test/support/result.js';
import { contextOfCurrentTenant, inTenant, OTHER_TENANT_ID, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import type { DomainContext } from '../../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../../shared/kernel/domain-error.js';
import { CustomFieldUnification } from '../../../domain/custom-field-unification.js';
import type { CustomFieldUnificationRepository } from '../../../domain/custom-field-unification.repository.js';

export interface CustomFieldUnificationRepositoryWorld {
  readonly repository: CustomFieldUnificationRepository;
  reset(): Promise<void>;
}

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const LOCAL = '00000000-0000-7000-8000-00000000fa01';
const OTHER_LOCAL = '00000000-0000-7000-8000-00000000fa02';
const ORG = '00000000-0000-7000-8000-00000000fb01';

/** The suite both the in-memory and the Mongo repository must pass. */
export function customFieldUnificationRepositoryContract(make: () => Promise<CustomFieldUnificationRepositoryWorld>): void {
  let world: CustomFieldUnificationRepositoryWorld;
  let ctx: () => DomainContext;
  beforeEach(async () => {
    world = await make();
    await world.reset();
    const contexts = new DefaultDomainContextFactory(new FakeClock(new Date('2026-11-24T10:00:00.000Z')), new FakeIdGenerator());
    ctx = () => contextOfCurrentTenant(contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } }));
  });
  const started = (localFieldId = LOCAL): CustomFieldUnification => CustomFieldUnification.start({ productId: PRODUCT, localFieldId, organizationFieldId: ORG, key: 'plan', tickets: 7 }, ctx());

  describe('CustomFieldUnificationRepository contract', () => {
    it('persists and reloads a unification with its progress and version, finding it by id in any letter case', async () => {
      const unification = started();
      expectOk(await world.repository.save(unification));
      const stored = (await world.repository.findById(unification.id.toUpperCase())).unwrap();
      stored.recordTickets(5);
      stored.recordSwitch({ topicRules: 1, conditions: 2, automationRules: 3 });
      expectOk(await world.repository.save(stored));
      expect((await world.repository.findById(unification.id)).unwrap().toSnapshot()).toEqual({ ...stored.toSnapshot(), version: 2 });
      expect((await world.repository.findById('not-an-id')).isNone()).toBe(true);
    });

    it('persists a failure: its reason while it undoes the tickets, then FAILED with its time, which no longer counts as running', async () => {
      const unification = started();
      unification.recordTickets(3);
      unification.fail('OPTIONS');
      expectOk(await world.repository.save(unification));
      expect((await world.repository.findById(unification.id)).unwrap().toSnapshot()).toMatchObject({ status: 'RUNNING', step: 'REVERT', failureReason: 'OPTIONS', failedAt: null });
      const stored = (await world.repository.findById(unification.id)).unwrap();
      stored.finishFailure(ctx());
      expectOk(await world.repository.save(stored));
      expect((await world.repository.findById(unification.id)).unwrap().toSnapshot()).toEqual({ ...stored.toSnapshot(), version: 2 });
      expect((await world.repository.findRunningOf(LOCAL)).isNone()).toBe(true);
      expectOk(await world.repository.save(started())); // the field may be unified again
    });

    it('returns Err(ConcurrencyError) on a stale write', async () => {
      const unification = started();
      expectOk(await world.repository.save(unification));
      const a = (await world.repository.findById(unification.id)).unwrap();
      const b = (await world.repository.findById(unification.id)).unwrap();
      a.recordTickets(1);
      expectOk(await world.repository.save(a));
      b.recordTickets(1);
      expectErr(await world.repository.save(b), ConcurrencyError);
    });

    it('finds the running unification of a field, never a completed one', async () => {
      const running = started();
      const done = started(OTHER_LOCAL);
      done.recordSwitch({ topicRules: 0, conditions: 0, automationRules: 0 });
      done.complete(ctx());
      for (const u of [running, done]) expectOk(await world.repository.save(u));
      expect((await world.repository.findRunningOf(LOCAL.toUpperCase())).unwrap().id).toBe(running.id);
      expect((await world.repository.findRunningOf(OTHER_LOCAL)).isNone()).toBe(true);
    });

    it('keeps at most one running unification per field: a second one is refused as a conflict, writing nothing, and one after a completed one is stored', async () => {
      const first = started();
      expectOk(await world.repository.save(first));
      const second = started();
      expectErr(await world.repository.save(second), ConcurrencyError);
      expect((await world.repository.findById(second.id)).isNone()).toBe(true);
      expect((await world.repository.findRunningOf(LOCAL)).unwrap().id).toBe(first.id);
      const done = (await world.repository.findById(first.id)).unwrap();
      done.recordSwitch({ topicRules: 0, conditions: 0, automationRules: 0 });
      done.complete(ctx());
      expectOk(await world.repository.save(done));
      const third = started();
      expectOk(await world.repository.save(third));
      expect((await world.repository.findRunningOf(LOCAL)).unwrap().id).toBe(third.id);
    });

    it('lists the unifications into an organization field newest first', async () => {
      const first = started();
      const second = started(OTHER_LOCAL);
      for (const u of [first, second]) expectOk(await world.repository.save(u));
      expect((await world.repository.listInto(ORG)).map((u) => u.id)).toEqual([second.id, first.id]);
      expect(await world.repository.listInto('00000000-0000-7000-8000-00000000fb09')).toEqual([]);
    });

    it('never reads or writes a unification of another tenant (ADR-0030)', async () => {
      const unification = started();
      expectOk(await world.repository.save(unification));
      expect((await inTenant(OTHER_TENANT_ID, () => world.repository.findById(unification.id))).isNone()).toBe(true);
      expect(await inTenant(OTHER_TENANT_ID, () => world.repository.listInto(ORG))).toEqual([]);
      expect((await inTenant(OTHER_TENANT_ID, () => world.repository.findRunningOf(LOCAL))).isNone()).toBe(true);
    });
  });
}

export { describe };
