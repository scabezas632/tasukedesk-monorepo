import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../fakes/fake-clock.js';
import { FakeIdGenerator } from '../fakes/fake-id-generator.js';
import type { EventRecorder } from '../../src/shared/application/event-recorder.js';
import { DefaultDomainContextFactory } from '../../src/shared/kernel/domain-context.js';
import type { DomainContextFactory } from '../../src/shared/kernel/domain-context.js';
import type { DomainEvent } from '../../src/shared/kernel/domain-event.js';
import { eventOf } from '../../src/shared/kernel/event-factory.js';
import type { TenantId } from '../../src/shared/kernel/tenant-id.js';
import { OTHER_TENANT_ID, TEST_TENANT_ID } from './tenant.js';

/** The event type every recorder of this suite accepts: a Mongo world registers its contract (`{ name: string }`). */
export const CONTRACT_EVENT_TYPE = 'sample.created';

export interface EventRecorderWorld {
  readonly recorder: EventRecorder;
  /** The ids of every event recorded so far, in the order they were written. */
  recordedIds(): Promise<string[]>;
  reset(): Promise<void>;
}

/** The suite both the in-memory recorder and the outbox (`AggregateWriter`) must pass (tdd-workflow, contract tests; ADR-0075). */
export function eventRecorderContract(make: () => Promise<EventRecorderWorld>): void {
  let world: EventRecorderWorld;
  let contexts: DomainContextFactory;

  beforeEach(async () => {
    world = await make();
    await world.reset();
    contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());
  });

  /** A fresh event each time, with a new id, as a retried task builds it again. */
  const fact = (name: string, tenantId: TenantId = TEST_TENANT_ID): DomainEvent =>
    eventOf(CONTRACT_EVENT_TYPE, { type: 'Thing', id: '00000000-0000-7000-8000-0000000000f1', productId: null }, { name }, contexts.create({ actor: { type: 'SYSTEM', tenantId, reason: 'test' } }));

  describe('EventRecorder contract', () => {
    it('records every event it is given, each time, when no dedupe key is given', async () => {
      const [first, second, third] = [fact('one'), fact('two'), fact('three')];
      await world.recorder.record([first, second]);
      await world.recorder.record([third]);
      expect(await world.recordedIds()).toEqual([first.id, second.id, third.id]);
    });

    it('records an event under a dedupe key once: recording another one under the same key is a quiet no-op', async () => {
      const first = fact('first attempt');
      await world.recorder.record([first], { dedupeKey: 'notice:1' });
      await expect(world.recorder.record([fact('retry')], { dedupeKey: 'notice:1' })).resolves.toBeUndefined();
      expect(await world.recordedIds()).toEqual([first.id]);
    });

    it('records the events of distinct keys, and keeps recording events without a key beside them', async () => {
      const [one, two, free, again] = [fact('one'), fact('two'), fact('free'), fact('free again')];
      await world.recorder.record([one], { dedupeKey: 'notice:1' });
      await world.recorder.record([two], { dedupeKey: 'notice:2' });
      await world.recorder.record([free]);
      await world.recorder.record([again]);
      expect(await world.recordedIds()).toEqual([one.id, two.id, free.id, again.id]);
    });

    it('keeps the keys of each tenant apart: the same key in another tenant is another fact', async () => {
      const [ours, theirs] = [fact('ours'), fact('theirs', OTHER_TENANT_ID)];
      await world.recorder.record([ours], { dedupeKey: 'notice:1' });
      await world.recorder.record([theirs], { dedupeKey: 'notice:1' });
      expect(await world.recordedIds()).toEqual([ours.id, theirs.id]);
    });

    it('refuses a dedupe key that is empty, too long, or given for other than exactly one event, before anything is written', async () => {
      await expect(world.recorder.record([fact('empty')], { dedupeKey: '' })).rejects.toThrow(RangeError);
      await expect(world.recorder.record([fact('long')], { dedupeKey: 'k'.repeat(201) })).rejects.toThrow(RangeError);
      await expect(world.recorder.record([fact('a'), fact('b')], { dedupeKey: 'notice:1' })).rejects.toThrow(RangeError);
      await expect(world.recorder.record([], { dedupeKey: 'notice:1' })).rejects.toThrow(RangeError);
      expect(await world.recordedIds()).toEqual([]);
    });
  });
}
