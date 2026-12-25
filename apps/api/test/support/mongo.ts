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

/**
 * How many documents the store reads in a collection while `run` works, as its own profiler counts them. It measures the very queries the code sends: a filter copied
 * into a test for its plan can use an index the real one does not. It throws when nothing was asked, so a check never passes for free.
 */
export async function documentsRead({ connection }: TestDatabase, collection: string, run: () => Promise<unknown>): Promise<number> {
  const db = connection.db;
  if (db === undefined) throw new Error('Not connected');
  await db.command({ profile: 2 });
  try {
    await run();
  } finally {
    await db.command({ profile: 0 });
  }
  const profile = db.collection('system.profile');
  const asked = await profile.find({ ns: `${db.databaseName}.${collection}` }).toArray();
  await profile.drop();
  if (asked.length === 0) throw new Error(`Nothing was asked of ${collection}`);
  return asked.reduce((total, query) => total + Number(query['docsExamined'] ?? 0), 0);
}
