/** The migrations of this build (`MIGRATIONS`): a token so that tests can run the boot with others. */
export const MIGRATION_LIST = Symbol('MigrationList');
/** The `MigrationRunner` over the connection and the directory database. */
export const MIGRATION_RUNNER = Symbol('MigrationRunner');
/** `BootMigrations`: what the connection lifecycle runs once the connection is open. */
export const BOOT_MIGRATIONS = Symbol('BootMigrations');
