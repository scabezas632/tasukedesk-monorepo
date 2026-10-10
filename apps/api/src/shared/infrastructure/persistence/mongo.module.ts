import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import mongoose from 'mongoose';
import type { Connection } from 'mongoose';
import type { ConfigType } from '@nestjs/config';
import { mongoConfig } from '../../../config/mongo.config.js';
import { directoryDatabaseOf } from '../directory/directory-database.js';
import { CommitNotifier } from './commit-notifier.js';
import { MongoConnectionLifecycle } from './mongo-connection.lifecycle.js';
import { MongoReadinessProbe } from './mongo-readiness-probe.js';
import { MongoTransactionRunner } from './mongo-transaction-runner.js';
import { COMMIT_NOTIFIER, DIRECTORY_CONNECTION, MONGO_CONNECTION, READINESS_PROBE, UNIT_OF_WORK } from './persistence.tokens.js';

const READINESS_TIMEOUT_MS = 2000;

/**
 * The single Mongo connection, the directory database on the same client, the unit of work over them and the readiness probe. The connection is
 * created unconnected and opened in `MongoConnectionLifecycle.onModuleInit`; other modules register their models on it (or on the directory).
 */
@Module({
  imports: [ConfigModule.forFeature(mongoConfig)],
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
      useFactory: (connection: Connection) => new MongoReadinessProbe(connection, READINESS_TIMEOUT_MS),
      inject: [MONGO_CONNECTION],
    },
    MongoConnectionLifecycle,
  ],
  exports: [MONGO_CONNECTION, DIRECTORY_CONNECTION, COMMIT_NOTIFIER, UNIT_OF_WORK, READINESS_PROBE],
})
export class MongoModule {}
