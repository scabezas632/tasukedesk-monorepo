import { randomUUID } from 'node:crypto';
import mongoose from 'mongoose';
import type { Connection } from 'mongoose';
import { inject } from 'vitest';
import { configureMongoose } from '../../src/shared/infrastructure/persistence/mongo.setup.js';

export interface TestDatabase {
  readonly connection: Connection;
  readonly uri: string;
  readonly dbName: string;
  /** The global directory of this test file (ADR-0030 §3): a database of its own on the same client, as the app opens it (`directoryDatabaseOf`). */
  readonly directory: Connection;
  /** Drops the database and the directory database, and closes the connection. */
  close(): Promise<void>;
}

/** A connection to its own database of the shared in-memory replica set (one database per test file). */
export async function openTestDatabase(): Promise<TestDatabase> {
  configureMongoose();
  const uri = inject('mongoUri');
  const dbName = `t_${randomUUID().replaceAll('-', '')}`;
  const connection = await mongoose.createConnection(uri, { dbName }).asPromise();
  const directory = connection.useDb(`${dbName}_directory`, { useCache: true });
  return {
    connection,
    uri,
    dbName,
    directory,
    async close() {
      await directory.dropDatabase();
      await connection.dropDatabase();
      await connection.close();
    },
  };
}
