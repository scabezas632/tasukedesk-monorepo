import { mcpEventSchemas } from '@tasuke/contracts';
import type { Model } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeClock, TTL_SAFE_EPOCH } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { expectOk } from '../../../../../test/support/result.js';
import { contextOfCurrentTenant, scoped, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { toBinary } from '../../../../shared/infrastructure/persistence/uuid-binary.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import type { DomainContext } from '../../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../../shared/kernel/domain-error.js';
import { None } from '../../../../shared/kernel/result.js';
import { McpGrant } from '../../../domain/mcp-grant.js';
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

const ADA = '00000000-0000-7000-8000-0000000000a1';
const BOB = '00000000-0000-7000-8000-0000000000b2';
const HASH = '1'.padStart(64, '0');

/** The real contracts of the MCP events. */
function schemasOfMcp(): EventSchemaRegistry {
  const schemas = new EventSchemaRegistry();
  for (const [type, schema] of Object.entries(mcpEventSchemas)) schemas.register(type, schema);
  return schemas;
}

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
    repository = new MongoMcpGrantRepository(scoped(grants), new AggregateWriter(new MongoTransactionRunner(db.connection), outbox, new OutboxMapper(schemasOfMcp())));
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

  describe('the conflicts only the database can raise', () => {
    const clock = new FakeClock(TTL_SAFE_EPOCH);
    const contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
    const ctx = (): DomainContext => contextOfCurrentTenant(contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } }));
    const issued = (agentId: string, tokenHash: string): McpGrant =>
      expectOk(McpGrant.issue({ agentId, mcpClient: 'claude', clientId: 'https://claude.ai/oauth/claude-code-client-metadata', provider: 'acme-entra', subject: `subject-of-${agentId}`, scopes: ['mcp:tickets'], tokenHash }, ctx()));
    const writer = () => new AggregateWriter(new MongoTransactionRunner(db.connection), outbox, new OutboxMapper(schemasOfMcp()));

    beforeEach(async () => {
      await Promise.all([grants.deleteMany({}), outbox.deleteMany({})]);
    });

    it('answers a ConcurrencyError, and keeps nothing, when another grant already holds the same refresh token hash (unique per organization)', async () => {
      expectOk(await repository.save(issued(ADA, HASH)));
      const other = issued(BOB, HASH);
      expect((await repository.issue(other, None)).unwrapErr()).toBeInstanceOf(ConcurrencyError);
      expect((await repository.findById(other.id)).isNone()).toBe(true);
      expect(await outbox.countDocuments()).toBe(1);
    });

    it('rolls a bulk revocation back with a ConcurrencyError when a grant it read was revoked by another writer before its update', async () => {
      const ada = issued(ADA, HASH);
      expectOk(await repository.save(ada));
      const scopedGrants = scoped(grants);
      // Another writer revoked one of the grants it read: the update then matches fewer documents than it read (here: one that is gone).
      const racing = new Proxy(scopedGrants, {
        get(target, property) {
          if (property === 'find') return async (...args: Parameters<typeof target.find>) => [...(await target.find(...args)), { _id: toBinary('00000000-0000-7000-8000-0000000000ff'), agentId: toBinary(BOB), mcpClient: 'claude' }];
          const value: unknown = Reflect.get(target, property, target);
          return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(target) : value;
        },
      });
      const racingRepository = new MongoMcpGrantRepository(racing, writer());
      expect((await racingRepository.revokeUnrevoked({ mcpClient: 'claude' }, 'CLIENT_DISABLED', ctx())).unwrapErr()).toBeInstanceOf(ConcurrencyError);
      expect((await repository.findById(ada.id)).unwrap().toSnapshot().revokedAt).toBeNull();
      expect((await outbox.find().lean()).map((row) => row.type)).toEqual(['mcp.grant-issued']);
    });
  });

  it('keeps one unrevoked grant per agent and client with a partial unique index', async () => {
    const indexes = await grants.collection.indexes();
    expect(indexes.find((index) => index.name === 'one_unrevoked_grant_per_agent_and_client')).toMatchObject({ unique: true, partialFilterExpression: { revokedAt: { $type: 'null' } } });
  });
});
