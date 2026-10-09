import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../fakes/fake-clock.js';
import { FakeIdGenerator } from '../../fakes/fake-id-generator.js';
import { DefaultDomainContextFactory } from '../../../src/shared/kernel/domain-context.js';
import type { DomainContext } from '../../../src/shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../src/shared/kernel/domain-error.js';
import { expectErr, expectOk } from '../result.js';
import type { Sample } from './sample.js';
import type { SampleRepository } from './sample.repository.js';
import { Sample as SampleAggregate } from './sample.js';
import { TEST_TENANT_ID } from '../tenant.js';

export interface SampleRepositoryWorld {
  readonly repository: SampleRepository;
  reset(): Promise<void>;
}

/** The suite both the in-memory and the Mongo repository must pass (tdd-workflow, contract tests). */
export function sampleRepositoryContract(make: () => Promise<SampleRepositoryWorld>): void {
  let world: SampleRepositoryWorld;
  let ctx: DomainContext;

  beforeEach(async () => {
    world = await make();
    await world.reset();
    ctx = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
  });

  const aSample = (label = 'first'): Sample => expectOk(SampleAggregate.create(label, ctx));

  describe('SampleRepository contract', () => {
    it('persists and reloads a sample with its version', async () => {
      const sample = aSample();
      expectOk(await world.repository.save(sample));
      const loaded = (await world.repository.findById(sample.id)).unwrap();
      expect(loaded.toSnapshot()).toEqual({ id: sample.id, version: 1, label: 'first' });
    });

    it('answers None for an unknown id and Some for a stored one', async () => {
      expect((await world.repository.findById('00000000-0000-7000-8000-0000000000ff')).isNone()).toBe(true);
      const sample = aSample();
      await world.repository.save(sample);
      expect((await world.repository.findById(sample.id)).isSome()).toBe(true);
    });

    it('bumps the version on every save', async () => {
      const sample = aSample();
      await world.repository.save(sample);
      const loaded = (await world.repository.findById(sample.id)).unwrap();
      loaded.rename('second', ctx);
      expectOk(await world.repository.save(loaded));
      expect((await world.repository.findById(sample.id)).unwrap().toSnapshot()).toMatchObject({ version: 2, label: 'second' });
    });

    it('returns Err(ConcurrencyError) on a stale write and keeps the stored state', async () => {
      const sample = aSample();
      await world.repository.save(sample);
      const a = (await world.repository.findById(sample.id)).unwrap();
      const b = (await world.repository.findById(sample.id)).unwrap();
      a.rename('from a', ctx);
      b.rename('from b', ctx);
      expectOk(await world.repository.save(a));
      expectErr(await world.repository.save(b), ConcurrencyError);
      expect((await world.repository.findById(sample.id)).unwrap().toSnapshot().label).toBe('from a');
    });

    it('lets exactly one of two concurrent writers win', async () => {
      const sample = aSample();
      await world.repository.save(sample);
      const [a, b] = (await Promise.all([world.repository.findById(sample.id), world.repository.findById(sample.id)])).map((o) => o.unwrap()) as [Sample, Sample];
      a.rename('from a', ctx);
      b.rename('from b', ctx);
      const outcomes = await Promise.all([world.repository.save(a), world.repository.save(b)]);
      expect(outcomes.filter((o) => o.isOk())).toHaveLength(1);
    });
  });
}

export { describe };
