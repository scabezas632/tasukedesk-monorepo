import type { Connection, Model } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AUDIT_ENTRY_REPOSITORY } from '../src/audit/audit.tokens.js';
import type { AuditEntryRepository } from '../src/audit/domain/audit-entry.repository.js';
import type { UnitOfWork } from '../src/shared/application/unit-of-work.js';
import { EVENT_DISPATCHER, EVENT_HANDLER_REGISTRY } from '../src/shared/infrastructure/messaging/messaging.tokens.js';
import { RegistrySealedError } from '../src/shared/infrastructure/messaging/event-handler-registry.js';
import type { EventHandlerRegistry } from '../src/shared/infrastructure/messaging/event-handler-registry.js';
import type { InProcessEventDispatcher } from '../src/shared/infrastructure/messaging/in-process-event-dispatcher.js';
import type { InboxDoc } from '../src/shared/infrastructure/persistence/inbox.schema.js';
import type { OutboxDoc } from '../src/shared/infrastructure/persistence/outbox.schema.js';
import { MONGO_CONNECTION, UNIT_OF_WORK } from '../src/shared/infrastructure/persistence/persistence.tokens.js';
import { ConcurrencyError } from '../src/shared/kernel/domain-error.js';
import { DOMAIN_CONTEXT_FACTORY } from '../src/shared/shared.tokens.js';
import type { DomainContextFactory } from '../src/shared/kernel/domain-context.js';
import { FakeClock } from './fakes/fake-clock.js';
import { FakeIdGenerator } from './fakes/fake-id-generator.js';
import { createTestApp } from './support/app.js';
import { RecordingHandler } from './support/recording-handler.js';
import type { TestApp } from './support/app.js';
import { expectErr, expectOk } from './support/result.js';
import { COUNTER_MODEL, SAMPLE_REPOSITORY, SampleTestModule } from './support/sample/sample.module.js';
import type { CounterDoc } from './support/sample/sample.module.js';
import { EmptySampleLabelError } from './support/sample/sample.js';
import type { SampleRepository } from './support/sample/sample.repository.js';
import { CreateSamples, RenameSample } from './support/sample/sample.use-cases.js';
import { Sample } from './support/sample/sample.js';
import { TEST_TENANT_ID } from './support/tenant.js';

/**
 * The whole write path of ADR-0021 through the real AppModule over MongoDB: use case -> UnitOfWork ->
 * aggregate + outbox -> in-process dispatcher -> inbox -> audit projection and a counting handler.
 * The dispatcher loop is stopped and driven by hand (`drain`) so tests are deterministic; two tests start it
 * on purpose to prove the real wiring.
 */
/**
 * "It arrives", not "it arrives fast": a wall-clock bound shorter than a starved CI machine can take is a flaky test
 * (`vi.waitFor` defaults to 1 s). What a test proves is WHICH event delivers; the timeout only ends a hang.
 */
const ARRIVES = { timeout: 20_000, interval: 25 } as const;

describe('events end to end', () => {
  let testApp: TestApp;
  let dispatcher: InProcessEventDispatcher;
  let outbox: Model<OutboxDoc>;
  let inbox: Model<InboxDoc>;
  let counters: Model<CounterDoc>;
  let audit: AuditEntryRepository;
  let samples: SampleRepository;
  let createSamples: CreateSamples;
  let renameSample: RenameSample;
  let uow: UnitOfWork;
  let contexts: DomainContextFactory;
  let connection: Connection;
  // In the future of the real clock: MongoDB's TTL monitor (real time) never purges a session, used token or inbox row mid-test.
  const clock = new FakeClock(new Date('2036-01-01T00:00:00.000Z'));

  beforeAll(async () => {
    // The idle poll is ten minutes away: nothing in this file is ever delivered "by waiting", only by a drain, a start or a nudge.
    testApp = await createTestApp({ clock, ids: new FakeIdGenerator(), imports: [SampleTestModule], dispatcher: { idleMs: 10 * 60_000 } });
    const get = testApp.get.bind(testApp);
    dispatcher = get<InProcessEventDispatcher>(EVENT_DISPATCHER);
    await dispatcher.stop(); // driven by hand below
    // The outbox and the inbox of the shared location, where the default tenant lives: the app's own are resolved per tenant (ADR-0030 §2).
    outbox = get<Connection>(MONGO_CONNECTION).model<OutboxDoc>('Outbox');
    inbox = get<Connection>(MONGO_CONNECTION).model<InboxDoc>('Inbox');
    counters = get<Model<CounterDoc>>(COUNTER_MODEL);
    audit = get<AuditEntryRepository>(AUDIT_ENTRY_REPOSITORY);
    samples = get<SampleRepository>(SAMPLE_REPOSITORY);
    createSamples = get(CreateSamples);
    renameSample = get(RenameSample);
    uow = get<UnitOfWork>(UNIT_OF_WORK);
    contexts = get<DomainContextFactory>(DOMAIN_CONTEXT_FACTORY);
    connection = get<Connection>(MONGO_CONNECTION);
  });
  afterAll(async () => {
    await testApp.close();
  });

  beforeEach(async () => {
    await dispatcher.stop();
    await Promise.all(['samples', 'outbox', 'inbox', 'audit_entries', 'counters'].map((name) => connection.collection(name).deleteMany({})));
    clock.advance({ minutes: 1 });
  });

  const rawCounters = () => connection.collection<{ _id: string; n: unknown }>('counters');
  const counted = async (): Promise<number> => (await counters.findById('created').lean())?.n ?? 0;
  const timeline = (id: string) => audit.listByAggregate('Sample', id);

  it('commit path: aggregate, outbox row, handlers and audit entry', async () => {
    const [id] = expectOk(await createSamples.execute(['first']));
    expect(await samples.findById(id!).then((o) => o.isSome())).toBe(true);
    expect(await outbox.countDocuments({ status: 'pending' })).toBe(1);
    expect(await timeline(id!)).toEqual([]); // nothing is delivered until the dispatcher runs

    await dispatcher.drain();

    expect(await outbox.countDocuments({ status: 'published' })).toBe(1);
    expect(await timeline(id!)).toEqual([
      expect.objectContaining({
        eventType: 'sample.created',
        aggregateType: 'Sample',
        aggregateId: id,
        aggregateVersion: 1,
        actor: { type: 'SYSTEM', id: 'sample-tests' },
        occurredAt: clock.now(),
        facts: { sampleId: id }, // `label` is free text: not on the audit allowlist
      }),
    ]);
    expect(await counted()).toBe(1);
    expect(await inbox.countDocuments()).toBe(2); // one row per consumer: audit and sample-counter
  });

  it('rolls back everything when the unit of work returns Err', async () => {
    expectErr(await createSamples.execute(['saved first', '']), EmptySampleLabelError);
    expect(await outbox.countDocuments()).toBe(0);
    expect(await connection.collection('samples').countDocuments()).toBe(0);
    expect(await dispatcher.drain()).toBe(0);
    expect(await counted()).toBe(0);
  });

  it('rolls back everything when the unit of work throws, and rethrows the fault', async () => {
    const fault = new Error('crash after saving');
    await expect(
      uow.run(async () => {
        const created = Sample.create('doomed', contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'x' } }));
        await samples.save(created.unwrap());
        throw fault;
      }),
    ).rejects.toBe(fault);
    expect(await outbox.countDocuments()).toBe(0);
    expect(await connection.collection('samples').countDocuments()).toBe(0);
  });

  it('answers a concurrency conflict with Err and keeps exactly one of the two changes and events', async () => {
    const [id] = expectOk(await createSamples.execute(['base']));
    const a = (await samples.findById(id!)).unwrap();
    const b = (await samples.findById(id!)).unwrap();
    expectOk(await renameSample.execute(id!, 'from a', a));
    expectErr(await renameSample.execute(id!, 'from b', b), ConcurrencyError);
    await dispatcher.drain();

    expect((await samples.findById(id!)).unwrap().toSnapshot().label).toBe('from a');
    const entries = await timeline(id!);
    expect(entries.map((e) => [e.eventType, e.aggregateVersion])).toEqual([
      ['sample.created', 1],
      ['sample.renamed', 2],
    ]);
    expect(entries[1]?.facts).toEqual({ sampleId: id, from: 'base', to: 'from a' });
  });

  it('recovers after a crash between commit and dispatch: the next start delivers the event', async () => {
    const [id] = expectOk(await createSamples.execute(['survivor'])); // committed; the process "dies" before dispatching
    expect(await timeline(id!)).toEqual([]);

    dispatcher.start(); // the restart: the first loop iteration sweeps
    await vi.waitFor(async () => expect(await timeline(id!)).toHaveLength(1), ARRIVES);
    await dispatcher.stop();
    expect(await counted()).toBe(1);
  });

  it('delivers right after a commit without waiting for the poll interval (commit notification)', async () => {
    const timers = vi.spyOn(globalThis, 'setTimeout');
    dispatcher.start();
    // Asleep means its ten-minute timer exists: observed, not assumed from the order in which promises settle.
    await vi.waitFor(() => expect(timers.mock.calls.map((call) => call[1])).toContain(10 * 60_000), ARRIVES);
    const [id] = expectOk(await createSamples.execute(['nudged']));
    await vi.waitFor(async () => expect(await timeline(id!)).toHaveLength(1), ARRIVES); // only the nudge can wake it, however slow the machine is
    await dispatcher.stop();
    timers.mockRestore();
  });

  it('registers the audit projection before the dispatcher starts, and refuses a handler registered afterwards', () => {
    const registry = testApp.get<EventHandlerRegistry>(EVENT_HANDLER_REGISTRY);
    expect(registry.handlersFor('sample.created').map((handler) => handler.consumer)).toContain('audit');
    expect(() => registry.register(new RecordingHandler('too-late'))).toThrow(RegistrySealedError); // the app booted, so the dispatcher started
  });

  it('ignores a duplicate delivery: no second audit entry and no second effect', async () => {
    const [id] = expectOk(await createSamples.execute(['once']));
    await dispatcher.drain();
    // The relay crashed after the handlers committed but before marking the row: it is delivered again.
    const [row] = await outbox.find().lean();
    await outbox.updateOne({ _id: row!._id }, { $set: { status: 'pending', publishedAt: null } });
    expect(await dispatcher.drain()).toBe(1);

    expect(await timeline(id!)).toHaveLength(1);
    expect(await counted()).toBe(1);
    expect(await outbox.findById(row!._id).lean()).toMatchObject({ status: 'published' });
  });

  it('keeps the transaction outcome independent of a failing handler: the aggregate stays committed and the event is retried', async () => {
    const [id] = expectOk(await createSamples.execute(['resilient']));
    await rawCounters().insertOne({ _id: 'created', n: 'not a number' }); // poisons the $inc of the counter handler
    await dispatcher.drain();

    expect((await samples.findById(id!)).isSome()).toBe(true);
    expect(await outbox.findOne({ status: 'pending' }).lean()).toMatchObject({ attempts: 1, lastError: { name: 'MongoServerError' } });
    expect(await timeline(id!)).toHaveLength(1); // audit already delivered; the retry will not repeat it

    await rawCounters().deleteOne({ _id: 'created' });
    clock.advance({ minutes: 1 });
    await dispatcher.drain();
    expect(await outbox.countDocuments({ status: 'published' })).toBe(1);
    expect(await timeline(id!)).toHaveLength(1);
    expect(await counted()).toBe(1);
  });
});
