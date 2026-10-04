import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../../test/support/result.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import type { DomainContext } from '../../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../../shared/kernel/domain-error.js';
import { TopicNameTakenError } from '../../../domain/topic.errors.js';
import { Topic } from '../../../domain/topic.js';
import type { TopicRepository } from '../../../domain/topic.repository.js';

export interface TopicRepositoryWorld {
  readonly repository: TopicRepository;
  reset(): Promise<void>;
}

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000bb';

/** The suite both the in-memory and the Mongo repository must pass (tdd-workflow, contract tests). */
export function topicRepositoryContract(make: () => Promise<TopicRepositoryWorld>): void {
  let world: TopicRepositoryWorld;
  let ctx: DomainContext;
  beforeEach(async () => {
    world = await make();
    await world.reset();
    ctx = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', reason: 'test' } });
  });
  const aTopic = (name = 'Facturación', productId = PRODUCT): Topic => expectOk(Topic.create({ productId, name }, ctx));
  const stored = async (topic: Topic): Promise<Topic> => (await world.repository.findById(topic.id)).unwrap();

  describe('TopicRepository contract', () => {
    it('persists and reloads every field with the version, and the archived flag', async () => {
      const topic = aTopic();
      expectOk(await world.repository.save(topic));
      expect((await stored(topic)).toSnapshot()).toEqual({ ...topic.toSnapshot(), version: 1 });
      const loaded = await stored(topic);
      expectOk(loaded.archive(ctx));
      expectOk(await world.repository.save(loaded));
      expect((await stored(topic)).toSnapshot()).toMatchObject({ archived: true, version: 2 });
    });

    it('answers None for an unknown id', async () => {
      expect((await world.repository.findById('00000000-0000-7000-8000-0000000000ff')).isNone()).toBe(true);
    });

    it('returns Err(ConcurrencyError) on a stale write and on a second creation of the same id', async () => {
      const topic = aTopic();
      expectOk(await world.repository.save(topic));
      const [a, b] = [await stored(topic), await stored(topic)];
      expectOk(a.rename('Cobros', ctx));
      expectOk(b.rename('Pagos', ctx));
      expectOk(await world.repository.save(a));
      expectErr(await world.repository.save(b), ConcurrencyError);
      expectErr(await world.repository.save(topic), ConcurrencyError); // version 0 again: "created" twice
    });

    describe('one ACTIVE topic per name and product', () => {
      it('refuses a second active topic with the name, whatever its letter case, and stores nothing of it', async () => {
        expectOk(await world.repository.save(aTopic('Facturación')));
        const second = aTopic('FACTURACIÓN');
        expectErr(await world.repository.save(second), TopicNameTakenError);
        expect((await world.repository.findById(second.id)).isNone()).toBe(true);
      });

      it('lets another product have a topic with the same name', async () => {
        expectOk(await world.repository.save(aTopic('Acceso')));
        expectOk(await world.repository.save(aTopic('Acceso', OTHER_PRODUCT)));
      });

      it('refuses a rename into the name of another active topic, keeping the old name', async () => {
        const [a, b] = [aTopic('Acceso'), aTopic('Facturación')];
        expectOk(await world.repository.save(a));
        expectOk(await world.repository.save(b));
        const renamed = await stored(b);
        expectOk(renamed.rename('acceso', ctx));
        expectErr(await world.repository.save(renamed), TopicNameTakenError);
        expect((await stored(b)).toSnapshot().name).toBe('Facturación');
      });

      it('lets a topic change the letter case of its own name', async () => {
        const topic = aTopic('Acceso');
        expectOk(await world.repository.save(topic));
        const renamed = await stored(topic);
        expectOk(renamed.rename('ACCESO', ctx));
        expectOk(await world.repository.save(renamed));
      });

      it('frees the name of an archived topic, and an archived topic never clashes', async () => {
        const old = aTopic('Acceso');
        expectOk(await world.repository.save(old));
        const archived = await stored(old);
        expectOk(archived.archive(ctx));
        expectOk(await world.repository.save(archived));
        expectOk(await world.repository.save(aTopic('Acceso'))); // the name is free again...
        expectErr(await world.repository.save(aTopic('Acceso')), TopicNameTakenError); // ...and now held by the new one
      });
    });
  });
}

export { describe };
