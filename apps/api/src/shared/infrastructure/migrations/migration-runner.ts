import type { Connection } from 'mongoose';
import type { Clock } from '../../kernel/clock.js';
import { isTenantDatabaseName } from '../../kernel/tenant-database.js';
import { DIRECTORY_COLLECTIONS } from '../directory/directory.schema.js';
import { databaseLocationsIn } from '../directory/mongo-global-directory.js';
import { TenantLocationError } from '../persistence/tenant-models.js';
import { classifyError, describeError } from '../safe-error-code.js';
import { MigrationLock, migrationLockOptions } from './migration-lock.js';
import type { MigrationLockOptions } from './migration-lock.js';
import { orderedMigrations, pendingMigrations, unknownAppliedIds } from './migration.js';
import type { Migration, MigrationDb, MigrationTarget } from './migration.js';

export { MIGRATION_LOCK_COLLECTION, MIGRATION_LOCK_ID, MigrationLockLostError, MigrationLockTimeoutError } from './migration-lock.js';
export type { MigrationLockOptions } from './migration-lock.js';

/** In every migrated database: one document per applied migration (`_id` = its id), with when, how long and which version applied it. */
export const MIGRATIONS_COLLECTION = 'migrations';

interface MigrationRecord {
  _id: string;
  appliedAt: Date;
  durationMs: number;
  appVersion?: string;
}

/** The logger the runner writes constant event lines to (`migration_applied id=… location=…`): ids, locations and durations only. */
export interface MigrationLog {
  log(message: string): void;
  warn(message: string): void;
  error(message: string): void;
}

export interface MigrationRunnerOptions {
  readonly migrations: readonly Migration[];
  readonly allowDowngrade: boolean;
  readonly appVersion?: string;
  readonly clock: Clock;
  readonly log: MigrationLog;
  readonly lock?: Partial<MigrationLockOptions>;
}

/** A database records migrations this build does not know: a newer version ran on it. */
export class MigrationDowngradeError extends Error {
  constructor(unknown: ReadonlyArray<{ readonly location: string; readonly ids: readonly string[] }>) {
    const list = unknown.map(({ location, ids }) => `${location}: ${ids.join(', ')}`).join('; ');
    super(`The database records migrations this version does not know (a newer version ran): ${list}. Restore the backup taken before the upgrade, or set MIGRATIONS_ALLOW_DOWNGRADE=true`);
    this.name = 'MigrationDowngradeError';
  }
}

/** A migration threw. Its message and cause are dropped on purpose: a driver error can echo document values (golden rule 7). */
export class MigrationFailedError extends Error {
  constructor(id: string, location: string, error: unknown) {
    const { name, code } = classifyError(error);
    super(`Migration ${id} failed on ${location} (${name}${code === undefined ? '' : ` ${code}`})`);
    this.name = 'MigrationFailedError';
  }
}

/** One database a migration target covers, with the label the logs and errors name it by. */
interface MigrationLocation {
  readonly target: MigrationTarget;
  readonly label: string;
  readonly db: MigrationDb;
  /** The organizations whose data the location holds (`MigrationContext`); none for the directory. */
  readonly tenantIds: readonly unknown[];
}

export interface MigrationReport {
  readonly applied: ReadonlyArray<{ readonly id: string; readonly location: string }>;
}

const dbOf = (connection: Connection): MigrationDb => {
  if (connection.db === undefined) throw new Error('The MongoDB connection is not open');
  return connection.db;
};

/**
 * Runs the pending migrations of this build (forward only) on the directory database and on every organization location (ADR-0030 §2, §3), under one lock
 * per installation:
 *
 * 1. Takes the lock in the directory database (waits a bounded time for another instance).
 * 2. Lists the locations: the directory, the shared database (the default tenant's in single mode), and each database of its own the directory records.
 * 3. Reads what every location recorded and refuses, before applying anything, any recorded id this build does not know (a downgrade), unless overridden.
 * 4. Applies each pending migration in id order, the directory first, then each organization location, recording each one when it finished; the first
 *    failure stops everything (nothing after it runs) and is thrown.
 */
export class MigrationRunner {
  private readonly migrations: Migration[];
  private readonly lockOptions: MigrationLockOptions;

  constructor(
    private readonly shared: Connection,
    private readonly directory: Connection,
    private readonly options: MigrationRunnerOptions,
  ) {
    this.migrations = orderedMigrations(options.migrations);
    this.lockOptions = migrationLockOptions(options.lock);
  }

  async run(): Promise<MigrationReport> {
    const { log } = this.options;
    // Built per run: the connection is created unopened (MongoModule) and opens before the first run.
    const lock = new MigrationLock(dbOf(this.directory), this.options.clock, this.lockOptions);
    await lock.acquire(() => log.log('migrations_waiting_for_lock'));
    const stopKeepAlive = lock.keepAlive();
    try {
      const locations = await this.locations();
      const recorded = await this.recordedIds(locations);
      const applied: Array<{ id: string; location: string }> = [];
      for (const location of locations) {
        for (const migration of pendingMigrations(this.migrations, location.target, recorded.get(location.label) ?? new Set())) {
          await this.apply(migration, location, lock);
          applied.push({ id: migration.id, location: location.label });
        }
      }
      log.log(applied.length === 0 ? 'migrations_up_to_date' : `migrations_finished applied=${applied.length}`);
      return { applied };
    } finally {
      stopKeepAlive();
      await lock.release();
    }
  }

  /**
   * How many migrations of this build each location has yet to record, summed (the pending migrations gauge, SP-14). Reads only: no lock, nothing applied,
   * and an id of a newer version is not this count's business (the boot and `doctor` say it).
   */
  async pendingCount(): Promise<number> {
    let pending = 0;
    for (const location of await this.locations()) {
      const ids = (await location.db.collection<MigrationRecord>(MIGRATIONS_COLLECTION).find({}, { projection: { _id: 1 } }).toArray()).map((record) => record._id);
      pending += pendingMigrations(this.migrations, location.target, new Set(ids)).length;
    }
    return pending;
  }

  private async locations(): Promise<MigrationLocation[]> {
    const tenants = await this.directory
      .collection<{ _id: unknown; location?: { kind?: unknown; database?: unknown } }>(DIRECTORY_COLLECTIONS.tenants)
      .find({}, { projection: { _id: 1, location: 1 } })
      .toArray();
    const tenantsIn = (database: string | null): unknown[] =>
      tenants.filter((tenant) => (database === null ? tenant.location?.kind !== 'DATABASE' : tenant.location?.kind === 'DATABASE' && tenant.location.database === database)).map((tenant) => tenant._id);
    const organizations: MigrationLocation[] = [{ target: 'organization', label: 'SHARED', db: dbOf(this.shared), tenantIds: tenantsIn(null) }];
    const databases = (await databaseLocationsIn(this.directory)).flatMap((location) => (location.kind === 'DATABASE' ? [location.database] : []));
    for (const database of [...new Set(databases)].sort()) {
      // The same rule as the registry of the tenants' models: never a server database, the shared one or the directory.
      if (!isTenantDatabaseName(database) || database === this.shared.name || database === this.directory.name) {
        throw new TenantLocationError('A tenant data location is not a database of its own: no migration runs until the directory is fixed');
      }
      organizations.push({ target: 'organization', label: `DATABASE:${database}`, db: dbOf(this.shared.useDb(database, { useCache: true })), tenantIds: tenantsIn(database) });
    }
    return [{ target: 'directory', label: 'DIRECTORY', db: dbOf(this.directory), tenantIds: [] }, ...organizations];
  }

  /** What each location recorded; throws on unknown ids unless the downgrade is allowed, in which case it warns. */
  private async recordedIds(locations: readonly MigrationLocation[]): Promise<Map<string, Set<string>>> {
    const recorded = new Map<string, Set<string>>();
    const unknown: Array<{ location: string; ids: string[] }> = [];
    for (const location of locations) {
      const ids = (await location.db.collection<MigrationRecord>(MIGRATIONS_COLLECTION).find({}, { projection: { _id: 1 } }).toArray()).map((record) => record._id);
      recorded.set(location.label, new Set(ids));
      const foreign = unknownAppliedIds(this.migrations, location.target, ids);
      if (foreign.length > 0) unknown.push({ location: location.label, ids: foreign });
    }
    if (unknown.length > 0 && !this.options.allowDowngrade) {
      for (const { location, ids } of unknown) this.options.log.error(`migrations_unknown_applied location=${location} ids=${ids.join(',')}`);
      throw new MigrationDowngradeError(unknown);
    }
    for (const { location, ids } of unknown) this.options.log.warn(`migrations_unknown_applied location=${location} ids=${ids.join(',')}`);
    return recorded;
  }

  private async apply(migration: Migration, location: MigrationLocation, lock: MigrationLock): Promise<void> {
    const { clock, log, appVersion } = this.options;
    log.log(`migration_started id=${migration.id} location=${location.label}`);
    const started = clock.now();
    try {
      await migration.up(location.db, { tenantIds: location.tenantIds, log });
    } catch (error) {
      log.error(`migration_failed id=${migration.id} location=${location.label} ${describeError(error)}`);
      throw new MigrationFailedError(migration.id, location.label, error);
    }
    const durationMs = clock.now().getTime() - started.getTime();
    await lock.renew(); // still ours: otherwise another instance may be applying the same migration now
    await location.db
      .collection<MigrationRecord>(MIGRATIONS_COLLECTION)
      .insertOne({ _id: migration.id, appliedAt: started, durationMs, ...(appVersion !== undefined && { appVersion }) });
    log.log(`migration_applied id=${migration.id} location=${location.label} durationMs=${durationMs}`);
  }
}
