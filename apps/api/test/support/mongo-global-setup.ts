import { MongoMemoryReplSet } from 'mongodb-memory-server';
import type { TestProject } from 'vitest/node';

let replSet: MongoMemoryReplSet | undefined;

/**
 * One single-node replica set per vitest run (transactions need a replica set, ADR-0021/0022). Every test
 * file takes its own database name from it. The binary version comes from `config.mongodbMemoryServer.version`
 * in apps/api/package.json (same 8.2 series as the Docker Compose image); CI reads the same value for its cache key.
 */
export async function setup(project: TestProject): Promise<void> {
  replSet = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: 'wiredTiger' } });
  project.provide('mongoUri', replSet.getUri());
}

export async function teardown(): Promise<void> {
  await replSet?.stop();
}

declare module 'vitest' {
  export interface ProvidedContext {
    mongoUri: string;
  }
}
