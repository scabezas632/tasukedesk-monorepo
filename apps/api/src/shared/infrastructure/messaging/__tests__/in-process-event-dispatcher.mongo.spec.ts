import { Logger } from '@nestjs/common';
import type { Model } from 'mongoose';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { RecordingHandler } from '../../../../../test/support/recording-handler.js';
import { PermanentHandlerError } from '../../../application/permanent-handler-error.js';
import { DefaultDomainContextFactory } from '../../../kernel/domain-context.js';
import { eventOf } from '../../../kernel/event-factory.js';
import { EventSchemaRegistry } from '../../persistence/event-schema-registry.js';
import { InboxSchema } from '../../persistence/inbox.schema.js';
import type { InboxDoc } from '../../persistence/inbox.schema.js';
import { MongoInbox } from '../../persistence/mongo-inbox.js';
import { MongoTransactionRunner } from '../../persistence/mongo-transaction-runner.js';
import { OutboxMapper } from '../../persistence/outbox.mapper.js';
import { OutboxSchema } from '../../persistence/outbox.schema.js';
import type { OutboxDoc } from '../../persistence/outbox.schema.js';
import { toBinary } from '../../persistence/uuid-binary.js';
import { TenantLocationError } from '../../persistence/tenant-models.js';
import { EventHandlerRegistry, RegistrySealedError } from '../event-handler-registry.js';
import { InProcessEventDispatcher, singleOutbox } from '../in-process-event-dispatcher.js';
import type { DispatcherConfig, OutboxLocations } from '../in-process-event-dispatcher.js';
import { TenantContext } from '../../tenancy/tenant-context.js';
import { OTHER_TENANT_ID, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { EventEnvelope } from '../../../application/event-envelope.js';
import type { TenantId } from '../../../kernel/tenant-id.js';

describe('InProcessEventDispatcher', () => {
  let db: TestDatabase;
  let outbox: Model<OutboxDoc>;
  let inbox: Model<InboxDoc>;
  let mapper: OutboxMapper;
  // In the future of the real clock: MongoDB's TTL monitor (real time) never purges a session, used token or inbox row mid-test.
  const clock = new FakeClock(new Date('2036-01-01T00:00:00.000Z'));
  const ids = new FakeIdGenerator();
  const contexts = new DefaultDomainContextFactory(clock, ids);
  const ctx = contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
  const tenants = new TenantContext();
  const config: DispatcherConfig = { batchSize: 50, leaseMs: 30_000, idleMs: 20, backoffBaseMs: 1000, backoffCapMs: 60_000 };

  beforeAll(async () => {
    db = await openTestDatabase();
    outbox = db.connection.model<OutboxDoc>('Outbox', OutboxSchema);
    inbox = db.connection.model<InboxDoc>('Inbox', InboxSchema);
    await Promise.all([outbox.init(), inbox.init()]);
    const schemas = new EventSchemaRegistry();
    schemas.register('sample.created', z.object({ n: z.number() }));
    schemas.register('sample.renamed', z.object({ n: z.number() }));
    mapper = new OutboxMapper(schemas, 3);
  });
  afterAll(async () => {
    await db.close();
  });

  let registry: EventHandlerRegistry;
  let errorLog: ReturnType<typeof vi.spyOn>;
  beforeEach(async () => {
    await Promise.all([outbox.deleteMany({}), inbox.deleteMany({})]);
    clock.advance({ minutes: 10 }); // a fresh instant per test: ids and leases never collide
    registry = new EventHandlerRegistry();
    errorLog = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const makeDispatcher = (workerId = 'worker-1', overrides: Partial<DispatcherConfig> = {}) =>
    new InProcessEventDispatcher(
      singleOutbox(outbox),
      mapper,
      registry,
      new MongoInbox(new MongoTransactionRunner(db.connection), inbox, clock),
      tenants,
      clock,
      { ...config, ...overrides },
      { workerId, jitter: () => 0 },
    );

  /** Simulates a committed transaction: the outbox row exists, nobody has delivered it yet. */
  async function commitEvent(type = 'sample.created', n = 1, tenantId: TenantId = TEST_TENANT_ID): Promise<string> {
    const event = eventOf(type, { type: 'Sample', id: ids.next(), productId: null }, { n }, tenantId === TEST_TENANT_ID ? ctx : contexts.create({ actor: { type: 'SYSTEM', tenantId, reason: 'test' } }));
    await outbox.create([mapper.toDocument(event, { aggregateVersion: 1 })]);
    return event.id;
  }
  const row = (id: string) => outbox.findById(toBinary(id)).lean();
  /** What a promise that must settle did within `ms`: a hang is an answer here, not a test that times out for thirty seconds. */
  const settlesWithin = (promise: Promise<void>, ms: number): Promise<'stopped' | 'still pending'> =>
    Promise.race([promise.then(() => 'stopped' as const), new Promise<'still pending'>((resolve) => setTimeout(() => resolve('still pending'), ms))]);

  it('delivers a pending event to its handler and marks it published', async () => {
    const handler = new RecordingHandler('audit');
    registry.register(handler);
    const id = await commitEvent();

    expect(await makeDispatcher().drain()).toBe(1);

    expect(handler.ids).toEqual([id]);
    expect(await row(id)).toMatchObject({ status: 'published', attempts: 1, publishedAt: clock.now(), claimedBy: 'worker-1', leaseExpiresAt: null, lastError: null });
  });

  // ADR-0030: a handler is infrastructure too; whatever it reads or writes belongs to the tenant of the event, never to another or to none.
  it('runs every handler inside the tenant of the row it delivers, and leaves no tenant behind', async () => {
    const seen: Array<[string, TenantId]> = [];
    registry.register({ consumer: 'tenant-reader', eventTypes: '*', handle: (event: EventEnvelope) => Promise.resolve(void seen.push([event.id, tenants.current()])) });
    const first = await commitEvent('sample.created', 1, TEST_TENANT_ID);
    const second = await commitEvent('sample.created', 2, OTHER_TENANT_ID);

    await makeDispatcher().drain();

    expect(seen).toEqual([[first, TEST_TENANT_ID], [second, OTHER_TENANT_ID]]);
    expect(() => tenants.current()).toThrow(); // the dispatcher itself runs in no tenant
  });

  describe('tenant locations (ADR-0030 §2): one outbox per location, each row delivered from its tenant\'s', () => {
    let own: Model<OutboxDoc>;
    beforeAll(async () => {
      own = db.connection.useDb(`${db.dbName}_own`, { useCache: true }).model<OutboxDoc>('Outbox', OutboxSchema);
      await own.init();
    });
    afterAll(async () => {
      await own.db.dropDatabase();
    });
    beforeEach(async () => {
      await own.deleteMany({});
    });

    /** TEST_TENANT_ID lives in the shared outbox, OTHER_TENANT_ID in a database of its own. */
    const locations: OutboxLocations = {
      all: () => Promise.resolve(['SHARED', 'DATABASE:own']),
      outboxAt: (location) => Promise.resolve(location === 'SHARED' ? outbox : own),
      locationOf: (tenantId) => Promise.resolve(tenantId === OTHER_TENANT_ID ? 'DATABASE:own' : 'SHARED'),
    };
    const locatedDispatcher = (overrides: Partial<DispatcherConfig> = {}) =>
      new InProcessEventDispatcher(locations, mapper, registry, new MongoInbox(new MongoTransactionRunner(db.connection), inbox, clock), tenants, clock, { ...config, ...overrides }, { workerId: 'worker-1', jitter: () => 0 });
    async function commitIn(target: Model<OutboxDoc>, tenantId: TenantId, n = 1): Promise<string> {
      const event = eventOf('sample.created', { type: 'Sample', id: ids.next(), productId: null }, { n }, contexts.create({ actor: { type: 'SYSTEM', tenantId, reason: 'test' } }));
      await target.create([mapper.toDocument(event, { aggregateVersion: 1 })]);
      return event.id;
    }

    it('claims the rows of every location, each inside its tenant, and marks each published where it is', async () => {
      const seen: Array<[string, TenantId]> = [];
      registry.register({ consumer: 'tenant-reader', eventTypes: '*', handle: (event: EventEnvelope) => Promise.resolve(void seen.push([event.id, tenants.current()])) });
      const shared = await commitIn(outbox, TEST_TENANT_ID);
      const mine = await commitIn(own, OTHER_TENANT_ID);

      expect(await locatedDispatcher().drain()).toBe(2);

      expect(seen).toEqual([[shared, TEST_TENANT_ID], [mine, OTHER_TENANT_ID]]);
      expect((await outbox.findById(toBinary(shared)).lean())?.status).toBe('published');
      expect((await own.findById(toBinary(mine)).lean())?.status).toBe('published');
    });

    it('fails for good, without any handler, a row found outside the location of its tenant', async () => {
      const handler = new RecordingHandler('audit');
      registry.register(handler);
      const misplaced = await commitIn(own, TEST_TENANT_ID); // a shared tenant's event in another tenant's database

      await locatedDispatcher().drain();

      expect(handler.ids).toEqual([]);
      expect(await own.findById(toBinary(misplaced)).lean()).toMatchObject({ status: 'failed', lastError: { name: 'TenantIsolationError' } });
    });

    it('fails for good a row of a tenant the directory does not know', async () => {
      const handler = new RecordingHandler('audit');
      registry.register(handler);
      const unknown: OutboxLocations = { ...locations, locationOf: () => Promise.reject(new TenantLocationError('unknown tenant')) };
      const id = await commitIn(outbox, TEST_TENANT_ID);
      await new InProcessEventDispatcher(unknown, mapper, registry, new MongoInbox(new MongoTransactionRunner(db.connection), inbox, clock), tenants, clock, config, { workerId: 'w', jitter: () => 0 }).drain();
      expect(handler.ids).toEqual([]);
      expect(await outbox.findById(toBinary(id)).lean()).toMatchObject({ status: 'failed', lastError: { name: 'TenantLocationError' } });
    });

    it('keeps delivering the other locations when one cannot be reached, and logs it without naming it', async () => {
      const handler = new RecordingHandler('audit');
      registry.register(handler);
      const broken: OutboxLocations = {
        all: () => Promise.resolve(['DATABASE:broken', 'SHARED', 'DATABASE:own']),
        outboxAt: (location) => (location === 'DATABASE:broken' ? Promise.reject(new TenantLocationError('not a database of its own')) : locations.outboxAt(location)),
        locationOf: (tenantId) => locations.locationOf(tenantId),
      };
      const shared = await commitIn(outbox, TEST_TENANT_ID);
      const mine = await commitIn(own, OTHER_TENANT_ID);

      const dispatcher = new InProcessEventDispatcher(broken, mapper, registry, new MongoInbox(new MongoTransactionRunner(db.connection), inbox, clock), tenants, clock, config, { workerId: 'w', jitter: () => 0 });
      expect(await dispatcher.drain()).toBe(2);

      expect(handler.ids).toEqual([shared, mine]);
      const logged = (errorLog.mock.calls as unknown[][]).map((call) => String(call[0]));
      expect(logged).toEqual([expect.stringMatching(/^outbox_location_failed error=TenantLocationError/)]);
      expect(logged.join(' ')).not.toContain('broken');
    });

    it('counts the rows a location delivered before it failed mid-drain, and still serves the others', async () => {
      const handler = new RecordingHandler('audit');
      registry.register(handler);
      const delivered = [await commitIn(own, OTHER_TENANT_ID, 1), await commitIn(own, OTHER_TENANT_ID, 2)];
      const stranded = await commitIn(own, OTHER_TENANT_ID, 3);
      const shared = await commitIn(outbox, TEST_TENANT_ID);
      // The database of its own goes away after two claims: its third claim fails, as an unreachable database would.
      let claims = 0;
      const lost = Object.assign(new Error('connection lost'), { name: 'MongoNetworkError' });
      const flaky = new Proxy(own, {
        get(target, key, receiver) {
          if (key !== 'findOneAndUpdate') return Reflect.get(target, key, receiver) as unknown;
          return (filter: Record<string, unknown>, ...rest: unknown[]) => {
            if ('$or' in filter && (claims += 1) > 2) return { exec: () => Promise.reject(lost) };
            return (target.findOneAndUpdate as (...args: unknown[]) => unknown).call(target, filter, ...rest);
          };
        },
      });
      const failing: OutboxLocations = {
        all: () => Promise.resolve(['DATABASE:own', 'SHARED']),
        outboxAt: (location) => Promise.resolve(location === 'SHARED' ? outbox : flaky),
        locationOf: (tenantId) => locations.locationOf(tenantId),
      };

      const dispatcher = new InProcessEventDispatcher(failing, mapper, registry, new MongoInbox(new MongoTransactionRunner(db.connection), inbox, clock), tenants, clock, config, { workerId: 'w', jitter: () => 0 });
      expect(await dispatcher.drain()).toBe(3);

      expect(handler.ids).toEqual([...delivered, shared]);
      expect((await own.findById(toBinary(stranded)).lean())?.status).toBe('pending');
      const logged = (errorLog.mock.calls as unknown[][]).map((call) => String(call[0]));
      expect(logged).toEqual(['outbox_location_failed error=MongoNetworkError']);
    });

    it('gives every location its own batch per drain, so a busy shared location never starves a database of its own', async () => {
      const handler = new RecordingHandler('audit');
      registry.register(handler);
      for (let n = 0; n < 3; n += 1) await commitIn(outbox, TEST_TENANT_ID, n);
      const mine = await commitIn(own, OTHER_TENANT_ID);

      expect(await locatedDispatcher({ batchSize: 2 }).drain()).toBe(3);

      expect(handler.ids).toContain(mine);
      expect(await outbox.countDocuments({ status: 'pending' })).toBe(1);
    });
  });

  it('only calls handlers that react to the event type, and marks an event nobody handles as published', async () => {
    const wildcard = new RecordingHandler('audit', '*');
    const renames = new RecordingHandler('renames', ['sample.renamed']);
    registry.register(wildcard);
    registry.register(renames);
    const created = await commitEvent('sample.created');
    const renamed = await commitEvent('sample.renamed');

    await makeDispatcher().drain();

    expect(wildcard.ids).toEqual([created, renamed]);
    expect(renames.ids).toEqual([renamed]);

    const lonely = new EventHandlerRegistry();
    const dispatcher = new InProcessEventDispatcher(singleOutbox(outbox), mapper, lonely, new MongoInbox(new MongoTransactionRunner(db.connection), inbox, clock), tenants, clock, config, { workerId: 'w', jitter: () => 0 });
    const orphan = await commitEvent();
    await dispatcher.drain();
    expect((await row(orphan))?.status).toBe('published');
  });

  it('delivers in creation order', async () => {
    const handler = new RecordingHandler('audit');
    registry.register(handler);
    const first = await commitEvent();
    const second = await commitEvent();
    const third = await commitEvent();
    await makeDispatcher().drain();
    expect(handler.ids).toEqual([first, second, third]);
  });

  it('works through the backlog in batches', async () => {
    registry.register(new RecordingHandler('audit'));
    await commitEvent();
    await commitEvent();
    await commitEvent();
    const dispatcher = makeDispatcher('w', { batchSize: 2 });
    expect(await dispatcher.drain()).toBe(2);
    expect(await dispatcher.drain()).toBe(1);
    expect(await dispatcher.drain()).toBe(0);
  });

  describe('failures', () => {
    it('returns the event to pending with exponential backoff and a sanitized error', async () => {
      const handler = new RecordingHandler('audit');
      handler.failWith = Object.assign(new Error('E11000 dup key { email: "canary@example.test" }'), { code: 11000 });
      registry.register(handler);
      const id = await commitEvent();

      await makeDispatcher().drain();

      const failed = await row(id);
      expect(failed).toMatchObject({ status: 'pending', attempts: 1, claimedBy: null, leaseExpiresAt: null, lastError: { name: 'Error', code: 11000 } });
      expect(failed?.nextAttemptAt).toEqual(new Date(clock.now().getTime() + 1000)); // base * 2^0
      expect(JSON.stringify(failed)).not.toContain('canary');
      expect(JSON.stringify(errorLog.mock.calls)).not.toContain('canary');
    });

    it('does not retry before nextAttemptAt, then retries and succeeds', async () => {
      const handler = new RecordingHandler('audit');
      handler.failWith = new Error('transient');
      registry.register(handler);
      const id = await commitEvent();
      const dispatcher = makeDispatcher();
      await dispatcher.drain();

      expect(await dispatcher.drain()).toBe(0); // still backing off
      clock.advance({ seconds: 1 });
      handler.failWith = undefined;
      expect(await dispatcher.drain()).toBe(1);
      expect(handler.ids).toEqual([id]);
      expect(await row(id)).toMatchObject({ status: 'published', attempts: 2, lastError: null });
    });

    it('doubles the delay on every attempt and caps it', async () => {
      const handler = new RecordingHandler('audit');
      handler.failWith = new Error('transient');
      registry.register(handler);
      const id = await commitEvent();
      const dispatcher = makeDispatcher('w', { backoffCapMs: 1500 });
      await dispatcher.drain();
      clock.advance({ seconds: 1 });
      await dispatcher.drain();
      expect((await row(id))?.nextAttemptAt).toEqual(new Date(clock.now().getTime() + 1500)); // 2000 capped to 1500
    });

    it('marks the event failed at maxAttempts and never retries it', async () => {
      const handler = new RecordingHandler('audit');
      handler.failWith = new Error('permanent');
      registry.register(handler);
      const id = await commitEvent(); // maxAttempts is 3
      const dispatcher = makeDispatcher();
      for (let attempt = 0; attempt < 3; attempt += 1) {
        await dispatcher.drain();
        clock.advance({ minutes: 5 });
      }
      expect(await row(id)).toMatchObject({ status: 'failed', attempts: 3, lastError: { name: 'Error' }, leaseExpiresAt: null });
      expect(await dispatcher.drain()).toBe(0);
      expect(errorLog).toHaveBeenCalledWith(expect.stringContaining('outbox_event_failed'));
    });

    it('fails at once an event whose handler says the failure is permanent, without burning the retries', async () => {
      const handler = new RecordingHandler('audit');
      handler.failWith = new PermanentHandlerError('rejected by storage', 121);
      registry.register(handler);
      const id = await commitEvent();
      const dispatcher = makeDispatcher();
      await dispatcher.drain();
      expect(await row(id)).toMatchObject({ status: 'failed', attempts: 1, lastError: { name: 'PermanentHandlerError', code: 121 }, leaseExpiresAt: null });
      expect(await dispatcher.drain()).toBe(0);
      expect(errorLog).toHaveBeenCalledWith(expect.stringContaining('outbox_event_failed'));
    });

    it('does not repeat the effect of a handler that already succeeded when another handler fails', async () => {
      const audit = new RecordingHandler('audit');
      const flaky = new RecordingHandler('flaky');
      flaky.failWith = new Error('transient');
      registry.register(audit);
      registry.register(flaky);
      const id = await commitEvent();
      const dispatcher = makeDispatcher();
      await dispatcher.drain();
      clock.advance({ seconds: 1 });
      flaky.failWith = undefined;
      await dispatcher.drain();
      expect(audit.ids).toEqual([id]); // delivered once: the inbox ignored the redelivery
      expect(flaky.ids).toEqual([id]);
      expect((await row(id))?.status).toBe('published');
    });
  });

  describe('poison rows', () => {
    /** A row written behind the application's back: it can no longer become an envelope. */
    async function insertRaw(patch: Record<string, unknown>): Promise<string> {
      const event = eventOf('sample.created', { type: 'Sample', id: ids.next(), productId: null }, { n: 1 }, ctx);
      await db.connection.collection('outbox').insertOne({ ...mapper.toDocument(event, { aggregateVersion: 1 }), ...patch } as never);
      return event.id;
    }

    it.each([
      ['an aggregate id that is not a UUID', { aggregateId: 'canary@example.test' }, 'TypeError'],
      ['an event type without a payload contract', { type: 'sample.unknown' }, 'UnregisteredEventTypeError'],
      ['an event type that is not a plain identifier', { type: 'canary@example.test' }, 'UnregisteredEventTypeError'],
      ['a payload that breaks its contract', { payload: { n: 'canary@example.test' } }, 'InvalidEventPayloadError'],
    ])('marks a row with %s failed at once, safely, and keeps dispatching the others', async (_, patch, errorName) => {
      const handler = new RecordingHandler('audit');
      registry.register(handler);
      const before = await commitEvent();
      const poison = await insertRaw(patch);
      const after = await commitEvent();

      expect(await makeDispatcher().drain()).toBe(3);

      expect(handler.ids).toEqual([before, after]);
      expect(await row(poison)).toMatchObject({ status: 'failed', attempts: 1, lastError: { name: errorName }, leaseExpiresAt: null });
      expect(JSON.stringify(await row(poison))).not.toContain('"message"');
      expect(JSON.stringify(errorLog.mock.calls)).not.toContain('canary');
      expect(errorLog).toHaveBeenCalledWith(expect.stringContaining('outbox_event_failed'));
    });
  });

  describe('crash recovery (the sweeper)', () => {
    it('delivers events committed while no dispatcher was running, as soon as one starts', async () => {
      const handler = new RecordingHandler('audit');
      registry.register(handler);
      const id = await commitEvent(); // the process died after commit and before dispatch
      await makeDispatcher('after-restart').drain();
      expect(handler.ids).toEqual([id]);
    });

    it('absorbs a crash after the handler ran but before the event was marked published', async () => {
      const handler = new RecordingHandler('audit');
      registry.register(handler);
      const id = await commitEvent();
      await makeDispatcher().drain();
      // Simulate the lost update: the row is still pending although the handler already committed its inbox row.
      await outbox.updateOne({ _id: toBinary(id) }, { $set: { status: 'pending', publishedAt: null } });
      await makeDispatcher('after-restart').drain();
      expect(handler.ids).toEqual([id]); // not twice
      expect((await row(id))?.status).toBe('published');
    });

    it('reclaims an event whose claiming worker died once its lease expired, and not before', async () => {
      const handler = new RecordingHandler('audit');
      registry.register(handler);
      const id = await commitEvent();
      await outbox.updateOne(
        { _id: toBinary(id) },
        { $set: { status: 'claimed', claimedBy: 'dead-worker', attempts: 1, leaseExpiresAt: new Date(clock.now().getTime() + 30_000) } },
      );
      const dispatcher = makeDispatcher('survivor');
      expect(await dispatcher.drain()).toBe(0); // the lease is still valid
      clock.advance({ seconds: 31 });
      expect(await dispatcher.drain()).toBe(1);
      expect(handler.ids).toEqual([id]);
      expect(await row(id)).toMatchObject({ status: 'published', claimedBy: 'survivor', attempts: 2 });
    });

    it('fails a reclaimed event that already used all its attempts instead of running its handler again (crash loop)', async () => {
      const handler = new RecordingHandler('audit');
      registry.register(handler);
      const id = await commitEvent(); // maxAttempts is 3
      await outbox.updateOne(
        { _id: toBinary(id) },
        { $set: { status: 'claimed', claimedBy: 'crashing-worker', attempts: 3, leaseExpiresAt: new Date(clock.now().getTime() - 1) } },
      );
      const dispatcher = makeDispatcher('survivor');
      expect(await dispatcher.drain()).toBe(0);
      expect(handler.ids).toEqual([]);
      expect(await row(id)).toMatchObject({
        status: 'failed',
        attempts: 3,
        leaseExpiresAt: null,
        lastError: { name: 'LeaseExpired', code: 'MAX_ATTEMPTS_EXHAUSTED' },
      });
      expect(errorLog).toHaveBeenCalledWith(expect.stringContaining('outbox_event_failed'));
      expect(await dispatcher.drain()).toBe(0);
    });

    it('lets a slow but live worker publish the row that a sweeper already failed for an expired last-attempt lease', async () => {
      const id = await commitEvent(); // maxAttempts is 3
      await outbox.updateOne({ _id: toBinary(id) }, { $set: { attempts: 2 } });
      const sweeper = makeDispatcher('sweeper');
      const slow = new RecordingHandler('audit');
      registry.register({
        consumer: 'audit',
        eventTypes: '*',
        handle: async (event) => {
          clock.advance({ seconds: 31 }); // the lease expires while this handler still runs
          await sweeper.drain(); // another replica fails the row: attempts are used up
          expect(await row(id)).toMatchObject({ status: 'failed' });
          await slow.handle(event);
        },
      });
      await makeDispatcher('slow-worker').drain();
      expect(slow.ids).toEqual([id]);
      expect(await row(id)).toMatchObject({ status: 'published', claimedBy: 'slow-worker', attempts: 3, lastError: null });
    });

    it('does not let a worker that lost its claim to a newer attempt overwrite the row', async () => {
      const id = await commitEvent();
      const first = makeDispatcher('first');
      const second = makeDispatcher('second');
      const handler = new RecordingHandler('audit');
      let reclaimed = false;
      registry.register({
        consumer: 'audit',
        eventTypes: '*',
        handle: async (event) => {
          if (!reclaimed) {
            reclaimed = true;
            clock.advance({ seconds: 31 });
            await second.drain(); // reclaims (attempt 2) and publishes
          }
          await handler.handle(event);
        },
      });
      await first.drain();
      expect(await row(id)).toMatchObject({ status: 'published', claimedBy: 'second', attempts: 2 });
    });

    // Raw driver write: it must not join the transaction the handler runs in (a throw would roll it back).
    const reclaimAsAttempt2 = (id: string, lease: Date) =>
      db.connection
        .getClient()
        .db(db.dbName)
        .collection(outbox.collection.name)
        .updateOne({ _id: toBinary(id) }, { $set: { claimedBy: 'same-worker', attempts: 2, leaseExpiresAt: lease } });

    // The next two tests fix the worker id and change only the attempt number, so they fail if the `attempts`
    // part of the claim filter is removed (the worker id alone would still match).
    it('does not let a stale attempt of the SAME worker publish a row that a newer attempt holds', async () => {
      const id = await commitEvent();
      const lease = new Date(clock.now().getTime() + 30_000);
      registry.register({
        consumer: 'audit',
        eventTypes: '*',
        // While attempt 1 runs, the row is reclaimed as attempt 2 by the same worker id (a restarted process).
        handle: async () => {
          await reclaimAsAttempt2(id, lease);
        },
      });
      await makeDispatcher('same-worker').drain();
      expect(await row(id)).toMatchObject({ status: 'claimed', claimedBy: 'same-worker', attempts: 2, publishedAt: null });
    });

    it('does not let a stale attempt of the SAME worker fail or reschedule a row that a newer attempt holds', async () => {
      const id = await commitEvent();
      const lease = new Date(clock.now().getTime() + 30_000);
      registry.register({
        consumer: 'audit',
        eventTypes: '*',
        handle: async () => {
          await reclaimAsAttempt2(id, lease);
          throw new Error('stale attempt failed');
        },
      });
      await makeDispatcher('same-worker').drain();
      expect(await row(id)).toMatchObject({ status: 'claimed', claimedBy: 'same-worker', attempts: 2, lastError: null });
    });

    it('still reclaims an expired lease on the last allowed attempt', async () => {
      const handler = new RecordingHandler('audit');
      registry.register(handler);
      const id = await commitEvent();
      await outbox.updateOne(
        { _id: toBinary(id) },
        { $set: { status: 'claimed', claimedBy: 'dead-worker', attempts: 2, leaseExpiresAt: new Date(clock.now().getTime() - 1) } },
      );
      expect(await makeDispatcher('survivor').drain()).toBe(1);
      expect(await row(id)).toMatchObject({ status: 'published', attempts: 3 });
    });

    it('never delivers twice when two dispatchers drain concurrently', async () => {
      const handler = new RecordingHandler('audit');
      registry.register(handler);
      const created = await Promise.all(Array.from({ length: 10 }, () => commitEvent()));
      await Promise.all([makeDispatcher('a').drain(), makeDispatcher('b').drain()]);
      expect([...handler.ids].sort()).toEqual([...created].sort());
      expect(await outbox.countDocuments({ status: 'published' })).toBe(10);
    });
  });

  describe('lifecycle', () => {
    it('delivers committed events from the loop after a nudge, and stops cleanly', async () => {
      const handler = new RecordingHandler('audit');
      registry.register(handler);
      const dispatcher = makeDispatcher();
      dispatcher.start();
      const id = await commitEvent();
      dispatcher.nudge();
      await vi.waitFor(() => expect(handler.ids).toEqual([id]));
      await dispatcher.stop();
      const after = await commitEvent();
      dispatcher.nudge();
      await dispatcher.drain(); // a stopped loop does nothing by itself; draining by hand still works
      expect(handler.ids).toEqual([id, after]);
    });

    // The e2e suites park the idle poll ten minutes away and rely on `stop()` to cut that sleep short when the app
    // closes. Without this test a lost wake-up would show up as a hook that hangs, not as a failing assertion.
    it('stops at once while idle: the sleep between polls is interrupted, not waited out', async () => {
      const timers = vi.spyOn(globalThis, 'setTimeout');
      const dispatcher = makeDispatcher('w', { idleMs: 10 * 60_000 });
      dispatcher.start();
      // The loop is asleep when its ten-minute timer exists: observed, not assumed from the order in which promises settle.
      await vi.waitFor(() => expect(timers.mock.calls.map((call) => call[1])).toContain(10 * 60_000));
      const outcome = await Promise.race([dispatcher.stop().then(() => 'stopped'), new Promise<string>((resolve) => setTimeout(() => resolve('still asleep'), 2000))]);
      expect(outcome).toBe('stopped');
    });

    // `stop()` waits for the batch in flight and the lifecycle may start the dispatcher again right away. A flag that goes
    // false and true again would let the loop that is still winding down carry on next to the new one: two loops, one
    // poll at a time per loop, and a single wake-up slot that two sleepers fight over.
    it('runs ONE loop when start() follows stop() before the old loop has ended', async () => {
      const handler = new RecordingHandler('audit');
      registry.register(handler);
      const timers = vi.spyOn(globalThis, 'setTimeout');
      const dispatcher = makeDispatcher('w', { idleMs: 60_000 });
      const realDrain = dispatcher.drain.bind(dispatcher);
      let inFlight = 0;
      let mostInFlight = 0;
      vi.spyOn(dispatcher, 'drain').mockImplementation(async () => {
        inFlight += 1;
        mostInFlight = Math.max(mostInFlight, inFlight);
        try {
          return await realDrain();
        } finally {
          inFlight -= 1;
        }
      });
      dispatcher.start();
      await vi.waitFor(() => expect(timers.mock.calls.map((call) => call[1])).toContain(60_000)); // asleep between polls
      const stopping = dispatcher.stop();
      dispatcher.start(); // before the old loop has even left its sleep
      expect(await settlesWithin(stopping, 3000)).toBe('stopped'); // the old loop ends: it never resumes because the flag is true again
      const id = await commitEvent();
      dispatcher.nudge();
      await vi.waitFor(() => expect(handler.ids).toEqual([id]), { timeout: 3000 });
      await dispatcher.stop();
      expect(mostInFlight).toBe(1); // two loops would have polled side by side
      expect(handler.ids).toEqual([id]); // and delivered once
    });

    it('can be stopped again after a restart: the loop of the second start is the one stop() waits for', async () => {
      const dispatcher = makeDispatcher('w', { idleMs: 10 * 60_000 });
      dispatcher.start();
      const first = dispatcher.stop();
      dispatcher.start();
      expect(await settlesWithin(first, 3000)).toBe('stopped');
      expect(await settlesWithin(dispatcher.stop(), 3000)).toBe('stopped');
    });

    it('does not lose a commit notification that arrives while a poll is still in progress', async () => {
      const handler = new RecordingHandler('audit');
      registry.register(handler);
      const dispatcher = makeDispatcher('w', { idleMs: 60_000 }); // only a notification can wake the loop in time
      const realDrain = dispatcher.drain.bind(dispatcher);
      let late = '';
      // The commit lands after the poll found nothing and before the loop went to sleep.
      vi.spyOn(dispatcher, 'drain').mockImplementationOnce(async () => {
        const handled = await realDrain();
        late = await commitEvent();
        dispatcher.nudge();
        return handled;
      });
      dispatcher.start();
      await vi.waitFor(() => expect(handler.ids).toEqual([late]), { timeout: 3000 });
      await dispatcher.stop();
    });

    it('seals the handler registry on start: a handler registered afterwards would miss events and is refused', async () => {
      const dispatcher = makeDispatcher();
      dispatcher.start();
      try {
        expect(() => registry.register(new RecordingHandler('late'))).toThrow(RegistrySealedError);
      } finally {
        await dispatcher.stop();
      }
    });

    it('sweeps on start without any nudge', async () => {
      const handler = new RecordingHandler('audit');
      registry.register(handler);
      const id = await commitEvent();
      const dispatcher = makeDispatcher();
      dispatcher.start();
      await vi.waitFor(() => expect(handler.ids).toEqual([id]));
      await dispatcher.stop();
    });

    it('survives a failing tick and keeps polling', async () => {
      const handler = new RecordingHandler('audit');
      registry.register(handler);
      const dispatcher = makeDispatcher();
      const drain = vi.spyOn(dispatcher, 'drain').mockRejectedValueOnce(new Error('mongo down'));
      dispatcher.start();
      const id = await commitEvent();
      await vi.waitFor(() => expect(handler.ids).toEqual([id]));
      await dispatcher.stop();
      expect(drain).toHaveBeenCalledTimes(Math.max(2, drain.mock.calls.length));
    });
  });
});
