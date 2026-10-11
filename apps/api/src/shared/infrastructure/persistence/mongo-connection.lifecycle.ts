import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import type { OnApplicationShutdown, OnModuleInit } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import type { Connection } from 'mongoose';
import { mongoConfig } from '../../../config/mongo.config.js';
import { BOOT_MIGRATIONS } from '../migrations/migrations.tokens.js';
import { classifyError } from '../safe-error-code.js';
import { DIRECTORY_CONNECTION, MONGO_CONNECTION } from './persistence.tokens.js';

/** The faults of the migration runner, whose messages name ids and locations only: rethrown as they are. Anything else may echo values: classified. */
const MIGRATION_FAULTS: ReadonlySet<string> = new Set([
  'MigrationFailedError',
  'MigrationDowngradeError',
  'MigrationLockTimeoutError',
  'MigrationLockLostError',
  'MigrationRegistryError',
  'TenantLocationError',
]);

/**
 * Opens the connection at module init (so a database that is down fails the boot, and nothing connects
 * when the app is only created, as the OpenAPI generator does) and closes it on shutdown.
 *
 * Then it runs the boot's data migrations (`BootMigrations`: the pending ones with `MIGRATIONS_AUTO_RUN`), still inside this hook: every module that
 * imports Mongo starts after it, so nothing serves, seeds or dispatches before the data is migrated (a failure fails
 * the boot). They run after the indexes: Mongoose builds a model's indexes as soon as its connection opens (autoIndex),
 * so "before" would not hold anyway, and a migration may rely on them. A data fix that a new unique index needs ships
 * one release before that index (docs/14).
 */
@Injectable()
export class MongoConnectionLifecycle implements OnModuleInit, OnApplicationShutdown {
  private readonly logger = new Logger(MongoConnectionLifecycle.name);

  constructor(
    @Inject(MONGO_CONNECTION) private readonly connection: Connection,
    @Inject(mongoConfig.KEY) private readonly config: ConfigType<typeof mongoConfig>,
    /** The global directory's database (ADR-0030 §3): `useDb` on the same client, so it opens with the connection; only its models need creating. */
    @Inject(DIRECTORY_CONNECTION) private readonly directory: Connection,
    /** `BootMigrations`, always provided by MongoModule; absent only where a test builds this lifecycle alone (the migrations e2e test pins the real boot). */
    @Optional() @Inject(BOOT_MIGRATIONS) private readonly migrations?: { run(): Promise<void> },
  ) {}

  async onModuleInit(): Promise<void> {
    try {
      await this.connection.openUri(this.config.uri, { serverSelectionTimeoutMS: this.config.serverSelectionTimeoutMs });
      // Models are registered by the modules that own them; creating their indexes and collections here
      // makes the first transaction independent of lazy creation.
      await Promise.all([...Object.values(this.connection.models), ...Object.values(this.directory.models)].map((model) => model.init()));
    } catch (error) {
      // Driver messages can echo the connection string: log and rethrow only a classification.
      const { name, code } = classifyError(error);
      const classification = `${name}${code === undefined ? '' : ` ${code}`}`;
      this.logger.fatal(`mongo_connect_failed error=${classification}`);
      // eslint-disable-next-line preserve-caught-error -- the cause is dropped on purpose: driver errors can echo the connection string
      throw new Error(`Cannot connect to MongoDB (${classification})`);
    }
    if (this.migrations !== undefined) await this.migrate(this.migrations);
  }

  private async migrate(migrations: { run(): Promise<void> }): Promise<void> {
    try {
      await migrations.run();
    } catch (error) {
      const { name, code } = classifyError(error);
      const classification = `${name}${code === undefined ? '' : ` ${code}`}`;
      this.logger.fatal(`migrations_failed error=${classification}`);
      if (MIGRATION_FAULTS.has(name)) throw error;
      // eslint-disable-next-line preserve-caught-error -- the cause is dropped on purpose: driver errors can echo values
      throw new Error(`Data migrations failed (${classification})`);
    }
  }

  async onApplicationShutdown(): Promise<void> {
    await this.connection.close();
  }
}
