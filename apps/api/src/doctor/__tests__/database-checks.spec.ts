import { describe, expect, it } from 'vitest';
import type { Migration } from '../../shared/infrastructure/migrations/migration.js';
import { checkClock } from '../checks/clock.check.js';
import { checkDatabases } from '../checks/databases.check.js';
import { checkMigrations } from '../checks/migrations.check.js';
import { checkMongo } from '../checks/mongo.check.js';
import type { DoctorDatabase, MailboxCounts, MongoServerInfo, RecordedMigrations } from '../doctor-ports.js';

const serverInfo = (overrides: Partial<MongoServerInfo> = {}): MongoServerInfo => ({
  version: '8.2.1',
  replicaSetName: 'rs0',
  roundTripMs: 4,
  serverTime: new Date('2026-10-12T10:00:00.000Z'),
  localTime: new Date('2026-10-12T10:00:00.120Z'),
  atlas: false,
  ...overrides,
});

class FakeDatabase implements DoctorDatabase {
  transactionError: Error | undefined;
  infoError: Error | undefined;
  probeErrors = new Map<string, Error>();
  probed: string[] = [];
  constructor(
    private readonly info: MongoServerInfo = serverInfo(),
    private readonly names: string[] = ['tasuke_directory', 'tasuke'],
    private readonly records: RecordedMigrations[] = [],
  ) {}
  serverInfo(): Promise<MongoServerInfo> {
    return this.infoError === undefined ? Promise.resolve(this.info) : Promise.reject(this.infoError);
  }
  tryTransaction(): Promise<void> {
    return this.transactionError === undefined ? Promise.resolve() : Promise.reject(this.transactionError);
  }
  databases(): Promise<string[]> {
    return Promise.resolve(this.names);
  }
  probeWrite(database: string): Promise<void> {
    this.probed.push(database);
    const error = this.probeErrors.get(database);
    return error === undefined ? Promise.resolve() : Promise.reject(error);
  }
  recordedMigrations(): Promise<RecordedMigrations[]> {
    return Promise.resolve(this.records);
  }
  mailboxCounts(): Promise<MailboxCounts> {
    return Promise.resolve({ connected: 0, notConnected: 0, disconnected: 0, readOnly: 0, failingMessages: 0 });
  }
}

const mongoError = (name: string, code: number | string): Error => Object.assign(new Error('connection to mongodb://user:hunter2@db failed'), { name, code });

describe('the MongoDB check', () => {
  it('reports the version, the replica set and the latency once a transaction started and aborted', async () => {
    const { findings, info } = await checkMongo(new FakeDatabase());

    expect(findings).toEqual([{ check: 'mongodb', status: 'ok', code: 'MONGO_READY', facts: { version: '8.2.1', replicaSet: 'rs0', latencyMs: 4, atlas: false } }]);
    expect(info?.version).toBe('8.2.1');
  });

  it('fails a standalone server, which has no transactions', async () => {
    const { findings } = await checkMongo(new FakeDatabase(serverInfo({ replicaSetName: undefined })));

    expect(findings).toEqual([{ check: 'mongodb', status: 'fail', code: 'MONGO_NOT_REPLICA_SET', facts: { version: '8.2.1' } }]);
  });

  it('fails when the test transaction is refused, naming the error class only', async () => {
    const database = new FakeDatabase();
    database.transactionError = mongoError('MongoServerError', 20);

    const { findings } = await checkMongo(database);

    expect(findings).toEqual([{ check: 'mongodb', status: 'fail', code: 'MONGO_TRANSACTIONS_FAILED', facts: { error: 'MongoServerError 20' } }]);
  });

  it.each([
    ['a server that does not answer', mongoError('MongoServerSelectionError', 'ECONNREFUSED'), 'MONGO_UNREACHABLE'],
    ['a wrong password', mongoError('MongoServerError', 18), 'MONGO_AUTH_FAILED'],
  ])('tells %s apart, never echoing the driver message', async (_, error, code) => {
    const database = new FakeDatabase();
    database.infoError = error;

    const { findings, info } = await checkMongo(database);

    expect(findings[0]).toMatchObject({ status: 'fail', code });
    expect(JSON.stringify(findings)).not.toContain('hunter2');
    expect(info).toBeUndefined();
  });

  it('warns about a slow database next to a passing one', async () => {
    const { findings } = await checkMongo(new FakeDatabase(serverInfo({ roundTripMs: 400, atlas: true })));

    expect(findings.map((item) => [item.status, item.code])).toEqual([
      ['ok', 'MONGO_READY'],
      ['warn', 'MONGO_SLOW'],
    ]);
  });
});

describe('the clock check', () => {
  it.each([
    [120, 'ok', 'CLOCK_IN_SYNC'],
    [-2_500, 'warn', 'CLOCK_SKEW'],
    [31_000, 'fail', 'CLOCK_SKEW_SEVERE'],
  ])('a difference of %i ms with the server → %s', (offsetMs, status, code) => {
    const serverTime = new Date('2026-10-12T10:00:00.000Z');
    const findings = checkClock(serverInfo({ serverTime, localTime: new Date(serverTime.getTime() + offsetMs) }));

    expect(findings).toEqual([{ check: 'clock', status, code, facts: { skewMs: Math.abs(offsetMs) } }]);
  });
});

describe('the databases check', () => {
  it('writes, reads back and deletes a probe in every database', async () => {
    const database = new FakeDatabase(serverInfo(), ['tasuke_directory', 'tasuke', 'tasuke_acme']);

    const findings = await checkDatabases(database);

    expect(database.probed).toEqual(['tasuke_directory', 'tasuke', 'tasuke_acme']);
    expect(findings.map((item) => [item.status, item.code, item.facts?.['database']])).toEqual([
      ['ok', 'DATABASE_WRITABLE', 'tasuke_directory'],
      ['ok', 'DATABASE_WRITABLE', 'tasuke'],
      ['ok', 'DATABASE_WRITABLE', 'tasuke_acme'],
    ]);
  });

  it('names the database the user cannot write, and goes on with the others', async () => {
    const database = new FakeDatabase();
    database.probeErrors.set('tasuke_directory', mongoError('MongoServerError', 13));

    const findings = await checkDatabases(database);

    expect(findings).toEqual([
      { check: 'databases', status: 'fail', code: 'DATABASE_ACCESS_DENIED', facts: { database: 'tasuke_directory' } },
      { check: 'databases', status: 'ok', code: 'DATABASE_WRITABLE', facts: { database: 'tasuke' } },
    ]);
  });

  it('classifies any other probe failure without its message', async () => {
    const database = new FakeDatabase();
    database.probeErrors.set('tasuke', mongoError('MongoNetworkError', 'ECONNRESET'));

    const findings = await checkDatabases(database);

    expect(findings[1]).toEqual({ check: 'databases', status: 'fail', code: 'DATABASE_PROBE_FAILED', facts: { database: 'tasuke', error: 'MongoNetworkError ECONNRESET' } });
  });
});

const migration = (id: string, target: Migration['target']): Migration => ({ id, target, up: () => Promise.resolve() });
const MIGRATIONS = [migration('2026-10-11-001-directory-baseline', 'directory'), migration('2026-10-11-002-organization-baseline', 'organization')];

describe('the migrations check', () => {
  it('is up to date when every location recorded every migration of its target', () => {
    const findings = checkMigrations(
      [
        { location: 'DIRECTORY', target: 'directory', ids: ['2026-10-11-001-directory-baseline'] },
        { location: 'SHARED', target: 'organization', ids: ['2026-10-11-002-organization-baseline'] },
      ],
      { migrations: MIGRATIONS, allowDowngrade: false },
    );

    expect(findings).toEqual([{ check: 'migrations', status: 'ok', code: 'MIGRATIONS_UP_TO_DATE', facts: { applied: 2 } }]);
  });

  it('warns about pending migrations, listing them by location, and applies nothing', () => {
    const findings = checkMigrations(
      [
        { location: 'DIRECTORY', target: 'directory', ids: [] },
        { location: 'SHARED', target: 'organization', ids: [] },
      ],
      { migrations: MIGRATIONS, allowDowngrade: false },
    );

    expect(findings).toEqual([
      {
        check: 'migrations',
        status: 'warn',
        code: 'MIGRATIONS_PENDING',
        facts: { pending: 2, migrations: ['DIRECTORY: 2026-10-11-001-directory-baseline', 'SHARED: 2026-10-11-002-organization-baseline'] },
      },
    ]);
  });

  it('fails on migrations of a newer version, and only warns when the downgrade is allowed', () => {
    const records: RecordedMigrations[] = [
      { location: 'DIRECTORY', target: 'directory', ids: ['2026-10-11-001-directory-baseline', '2027-01-01-001-future'] },
      { location: 'SHARED', target: 'organization', ids: ['2026-10-11-002-organization-baseline'] },
    ];

    expect(checkMigrations(records, { migrations: MIGRATIONS, allowDowngrade: false })).toEqual([
      { check: 'migrations', status: 'fail', code: 'MIGRATIONS_FROM_NEWER_VERSION', facts: { unknown: ['DIRECTORY: 2027-01-01-001-future'] } },
    ]);
    expect(checkMigrations(records, { migrations: MIGRATIONS, allowDowngrade: true })[0]).toMatchObject({ status: 'warn', code: 'MIGRATIONS_FROM_NEWER_VERSION' });
  });
});
