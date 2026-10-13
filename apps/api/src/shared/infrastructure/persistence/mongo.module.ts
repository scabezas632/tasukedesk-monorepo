import { Logger, Module } from '@nestjs/common';
import { NOOP_METRICS } from '../../application/metrics.js';
import type { Metrics } from '../../application/metrics.js';
import { METRICS } from '../metrics/metrics.tokens.js';
import { ConfigModule } from '@nestjs/config';
import mongoose from 'mongoose';
import type { Connection } from 'mongoose';
import type { ConfigType } from '@nestjs/config';
import { mongoConfig } from '../../../config/mongo.config.js';
import { directoryDatabaseOf } from '../directory/directory-database.js';
import type { Migration } from '../migrations/migration.js';
import { MigrationRunner } from '../migrations/migration-runner.js';
import { migrationsConfig } from '../migrations/migrations.config.js';
import { BootMigrations } from '../migrations/boot-migrations.js';
import { BOOT_MIGRATIONS, MIGRATION_LIST, MIGRATION_RUNNER } from '../migrations/migrations.tokens.js';
import { MIGRATIONS } from '../migrations/registry.js';
import { SystemClock } from '../system-clock.js';
import { CommitNotifier } from './commit-notifier.js';
import { MongoConnectionLifecycle } from './mongo-connection.lifecycle.js';
import { ReadinessChecks } from '../../application/readiness-probe.js';
import { MongoReadinessProbe } from './mongo-readiness-probe.js';
import { MongoTransactionRunner } from './mongo-transaction-runner.js';
import { COMMIT_NOTIFIER, DIRECTORY_CONNECTION, MONGO_CONNECTION, READINESS_PROBE, UNIT_OF_WORK } from './persistence.tokens.js';

const READINESS_TIMEOUT_MS = 2000;

/**
 * The single Mongo connection, the directory database on the same client, the unit of work over them and the readiness probe. The connection is
 * created unconnected and opened in `MongoConnectionLifecycle.onModuleInit`; other modules register their models on it (or on the directory).
 */
@Module({
  imports: [ConfigModule.forFeature(mongoConfig), ConfigModule.forFeature(migrationsConfig)],
  providers: [
    { provide: MONGO_CONNECTION, useFactory: (): Connection => mongoose.createConnection() },
    // The global directory (ADR-0030 §3): its own database, on the client of the connection above, so one transaction spans both.
    {
      provide: DIRECTORY_CONNECTION,
      useFactory: (connection: Connection, config: ConfigType<typeof mongoConfig>): Connection => connection.useDb(directoryDatabaseOf(config.uri), { useCache: true }),
      inject: [MONGO_CONNECTION, mongoConfig.KEY],
    },
    { provide: COMMIT_NOTIFIER, useFactory: () => new CommitNotifier() },
    {
      provide: UNIT_OF_WORK,
      useFactory: (connection: Connection, notifier: CommitNotifier) => new MongoTransactionRunner(connection, notifier),
      inject: [MONGO_CONNECTION, COMMIT_NOTIFIER],
    },
    {
      provide: READINESS_PROBE,
      // `ReadinessChecks`: MongoDB, then what other modules register (the attachment store).
      useFactory: (connection: Connection) => new ReadinessChecks(new MongoReadinessProbe(connection, READINESS_TIMEOUT_MS)),
      inject: [MONGO_CONNECTION],
    },
    // The data migrations of this build, run by the lifecycle at boot (MIGRATIONS_AUTO_RUN) or by the `migrate` command.
    { provide: MIGRATION_LIST, useValue: MIGRATIONS },
    {
      provide: MIGRATION_RUNNER,
      useFactory: (connection: Connection, directory: Connection, migrations: readonly Migration[], config: ConfigType<typeof migrationsConfig>) =>
        new MigrationRunner(connection, directory, {
          migrations,
          allowDowngrade: config.allowDowngrade,
          ...(config.appVersion !== undefined && { appVersion: config.appVersion }),
          clock: new SystemClock(),
          log: new Logger(MigrationRunner.name),
        }),
      inject: [MONGO_CONNECTION, DIRECTORY_CONNECTION, MIGRATION_LIST, migrationsConfig.KEY],
    },
    {
      provide: BOOT_MIGRATIONS,
      useFactory: (runner: MigrationRunner, config: ConfigType<typeof migrationsConfig>, metrics: Metrics | undefined) => new BootMigrations(runner, config, metrics ?? NOOP_METRICS),
      inject: [MIGRATION_RUNNER, migrationsConfig.KEY, { token: METRICS, optional: true }],
    },
    MongoConnectionLifecycle,
  ],
  exports: [MONGO_CONNECTION, DIRECTORY_CONNECTION, COMMIT_NOTIFIER, UNIT_OF_WORK, READINESS_PROBE, MIGRATION_RUNNER],
})
export class MongoModule {}
