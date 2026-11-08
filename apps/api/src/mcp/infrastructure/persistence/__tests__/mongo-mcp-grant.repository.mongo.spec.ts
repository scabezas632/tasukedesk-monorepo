import { mcpEventSchemas } from '@tasuke/contracts';
import type { Model } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { scoped } from '../../../../../test/support/tenant.js';
import { AggregateWriter } from '../../../../shared/infrastructure/persistence/aggregate-writer.js';
import { EventSchemaRegistry } from '../../../../shared/infrastructure/persistence/event-schema-registry.js';
import { MongoTransactionRunner } from '../../../../shared/infrastructure/persistence/mongo-transaction-runner.js';
import { OutboxMapper } from '../../../../shared/infrastructure/persistence/outbox.mapper.js';
import { OutboxSchema } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import type { OutboxDoc } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import { McpGrantSchema } from '../mcp-grant.schema.js';
import type { McpGrantDoc } from '../mcp-grant.schema.js';
import { MongoMcpGrantRepository } from '../mongo-mcp-grant.repository.js';
import { mcpGrantRepositoryContract } from './mcp-grant.repository.contract.js';

describe('MongoMcpGrantRepository (tenant scoped, with the outbox)', () => {
  let db: TestDatabase;
  let grants: Model<McpGrantDoc>;
  let outbox: Model<OutboxDoc>;
  let repository: MongoMcpGrantRepository;

  beforeAll(async () => {
    db = await openTestDatabase();
    grants = db.connection.model<McpGrantDoc>('McpGrant', McpGrantSchema);
    outbox = db.connection.model<OutboxDoc>('Outbox', OutboxSchema);
    await Promise.all([grants.init(), outbox.init()]);
    const schemas = new EventSchemaRegistry();
    for (const [type, schema] of Object.entries(mcpEventSchemas)) schemas.register(type, schema); // the real contracts
    repository = new MongoMcpGrantRepository(scoped(grants), new AggregateWriter(new MongoTransactionRunner(db.connection), outbox, new OutboxMapper(schemas)));
  });
  afterAll(async () => {
    await db.close();
  });

  mcpGrantRepositoryContract(() =>
    Promise.resolve({
      repository,
      reset: async () => void (await Promise.all([grants.deleteMany({}), outbox.deleteMany({})])),
      events: async () => (await outbox.find().sort({ _id: 1 }).lean()).map((row) => ({ type: row.type, payload: row.payload })),
    }),
  );

  it('keeps one unrevoked grant per agent and client with a partial unique index', async () => {
    const indexes = await grants.collection.indexes();
    expect(indexes.find((index) => index.name === 'one_unrevoked_grant_per_agent_and_client')).toMatchObject({ unique: true, partialFilterExpression: { revokedAt: { $type: 'null' } } });
  });
});
