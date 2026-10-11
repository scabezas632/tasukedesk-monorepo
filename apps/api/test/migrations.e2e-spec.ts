import { randomUUID } from 'node:crypto';
import mongoose from 'mongoose';
import type { Connection } from 'mongoose';
import { afterEach, describe, expect, it } from 'vitest';
import { inject } from 'vitest';
import { MIGRATIONS_COLLECTION, MigrationDowngradeError, MigrationFailedError } from '../src/shared/infrastructure/migrations/migration-runner.js';
import type { Migration } from '../src/shared/infrastructure/migrations/migration.js';
import { runMigrateCommand } from '../src/shared/infrastructure/migrations/migrate.command.js';
import { MIGRATIONS } from '../src/shared/infrastructure/migrations/registry.js';
import { createTestApp, uriFor } from './support/app.js';
import type { TestApp } from './support/app.js';

const SHIPPED = MIGRATIONS.map((migration) => ({ id: migration.id, target: migration.target }));
const idsOf = (target: Migration['target']) => SHIPPED.filter((m) => m.target === target).map((m) => m.id);

describe('data migrations at boot', () => {
  let app: TestApp | undefined;
  let raw: Connection | undefined;
  /** Databases a failed boot left behind (a test app that never started cannot drop them). */
  const leftovers: string[] = [];

  const rawConnection = async (): Promise<Connection> => (raw ??= await mongoose.createConnection(inject('mongoUri')).asPromise());
  const recordedIn = async (database: string): Promise<string[]> =>
    (await (await rawConnection()).useDb(database).db!.collection(MIGRATIONS_COLLECTION).find().sort({ _id: 1 }).toArray()).map((record) => String(record['_id']));

  /** A database for a test app that may fail to boot (and then cannot drop it): dropped after the test. */
  const freshDatabase = (): string => {
    const dbName = `e2e_${randomUUID().replaceAll('-', '')}`;
    leftovers.push(dbName, `${dbName}_directory`);
    return dbName;
  };

  afterEach(async () => {
    await app?.close();
    app = undefined;
    for (const database of leftovers.splice(0)) await (await rawConnection()).useDb(database).dropDatabase();
    await raw?.close();
    raw = undefined;
  });

  it('records the migrations of this build in the directory and in the organization database before the app serves', async () => {
    app = await createTestApp();

    expect(await recordedIn(`${app.dbName}_directory`)).toEqual(idsOf('directory'));
    expect(await recordedIn(app.dbName)).toEqual(idsOf('organization'));
  });

  it('fails the boot when a migration fails, recording nothing for it', async () => {
    const failing: Migration = { id: '2999-01-01-001-always-fails', target: 'organization', up: () => Promise.reject(new Error('boom')) };
    const dbName = freshDatabase();

    await expect(createTestApp({ dbName, migrations: { list: [...MIGRATIONS, failing] } })).rejects.toBeInstanceOf(MigrationFailedError);
    expect(await recordedIn(dbName)).toEqual(idsOf('organization')); // the earlier ones stay recorded: they are done
  });

  it('refuses to start on a database a newer version migrated, unless the downgrade is allowed', async () => {
    const dbName = freshDatabase();
    await (await rawConnection()).useDb(dbName).db!.collection(MIGRATIONS_COLLECTION).insertOne({ _id: '2999-01-01-001-from-a-newer-version' as never });

    await expect(createTestApp({ dbName })).rejects.toBeInstanceOf(MigrationDowngradeError);

    app = await createTestApp({ dbName, migrations: { config: { allowDowngrade: true } } });
    expect(await recordedIn(dbName)).toEqual([...idsOf('organization'), '2999-01-01-001-from-a-newer-version'].sort());
  });

  it('leaves the migrations to the migrate command when MIGRATIONS_AUTO_RUN is false', async () => {
    app = await createTestApp({ migrations: { config: { autoRun: false } } });
    expect(await recordedIn(app.dbName)).toEqual([]);

    const saved = { uri: process.env['MONGODB_URI'], autoRun: process.env['MIGRATIONS_AUTO_RUN'] };
    process.env['MONGODB_URI'] = uriFor(app.dbName);
    process.env['MIGRATIONS_AUTO_RUN'] = 'false'; // the command runs them anyway: running them is its whole job
    try {
      await runMigrateCommand();
    } finally {
      restoreEnv('MONGODB_URI', saved.uri);
      restoreEnv('MIGRATIONS_AUTO_RUN', saved.autoRun);
    }

    expect(await recordedIn(`${app.dbName}_directory`)).toEqual(idsOf('directory'));
    expect(await recordedIn(app.dbName)).toEqual(idsOf('organization'));
  });
});

function restoreEnv(name: string, value: string | undefined): void {
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
}
