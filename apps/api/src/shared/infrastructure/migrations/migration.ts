import type { Connection } from 'mongoose';

/** The driver database a migration works on: the directory database or one organization location, never a Mongoose model. */
export type MigrationDb = NonNullable<Connection['db']>;

/**
 * Where a migration runs (ADR-0030 §2, §3): `directory`, the global directory database (`<database>_directory`), once; `organization`, every location
 * of the organizations' data (the shared database of the connection, which holds the default tenant in single mode, and each database of its own a tenant
 * lives in).
 */
export type MigrationTarget = 'directory' | 'organization';

const TARGETS: ReadonlySet<string> = new Set<MigrationTarget>(['directory', 'organization']);

/**
 * A data migration: forward only (there is no `down`: recovery is restoring the backup taken before the upgrade, docs/14). `up` must be idempotent: it can
 * run again on a database where it already ran (it is recorded only after it finished, so a crash in between repeats it), and on a database with no data.
 */
export interface Migration {
  /** `YYYY-MM-DD-NNN-description`: sortable, the order the migrations run in. Never changed once released: it is the record in every database. */
  readonly id: string;
  readonly target: MigrationTarget;
  /** The runner always passes `context`; a migration that needs nothing of it may leave it out. */
  up(db: MigrationDb, context?: MigrationContext): Promise<void>;
}

/**
 * What the runner knows of the location a migration runs on: the organizations whose data it holds, by their stored `_id`, as the directory's `tenants`
 * collection records them (ADR-0030 §2: the shared database holds the SHARED ones, a database of its own the ones that name it). An organization of the
 * location may have no data yet: this is the only list that names it. Empty for the directory.
 */
export interface MigrationContext {
  readonly tenantIds: readonly unknown[];
  /** The runner's log, for a migration that reports what it could not do: constant event names and counts only, never ids of people or text they wrote. */
  readonly log?: { warn(message: string): void };
}

/** The registry of this build is broken: a bug, found at boot before anything runs. */
export class MigrationRegistryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MigrationRegistryError';
  }
}

const MIGRATION_ID = /^\d{4}-\d{2}-\d{2}-\d{3}-[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** The registry in the order the migrations run (by id), after checking every id is well formed and unique and every target known. */
export function orderedMigrations(migrations: readonly Migration[]): Migration[] {
  const seen = new Set<string>();
  for (const migration of migrations) {
    if (!MIGRATION_ID.test(migration.id)) throw new MigrationRegistryError(`Migration id ${JSON.stringify(migration.id)} is not YYYY-MM-DD-NNN-description`);
    if (!TARGETS.has(migration.target)) throw new MigrationRegistryError(`Migration ${migration.id} has an unknown target`);
    if (seen.has(migration.id)) throw new MigrationRegistryError(`Migration id ${migration.id} is registered twice`);
    seen.add(migration.id);
  }
  return [...migrations].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/** The migrations of `target` not recorded in a database yet, in id order. A pending id older than a recorded one still runs: ids order the work. */
export function pendingMigrations(ordered: readonly Migration[], target: MigrationTarget, applied: ReadonlySet<string>): Migration[] {
  return ordered.filter((migration) => migration.target === target && !applied.has(migration.id));
}

/** The ids recorded in a database of `target` that this build does not have for it: a newer version migrated it (a downgrade), or the record is foreign. */
export function unknownAppliedIds(ordered: readonly Migration[], target: MigrationTarget, applied: readonly string[]): string[] {
  const known = new Set(ordered.filter((migration) => migration.target === target).map((migration) => migration.id));
  return applied.filter((id) => !known.has(id));
}
