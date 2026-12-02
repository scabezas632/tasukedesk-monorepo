import type { Model } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { identityEventSchemas } from '@tasuke/contracts';
import { z } from 'zod';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { testDirectory } from '../../../../../test/support/directory.js';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { expectOk } from '../../../../../test/support/result.js';
import { inTenant, OTHER_TENANT_ID, TEST_TENANT_ID, scoped, contextOfCurrentTenant } from '../../../../../test/support/tenant.js';
import type { DirectoryModels } from '../../../../shared/infrastructure/directory/directory.schema.js';
import { AggregateWriter } from '../../../../shared/infrastructure/persistence/aggregate-writer.js';
import { EventSchemaRegistry } from '../../../../shared/infrastructure/persistence/event-schema-registry.js';
import { isDuplicateKeyOn } from '../../../../shared/infrastructure/persistence/mongo-errors.js';
import { MongoTransactionRunner } from '../../../../shared/infrastructure/persistence/mongo-transaction-runner.js';
import { OutboxMapper } from '../../../../shared/infrastructure/persistence/outbox.mapper.js';
import { OutboxSchema } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import type { OutboxDoc } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import { fromBinary } from '../../../../shared/infrastructure/persistence/uuid-binary.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { Err } from '../../../../shared/kernel/result.js';
import type { Result } from '../../../../shared/kernel/result.js';
import { PersonalAccessToken } from '../../../domain/personal-access-token.js';
import { MongoPersonalAccessTokenRepository } from '../mongo-personal-access-token.repository.js';
import { PersonalAccessTokenSchema } from '../personal-access-token.schema.js';
import type { PersonalAccessTokenDoc } from '../personal-access-token.schema.js';
import { personalAccessTokenRepositoryContract } from './personal-access-token.repository.contract.js';

const SECRET_HASH = 'c'.repeat(64);
const AGENT = '00000000-0000-7000-8000-00000000a901';

/**
 * The payload contracts of the two events live in `@tasuke/contracts`; until they are added there (a later task of ADR-0131) the registry gets the same shape
 * from here, so this spec proves the events validate and carry no secret.
 */
const personalAccessTokenEventSchemas: Record<string, z.ZodType> = {
  'identity.personal-access-token-created': z.strictObject({ personalAccessTokenId: z.uuid(), agentId: z.uuid(), expiresAt: z.iso.datetime().nullable() }),
  'identity.personal-access-token-revoked': z.strictObject({ personalAccessTokenId: z.uuid(), agentId: z.uuid() }),
};

describe('MongoPersonalAccessTokenRepository', () => {
  let db: TestDatabase;
  let tokens: Model<PersonalAccessTokenDoc>;
  let outbox: Model<OutboxDoc>;
  let repository: MongoPersonalAccessTokenRepository;
  let unitOfWork: MongoTransactionRunner;
  let directory: DirectoryModels;
  let resetDirectory: () => Promise<void>;

  beforeAll(async () => {
    db = await openTestDatabase();
    const built = await testDirectory(db);
    [directory, resetDirectory] = [built.models, built.reset];
    unitOfWork = new MongoTransactionRunner(db.connection);
    tokens = db.connection.model<PersonalAccessTokenDoc>('PersonalAccessToken', PersonalAccessTokenSchema);
    outbox = db.connection.model<OutboxDoc>('Outbox', OutboxSchema);
    await Promise.all([tokens.init(), outbox.init()]);
    const schemas = new EventSchemaRegistry();
    for (const [type, schema] of Object.entries({ ...personalAccessTokenEventSchemas, ...identityEventSchemas })) schemas.register(type, schema as z.ZodType); // the real contracts win once they exist
    repository = new MongoPersonalAccessTokenRepository(scoped(tokens), new AggregateWriter(unitOfWork, outbox, new OutboxMapper(schemas)), built.directory);
  });
  afterAll(async () => {
    await db.close();
  });

  const clear = async (): Promise<void> => {
    await Promise.all([tokens.deleteMany({}), outbox.deleteMany({}), resetDirectory()]);
  };

  personalAccessTokenRepositoryContract(() => Promise.resolve({ repository, reset: clear }));

  const contexts = new DefaultDomainContextFactory(new FakeClock(new Date('2026-06-01T12:00:00.000Z')), new FakeIdGenerator()); // one id sequence: two tokens never share an id
  const issued = (prefix: string, secretHash = SECRET_HASH): PersonalAccessToken => {
    const ctx = contextOfCurrentTenant(contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } }));
    return expectOk(PersonalAccessToken.issue({ agentId: AGENT, name: 'deploy script', prefix, secretHash, expiresAt: new Date('2026-09-01T00:00:00.000Z') }, ctx));
  };
  const entries = async (): Promise<string[][]> => (await directory.personalAccessTokens.find().lean()).map((doc) => [doc._id, fromBinary(doc.tenantId), fromBinary(doc.personalAccessTokenId)]);

  describe('its entry in the global directory (ADR-0030 §3)', () => {
    it('records the hash of the secret of a new token with its tenant, with the token: never the token itself', async () => {
      await clear();
      const token = issued('5555555555555555');
      expectOk(await repository.save(token));
      expect(await entries()).toEqual([[SECRET_HASH, TEST_TENANT_ID, token.id]]);
      const other = await inTenant(OTHER_TENANT_ID, async () => {
        const created = issued('5555555555555555', 'd'.repeat(64));
        expectOk(await repository.save(created));
        return created;
      });
      expect((await entries()).sort()).toEqual([[SECRET_HASH, TEST_TENANT_ID, token.id], ['d'.repeat(64), OTHER_TENANT_ID, other.id]].sort());
    });

    it('keeps the entry of a revoked token (a revoked API key keeps its own): the token says it is revoked', async () => {
      await clear();
      const token = issued('7777777777777777');
      expectOk(await repository.save(token));
      const loaded = (await repository.findById(token.id)).unwrap();
      expectOk(loaded.revoke(contextOfCurrentTenant(contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } }))));
      expectOk(await repository.save(loaded));
      expect(await entries()).toEqual([[SECRET_HASH, TEST_TENANT_ID, token.id]]);
    });

    it('records nothing when the unit of work of the token rolls back: no orphan entry', async () => {
      await clear();
      await unitOfWork.run(async (): Promise<Result<void, string>> => {
        expectOk(await repository.save(issued('6666666666666666')));
        return Err('rolled back');
      });
      expect([await tokens.countDocuments(), await entries()]).toEqual([0, []]);
    });
  });

  it('writes the events with the aggregate, validated against their contracts, without the name or the hash', async () => {
    await clear();
    const token = issued('1111111111111111');
    expectOk(await repository.save(token));
    const loaded = (await repository.findById(token.id)).unwrap();
    expectOk(loaded.revoke(contextOfCurrentTenant(contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } }))));
    expectOk(await repository.save(loaded));
    const rows = await outbox.find().lean();
    expect(rows.map((r) => r.type).sort()).toEqual(['identity.personal-access-token-created', 'identity.personal-access-token-revoked']);
    expect(JSON.stringify(rows)).not.toMatch(/deploy script|c{64}|tsp_/);
  });

  it('stores the hash and never anything that looks like a plaintext token', async () => {
    await clear();
    expectOk(await repository.save(issued('2222222222222222')));
    const raw = await tokens.collection.findOne({});
    expect(raw?.['secretHash']).toBe(SECRET_HASH);
    expect(JSON.stringify(raw)).not.toContain('tsp_');
  });

  it('has a unique index on the lookup prefix, per tenant', async () => {
    await clear();
    expectOk(await repository.save(issued('3333333333333333')));
    // Another token with the same prefix is a driver fault (never a silent overwrite) and it is the PREFIX index that says so.
    const failure = await repository.save(issued('3333333333333333', 'e'.repeat(64))).then(() => undefined, (error: unknown) => error);
    expect(failure).toBeDefined();
    expect(isDuplicateKeyOn(failure, 'tenantId', 'prefix')).toBe(true);
    const unique = (await tokens.collection.indexes()).filter((i) => i.unique === true && i.name !== '_id_');
    expect(unique.map((i) => i.key)).toEqual([{ tenantId: 1, prefix: 1 }]);
    expectOk(await inTenant(OTHER_TENANT_ID, () => repository.save(issued('3333333333333333', 'f'.repeat(64))))); // another tenant may reuse it
  });
});
