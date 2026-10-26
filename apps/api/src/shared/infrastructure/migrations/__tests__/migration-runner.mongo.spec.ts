import type { Connection } from 'mongoose';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { MIGRATION_LOCK_COLLECTION, MIGRATION_LOCK_ID, MIGRATIONS_COLLECTION, MigrationDowngradeError, MigrationFailedError, MigrationLockLostError, MigrationLockTimeoutError, MigrationRunner } from '../migration-runner.js';
import type { MigrationLog, MigrationRunnerOptions } from '../migration-runner.js';
import type { Migration, MigrationDb, MigrationTarget } from '../migration.js';

class RecordingLog implements MigrationLog {
  readonly lines: string[] = [];
  log(message: string): void {
    this.lines.push(`log ${message}`);
  }
  warn(message: string): void {
    this.lines.push(`warn ${message}`);
  }
  error(message: string): void {
    this.lines.push(`error ${message}`);
  }
}

/** A migration that remembers the databases it ran on and leaves a mark in each. */
function tracked(id: string, target: MigrationTarget, runs: string[], body?: (db: MigrationDb) => Promise<void>): Migration {
  return {
    id,
    target,
    async up(db) {
      runs.push(`${id}@${db.databaseName}`);
      if (body !== undefined) await body(db);
      await db.collection('migration_marks').updateOne({ _id: id as never }, { $set: { done: true } }, { upsert: true });
    },
  };
}

describe('MigrationRunner (memory replica set)', () => {
  let database: TestDatabase;
  let shared: Connection;
  let directory: Connection;
  let own: string[];
  let clock: FakeClock;
  let log: RecordingLog;
  let runs: string[];

  const runner = (migrations: readonly Migration[], options: Partial<MigrationRunnerOptions> = {}): MigrationRunner =>
    new MigrationRunner(shared, directory, { migrations, allowDowngrade: false, appVersion: '9.9.9', clock, log, ...options });
  const recordsOf = async (name: string) => shared.useDb(name, { useCache: true }).db!.collection(MIGRATIONS_COLLECTION).find().sort({ _id: 1 }).toArray();
  const lockDoc = () => directory.db!.collection(MIGRATION_LOCK_COLLECTION).findOne({ _id: MIGRATION_LOCK_ID as never });

  beforeEach(async () => {
    database = await openTestDatabase();
    shared = database.connection;
    directory = database.directory;
    own = [`${database.dbName}_own1`, `${database.dbName}_own2`];
    // Two organizations in databases of their own (ADR-0030 §2), as the tenancy context records them in the directory, and one in the shared database.
    await directory.db!.collection('tenants').insertMany([
      { _id: 'tenant-a' as never, location: { kind: 'DATABASE', database: own[0] } },
      { _id: 'tenant-b' as never, location: { kind: 'DATABASE', database: own[1] } },
      { _id: 'tenant-c' as never, location: { kind: 'DATABASE', database: own[0] } },
      { _id: 'tenant-d' as never, location: { kind: 'SHARED' } },
    ]);
    clock = new FakeClock(new Date('2026-10-11T10:00:00.000Z'));
    log = new RecordingLog();
    runs = [];
  });

  afterEach(async () => {
    for (const name of own) await shared.useDb(name, { useCache: true }).dropDatabase();
    await database.close();
  });

  it('runs directory migrations once on the directory and organization migrations on every organization location, recording each', async () => {
    const report = await runner([tracked('2026-10-11-002-org', 'organization', runs), tracked('2026-10-11-001-dir', 'directory', runs)]).run();

    expect(runs).toEqual([
      `2026-10-11-001-dir@${directory.name}`,
      `2026-10-11-002-org@${shared.name}`,
      `2026-10-11-002-org@${own[0]}`,
      `2026-10-11-002-org@${own[1]}`,
    ]);
    expect(report.applied).toHaveLength(4);
    const record = (id: string) => ({ _id: id, appliedAt: clock.now(), durationMs: expect.any(Number) as number, appVersion: '9.9.9' });
    expect(await recordsOf(directory.name)).toEqual([record('2026-10-11-001-dir')]);
    for (const name of [shared.name, ...own]) expect(await recordsOf(name)).toEqual([record('2026-10-11-002-org')]);
    expect(await lockDoc()).toBeNull(); // released
    expect(log.lines).toContain(`log migration_applied id=2026-10-11-002-org location=DATABASE:${own[1]} durationMs=0`);
  });

  it('tells an organization migration the organizations its location holds, as the directory records them, and a directory migration none', async () => {
    const seen: string[] = [];
    const recording = (id: string, target: MigrationTarget): Migration => ({
      id,
      target,
      up(db, context) {
        seen.push(`${db.databaseName}:${[...(context?.tenantIds ?? [])].map(String).sort().join(',')}`);
        return Promise.resolve();
      },
    });
    await runner([recording('2026-10-11-001-dir', 'directory'), recording('2026-10-11-002-org', 'organization')]).run();
    expect(seen).toEqual([`${directory.name}:`, `${shared.name}:tenant-d`, `${own[0]}:tenant-a,tenant-c`, `${own[1]}:tenant-b`]);
  });

  it('applies nothing on a second run: what is recorded is done', async () => {
    const migrations = [tracked('2026-10-11-001-dir', 'directory', runs), tracked('2026-10-11-002-org', 'organization', runs)];
    await runner(migrations).run();
    const report = await runner(migrations).run();

    expect(report.applied).toEqual([]);
    expect(runs).toHaveLength(4);
    expect(log.lines.at(-1)).toBe('log migrations_up_to_date');
  });

  it('counts the migrations pending in every location without applying or locking anything (the gauge of SP-14)', async () => {
    const migrations = [tracked('2026-10-11-001-dir', 'directory', runs), tracked('2026-10-11-002-org', 'organization', runs)];
    expect(await runner(migrations).pendingCount()).toBe(4); // the directory, the shared database and two of their own
    expect(runs).toEqual([]);
    expect(await lockDoc()).toBeNull();
    await runner(migrations).run();
    expect(await runner(migrations).pendingCount()).toBe(0);
    expect(await runner([...migrations, tracked('2026-10-12-001-org', 'organization', runs)]).pendingCount()).toBe(3);
  });

  it('refuses to run when a database records a migration this build does not know (a downgrade), before applying anything anywhere', async () => {
    await shared.useDb(own[1]!, { useCache: true }).db!.collection(MIGRATIONS_COLLECTION).insertOne({ _id: '2099-01-01-001-from-the-future' as never });

    const error = await runner([tracked('2026-10-11-001-dir', 'directory', runs), tracked('2026-10-11-002-org', 'organization', runs)])
      .run()
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(MigrationDowngradeError);
    expect((error as Error).message).toContain('2099-01-01-001-from-the-future');
    expect((error as Error).message).toContain(`DATABASE:${own[1]}`);
    expect(runs).toEqual([]);
    expect(await recordsOf(directory.name)).toEqual([]);
    expect(await lockDoc()).toBeNull();
  });

  it('runs anyway with the downgrade override, warning about every unknown id', async () => {
    await directory.db!.collection(MIGRATIONS_COLLECTION).insertOne({ _id: '2099-01-01-001-from-the-future' as never });

    await runner([tracked('2026-10-11-002-org', 'organization', runs)], { allowDowngrade: true }).run();

    expect(runs).toHaveLength(3);
    expect(log.lines).toContain('warn migrations_unknown_applied location=DIRECTORY ids=2099-01-01-001-from-the-future');
  });

  it('stops at the first failure: the failed migration is not recorded, nothing after it runs, and the error carries no data', async () => {
    const failing: Migration = {
      id: '2026-10-11-003-breaks',
      target: 'organization',
      up: () => Promise.reject(Object.assign(new Error('E11000 duplicate key { email: "canary@example.test" }'), { name: 'MongoServerError', code: 11000 })),
    };
    const migrations = [tracked('2026-10-11-002-org', 'organization', runs), failing, tracked('2026-10-11-004-after', 'organization', runs)];

    const error = await runner(migrations).run().catch((e: unknown) => e);

    expect(error).toBeInstanceOf(MigrationFailedError);
    expect((error as Error).message).toBe(`Migration 2026-10-11-003-breaks failed on SHARED (MongoServerError 11000)`);
    expect((error as Error).cause).toBeUndefined();
    expect(runs).toEqual([`2026-10-11-002-org@${shared.name}`]);
    expect((await recordsOf(shared.name)).map((r) => r['_id'])).toEqual(['2026-10-11-002-org']);
    for (const name of own) expect(await recordsOf(name)).toEqual([]);
    expect(log.lines).toContain('error migration_failed id=2026-10-11-003-breaks location=SHARED error=MongoServerError errorCode=11000');
    expect(log.lines.join('\n')).not.toContain('canary');
    expect(await lockDoc()).toBeNull();
  });

  it('lets one runner migrate at a time: the second waits for the lock, then finds nothing pending', async () => {
    let started!: () => void;
    const firstStarted = new Promise<void>((resolve) => (started = resolve));
    let finish!: () => void;
    const gate = new Promise<void>((resolve) => (finish = resolve));
    const slow = tracked('2026-10-11-001-dir', 'directory', runs, async () => {
      started();
      await gate;
    });

    const first = runner([slow], { lock: { holder: 'first' } }).run();
    await firstStarted;
    const waits: number[] = [];
    const second = runner([slow], {
      lock: {
        holder: 'second',
        pollMs: 250,
        wait: async (ms) => {
          waits.push(ms);
          finish(); // the first runner may finish only once the second has been refused the lock
          await first;
        },
      },
    }).run();

    const [firstReport, secondReport] = await Promise.all([first, second]);
    expect(runs).toEqual([`2026-10-11-001-dir@${directory.name}`]);
    expect(firstReport.applied).toHaveLength(1);
    expect(secondReport.applied).toEqual([]);
    expect(waits).toEqual([250]);
    expect(log.lines).toContain('log migrations_waiting_for_lock');
    expect(await lockDoc()).toBeNull();
  });

  it('gives up after the bounded wait while another instance holds a live lease, naming no data', async () => {
    await directory.db!.collection(MIGRATION_LOCK_COLLECTION).insertOne({ _id: MIGRATION_LOCK_ID as never, holder: 'other', leaseExpiresAt: new Date(clock.now().getTime() + 3_600_000) });

    const error = await runner([tracked('2026-10-11-001-dir', 'directory', runs)], {
      lock: { maxWaitMs: 30_000, pollMs: 1000, wait: (ms) => Promise.resolve(clock.advance({ milliseconds: ms })) },
    })
      .run()
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(MigrationLockTimeoutError);
    expect(runs).toEqual([]);
    expect((await lockDoc())?.['holder']).toBe('other'); // never taken from a live holder
  });

  it('takes over the lock of an instance whose lease expired (it crashed while migrating)', async () => {
    await directory.db!.collection(MIGRATION_LOCK_COLLECTION).insertOne({ _id: MIGRATION_LOCK_ID as never, holder: 'crashed', leaseExpiresAt: new Date(clock.now().getTime() - 1) });

    await runner([tracked('2026-10-11-001-dir', 'directory', runs)]).run();

    expect(runs).toHaveLength(1);
    expect(await lockDoc()).toBeNull();
  });

  it('does not record a migration once its lock was lost (another instance took over an expired lease)', async () => {
    const stolen = tracked('2026-10-11-001-dir', 'directory', runs, async () => {
      await directory.db!.collection(MIGRATION_LOCK_COLLECTION).updateOne({ _id: MIGRATION_LOCK_ID as never }, { $set: { holder: 'thief' } });
    });

    const error = await runner([stolen]).run().catch((e: unknown) => e);

    expect(error).toBeInstanceOf(MigrationLockLostError);
    expect(await recordsOf(directory.name)).toEqual([]);
    expect((await lockDoc())?.['holder']).toBe('thief'); // the release never deletes another holder's lock
  });

  it.each([
    ['a server database', 'admin'],
    ['the shared database', 'SHARED_NAME'],
    ['the directory database', 'DIRECTORY_NAME'],
  ])('refuses an organization location that is %s, before applying anything', async (_, name) => {
    const database = name === 'SHARED_NAME' ? shared.name : name === 'DIRECTORY_NAME' ? directory.name : name;
    await directory.db!.collection('tenants').insertOne({ _id: 'tenant-x' as never, location: { kind: 'DATABASE', database } });

    await expect(runner([tracked('2026-10-11-001-dir', 'directory', runs)]).run()).rejects.toThrow(/data location/);
    expect(runs).toEqual([]);
  });
});
