import type { Model } from 'mongoose';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { OTHER_TENANT_ID, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { Err, Ok } from '../../../kernel/result.js';
import type { Result } from '../../../kernel/result.js';
import { MongoTransactionRunner } from '../../persistence/mongo-transaction-runner.js';
import { TenantIsolationError } from '../../persistence/tenant-scoped-collection.js';
import { TenantLocationError } from '../../persistence/tenant-models.js';
import { TenantId } from '../../../kernel/tenant-id.js';
import { fromBinary, toBinary } from '../../persistence/uuid-binary.js';
import { TenantContext, TenantContextError } from '../../tenancy/tenant-context.js';
import { DIRECTORY_COLLECTIONS, directoryModelsOf } from '../directory.schema.js';
import type { DirectoryModels } from '../directory.schema.js';
import { MongoGlobalDirectory } from '../mongo-global-directory.js';
import type { IssuerRecording } from '../global-directory.js';

const PRODUCT_A = '00000000-0000-7000-8000-0000000000a1';
const PRODUCT_A2 = '00000000-0000-7000-8000-0000000000a2';
const PRODUCT_B = '00000000-0000-7000-8000-0000000000b1';
const KEY_A = '00000000-0000-7000-8000-0000000000a3';
const AGENT_A = '00000000-0000-7000-8000-0000000000a4';
const AGENT_B = '00000000-0000-7000-8000-0000000000b4';
const GROUP_A = '00000000-0000-7000-8000-0000000000a5';
const GROUP_A2 = '00000000-0000-7000-8000-0000000000a6';
const GROUP_B = '00000000-0000-7000-8000-0000000000b5';
const ISSUER = 'https://auth.a.example.com';
const HASH = 'ab'.repeat(32);

describe('MongoGlobalDirectory (ADR-0030 §3)', () => {
  let db: TestDatabase;
  let models: DirectoryModels;
  let unitOfWork: MongoTransactionRunner;
  let directory: MongoGlobalDirectory;
  const tenants = new TenantContext();
  const inA = <T>(work: () => Promise<T>): Promise<T> => tenants.run(TEST_TENANT_ID, work);
  const inB = <T>(work: () => Promise<T>): Promise<T> => tenants.run(OTHER_TENANT_ID, work);
  const product = (productId: string, issuer: string | null = null, active = true) => ({ productId, active, allowedOrigins: ['https://app.a.example.com'], issuer });
  const group = (groupId: string, issuer: string | null = null, allowedOrigins = ['https://suite.a.example.com']) => ({ groupId, allowedOrigins, issuer });
  /** Runs `write` inside a unit of work that then rolls back. */
  const rolledBack = (write: () => Promise<unknown>): Promise<Result<void, string>> =>
    unitOfWork.run(async (): Promise<Result<void, string>> => {
      await write();
      return Err('rolled back');
    });

  beforeAll(async () => {
    db = await openTestDatabase();
    models = directoryModelsOf(db.directory);
    await Promise.all([models.products.init(), models.productGroups.init(), models.customerIssuers.init(), models.apiKeys.init(), models.personalAccessTokens.init(), models.monitoringKeys.init(), models.agentIdentities.init()]);
    unitOfWork = new MongoTransactionRunner(db.connection);
    directory = new MongoGlobalDirectory(models, db.directory, tenants);
  });
  afterAll(async () => {
    await db.close();
  });
  beforeEach(async () => {
    await Promise.all([models.products.deleteMany({}), models.productGroups.deleteMany({}), models.customerIssuers.deleteMany({}), models.apiKeys.deleteMany({}), models.personalAccessTokens.deleteMany({}), models.monitoringKeys.deleteMany({}), models.agentIdentities.deleteMany({})]);
    // Both tenants exist and are ACTIVE unless a test says otherwise (the preflight answers only for products of an ACTIVE organization).
    const tenantsCollection = db.directory.collection(DIRECTORY_COLLECTIONS.tenants);
    await tenantsCollection.deleteMany({});
    await tenantsCollection.insertMany([
      { _id: toBinary(TEST_TENANT_ID) as never, slug: 'default', status: 'ACTIVE', version: 1, location: { kind: 'SHARED' } },
      { _id: toBinary(OTHER_TENANT_ID) as never, slug: 'other', status: 'ACTIVE', version: 1, location: { kind: 'SHARED' } },
    ]);
  });

  it('lives in its own database of the same cluster, not in the database of the tenants\' data', () => {
    expect(db.directory.name).toBe(`${db.dbName}_directory`);
    expect(models.products.db.name).toBe(db.directory.name);
  });

  describe('products', () => {
    it('answers the tenant a product belongs to once it is recorded, and none for an unknown product', async () => {
      expect(await inA(() => directory.recordProduct(product(PRODUCT_A)))).toBe('RECORDED');
      expect((await directory.tenantOfProduct(PRODUCT_A)).unwrap()).toBe(TEST_TENANT_ID);
      expect((await directory.tenantOfProduct(PRODUCT_B)).isNone()).toBe(true);
    });

    it('records in the tenant of the work in progress, and refuses to record without one', async () => {
      await inB(() => directory.recordProduct(product(PRODUCT_B)));
      expect((await directory.tenantOfProduct(PRODUCT_B)).unwrap()).toBe(OTHER_TENANT_ID);
      await expect(directory.recordProduct(product(PRODUCT_A))).rejects.toThrow(TenantContextError);
    });

    it('never moves a product of another tenant to this one', async () => {
      await inA(() => directory.recordProduct(product(PRODUCT_A)));
      await expect(inB(() => directory.recordProduct(product(PRODUCT_A)))).rejects.toThrow(TenantIsolationError);
      expect((await directory.tenantOfProduct(PRODUCT_A)).unwrap()).toBe(TEST_TENANT_ID);
    });

    it('keeps one customer issuer for one product in the whole installation (ADR-0030 §6)', async () => {
      expect(await inA(() => directory.recordProduct(product(PRODUCT_A, ISSUER)))).toBe('RECORDED');
      expect(await inA(() => directory.recordProduct(product(PRODUCT_A, ISSUER)))).toBe('RECORDED'); // the same product again: no conflict
      expect(await inA(() => directory.recordProduct(product(PRODUCT_A2, ISSUER)))).toBe('ISSUER_TAKEN'); // another product of the same tenant
      expect(await inB(() => directory.recordProduct(product(PRODUCT_B, ISSUER)))).toBe('ISSUER_TAKEN'); // a product of another tenant
    });

    it('writes nothing at all when the issuer is taken, even outside a unit of work', async () => {
      await inA(() => directory.recordProduct(product(PRODUCT_A, ISSUER)));
      expect(await inB(() => directory.recordProduct(product(PRODUCT_B, ISSUER)))).toBe('ISSUER_TAKEN');
      expect((await directory.tenantOfProduct(PRODUCT_B)).isNone()).toBe(true);
      await inA(() => directory.recordProduct(product(PRODUCT_A2, 'https://other.a.example.com')));
      expect(await inA(() => directory.recordProduct(product(PRODUCT_A2, ISSUER, false)))).toBe('ISSUER_TAKEN');
      expect(await directory.anyActiveProductAllows('https://app.a.example.com')).toBe(true);
      expect(await models.customerIssuers.findById('https://other.a.example.com').lean().exec()).not.toBeNull(); // its own issuer is still its own
      expect((await models.products.findById(toBinary(PRODUCT_A2)).lean<{ active: boolean }>().exec())?.active).toBe(true);
    });

    it('frees the issuer a product stops using', async () => {
      await inA(() => directory.recordProduct(product(PRODUCT_A, ISSUER)));
      await inA(() => directory.recordProduct(product(PRODUCT_A, 'https://other.a.example.com')));
      expect(await inB(() => directory.recordProduct(product(PRODUCT_B, ISSUER)))).toBe('RECORDED');
    });

    it('writes nothing when the unit of work it joined rolls back', async () => {
      await inA(() => rolledBack(() => directory.recordProduct(product(PRODUCT_A, ISSUER))));
      expect((await directory.tenantOfProduct(PRODUCT_A)).isNone()).toBe(true);
      expect(await models.customerIssuers.countDocuments()).toBe(0);
    });
  });

  describe('product groups (ADR-0116 §1)', () => {
    it('answers the tenant a group belongs to once it is recorded, and none for an unknown group or a value that is not an id', async () => {
      expect(await inA(() => directory.recordGroup(group(GROUP_A)))).toBe('RECORDED');
      expect((await directory.tenantOfGroup(GROUP_A)).unwrap()).toBe(TEST_TENANT_ID);
      expect((await directory.tenantOfGroup(GROUP_B)).isNone()).toBe(true);
      expect((await directory.tenantOfGroup('not-an-id')).isNone()).toBe(true);
      expect((await directory.tenantOfProduct(GROUP_A)).isNone()).toBe(true); // a group key is no product key
    });

    it('never moves a group of another tenant to this one, and refuses to record without a tenant', async () => {
      await inA(() => directory.recordGroup(group(GROUP_A)));
      await expect(inB(() => directory.recordGroup(group(GROUP_A)))).rejects.toThrow(TenantIsolationError);
      await expect(directory.recordGroup(group(GROUP_B))).rejects.toThrow(TenantContextError);
      expect((await directory.tenantOfGroup(GROUP_A)).unwrap()).toBe(TEST_TENANT_ID);
    });

    it('keeps one issuer for one owner among products and groups in the whole installation', async () => {
      await inA(() => directory.recordProduct(product(PRODUCT_A, ISSUER)));
      expect(await inA(() => directory.recordGroup(group(GROUP_A, ISSUER)))).toBe('ISSUER_TAKEN'); // a product of the same tenant holds it
      expect(await inB(() => directory.recordGroup(group(GROUP_B, ISSUER)))).toBe('ISSUER_TAKEN'); // ...and of another tenant
      const GROUP_ISSUER = 'https://auth.suite.example.com';
      expect(await inA(() => directory.recordGroup(group(GROUP_A, GROUP_ISSUER)))).toBe('RECORDED');
      expect(await inA(() => directory.recordGroup(group(GROUP_A, GROUP_ISSUER)))).toBe('RECORDED'); // the same group again: no conflict
      expect(await inA(() => directory.recordGroup(group(GROUP_A2, GROUP_ISSUER)))).toBe('ISSUER_TAKEN'); // another group
      expect(await inB(() => directory.recordGroup(group(GROUP_B, GROUP_ISSUER)))).toBe('ISSUER_TAKEN'); // a group of another tenant
      expect(await inA(() => directory.recordProduct(product(PRODUCT_A2, GROUP_ISSUER)))).toBe('ISSUER_TAKEN'); // a product never takes a group's issuer
      expect(await inB(() => directory.recordProduct(product(PRODUCT_B, GROUP_ISSUER)))).toBe('ISSUER_TAKEN');
      const holder = await models.customerIssuers.findById(GROUP_ISSUER).lean().exec();
      expect([holder?.ownerKind, holder?.groupId === undefined ? undefined : fromBinary(holder.groupId), holder?.productId]).toEqual(['GROUP', GROUP_A, undefined]);
    });

    it('writes nothing at all when the issuer is taken, even outside a unit of work', async () => {
      await inA(() => directory.recordProduct(product(PRODUCT_A, ISSUER)));
      expect(await inB(() => directory.recordGroup(group(GROUP_B, ISSUER)))).toBe('ISSUER_TAKEN');
      expect((await directory.tenantOfGroup(GROUP_B)).isNone()).toBe(true);
      await inA(() => directory.recordGroup(group(GROUP_A, 'https://other.a.example.com')));
      expect(await inA(() => directory.recordGroup(group(GROUP_A, ISSUER, ['https://changed.a.example.com'])))).toBe('ISSUER_TAKEN');
      expect(await models.customerIssuers.findById('https://other.a.example.com').lean().exec()).not.toBeNull(); // its own issuer is still its own
      expect(await directory.anyGroupAllows('https://suite.a.example.com')).toBe(true);
      expect(await directory.anyGroupAllows('https://changed.a.example.com')).toBe(false);
    });

    it('reads an issuer stored before groups (a product id and no owner kind) as the product\u2019s', async () => {
      await models.customerIssuers.collection.insertOne({ _id: ISSUER as never, tenantId: toBinary(TEST_TENANT_ID), productId: toBinary(PRODUCT_A) });
      expect(await inA(() => directory.recordGroup(group(GROUP_A, ISSUER)))).toBe('ISSUER_TAKEN');
      expect(await inA(() => directory.recordProduct(product(PRODUCT_A, ISSUER)))).toBe('RECORDED'); // still its product's: no migration
      expect(await inA(() => directory.recordProduct(product(PRODUCT_A2, ISSUER)))).toBe('ISSUER_TAKEN');
    });

    it('frees the issuer a group stops using, leaving the issuers of products as they were', async () => {
      await inA(() => directory.recordProduct(product(PRODUCT_A, 'https://product.a.example.com')));
      await inA(() => directory.recordGroup(group(GROUP_A, ISSUER)));
      await inA(() => directory.recordGroup(group(GROUP_A, null)));
      expect(await inB(() => directory.recordGroup(group(GROUP_B, ISSUER)))).toBe('RECORDED');
      expect(await models.customerIssuers.findById('https://product.a.example.com').lean().exec()).not.toBeNull();
    });

    it('forgets a deleted group and its issuer in this tenant only, leaving every other entry as it was', async () => {
      await inA(() => directory.recordProduct(product(PRODUCT_A, 'https://product.a.example.com')));
      await inA(() => directory.recordGroup(group(GROUP_A, ISSUER)));
      await inA(() => directory.recordGroup(group(GROUP_A2, 'https://other.a.example.com')));
      await inB(() => directory.recordGroup(group(GROUP_B, 'https://auth.b.example.com')));
      await inB(() => directory.forgetGroup(GROUP_A)); // another tenant's group: nothing goes
      expect((await directory.tenantOfGroup(GROUP_A)).isSome()).toBe(true);
      await inA(() => directory.forgetGroup(GROUP_A));
      expect((await directory.tenantOfGroup(GROUP_A)).isNone()).toBe(true);
      expect((await models.customerIssuers.find({}, { _id: 1 }).lean().exec()).map((doc) => doc._id).sort()).toEqual(['https://auth.b.example.com', 'https://other.a.example.com', 'https://product.a.example.com']);
      expect(await inB(() => directory.recordGroup(group(GROUP_B, ISSUER)))).toBe('RECORDED'); // free again
      await inA(() => directory.forgetGroup(GROUP_A)); // forgetting what is not there is fine
    });

    it('writes and forgets nothing when the unit of work it joined rolls back', async () => {
      await inA(() => rolledBack(() => directory.recordGroup(group(GROUP_A, ISSUER))));
      expect((await directory.tenantOfGroup(GROUP_A)).isNone()).toBe(true);
      expect(await models.customerIssuers.countDocuments()).toBe(0);
      await inA(() => directory.recordGroup(group(GROUP_A, ISSUER)));
      await inA(() => rolledBack(() => directory.forgetGroup(GROUP_A)));
      expect((await directory.tenantOfGroup(GROUP_A)).isSome()).toBe(true);
      expect(await models.customerIssuers.countDocuments()).toBe(1);
    });

    it('says whether ANY group of an ACTIVE organization allows an origin, and nothing else (ADR-0044)', async () => {
      const collection = db.directory.collection(DIRECTORY_COLLECTIONS.tenants);
      await inA(() => directory.recordGroup(group(GROUP_A, null, ['https://suite.a.example.com'])));
      await inB(() => directory.recordGroup(group(GROUP_B, null, ['https://suite.b.example.com'])));
      expect(await directory.anyGroupAllows('https://suite.a.example.com')).toBe(true);
      expect(await directory.anyGroupAllows('https://other.example.com')).toBe(false);
      expect(await directory.anyActiveProductAllows('https://suite.a.example.com')).toBe(false); // a group is no product
      await collection.updateOne({ _id: toBinary(OTHER_TENANT_ID) }, { $set: { status: 'SUSPENDED' } });
      expect(await directory.anyGroupAllows('https://suite.b.example.com')).toBe(false);
      await collection.deleteOne({ _id: toBinary(TEST_TENANT_ID) });
      expect(await directory.anyGroupAllows('https://suite.a.example.com')).toBe(false);
    });
  });

  describe('API keys', () => {
    it('answers the tenant of a key by the hash of its secret, joining the unit of work', async () => {
      await inA(() => rolledBack(() => directory.recordApiKey({ apiKeyId: KEY_A, secretHash: HASH })));
      expect((await directory.tenantOfApiKey(HASH)).isNone()).toBe(true);
      await inA(() => unitOfWork.run(async () => (await directory.recordApiKey({ apiKeyId: KEY_A, secretHash: HASH }), Ok(undefined))));
      expect((await directory.tenantOfApiKey(HASH)).unwrap()).toBe(TEST_TENANT_ID);
      expect((await directory.tenantOfApiKey('cd'.repeat(32))).isNone()).toBe(true);
    });

    it('never hands a recorded hash to another tenant', async () => {
      await inA(() => directory.recordApiKey({ apiKeyId: KEY_A, secretHash: HASH }));
      await expect(inB(() => directory.recordApiKey({ apiKeyId: KEY_A, secretHash: HASH }))).rejects.toThrow(TenantIsolationError);
    });
  });

  describe('personal access tokens (ADR-0131 §2)', () => {
    const TOKEN_A = '00000000-0000-7000-8000-0000000ca001';
    const PAT_HASH = '9a'.repeat(32);

    it('answers the tenant of a token by the hash of its secret, joining the unit of work', async () => {
      await inA(() => rolledBack(() => directory.recordPersonalAccessToken({ personalAccessTokenId: TOKEN_A, secretHash: PAT_HASH })));
      expect((await directory.tenantOfPersonalAccessToken(PAT_HASH)).isNone()).toBe(true);
      await inA(() => unitOfWork.run(async () => (await directory.recordPersonalAccessToken({ personalAccessTokenId: TOKEN_A, secretHash: PAT_HASH }), Ok(undefined))));
      expect((await directory.tenantOfPersonalAccessToken(PAT_HASH)).unwrap()).toBe(TEST_TENANT_ID);
      expect((await directory.tenantOfPersonalAccessToken('cd'.repeat(32))).isNone()).toBe(true);
    });

    it('never hands a recorded hash to another tenant', async () => {
      await inA(() => directory.recordPersonalAccessToken({ personalAccessTokenId: TOKEN_A, secretHash: PAT_HASH }));
      await expect(inB(() => directory.recordPersonalAccessToken({ personalAccessTokenId: TOKEN_A, secretHash: PAT_HASH }))).rejects.toThrow(TenantIsolationError);
    });

    it('keeps its own collection: a hash recorded for an API key does not answer for a token, nor the other way round', async () => {
      await inA(() => directory.recordApiKey({ apiKeyId: KEY_A, secretHash: HASH }));
      await inA(() => directory.recordPersonalAccessToken({ personalAccessTokenId: TOKEN_A, secretHash: PAT_HASH }));
      expect((await directory.tenantOfPersonalAccessToken(HASH)).isNone()).toBe(true);
      expect((await directory.tenantOfApiKey(PAT_HASH)).isNone()).toBe(true);
    });
  });

  describe('the keys of the monitoring tools (ADR-0173 §6)', () => {
    const CONNECTION_A = '00000000-0000-7000-8000-0000000cb001';
    const MONITORING_HASH = '7b'.repeat(32);

    it('answers the tenant of a key by the hash of its secret, joining the unit of work', async () => {
      await inA(() => rolledBack(() => directory.recordMonitoringKey({ connectionId: CONNECTION_A, secretHash: MONITORING_HASH })));
      expect((await directory.tenantOfMonitoringKey(MONITORING_HASH)).isNone()).toBe(true);
      await inA(() => unitOfWork.run(async () => (await directory.recordMonitoringKey({ connectionId: CONNECTION_A, secretHash: MONITORING_HASH }), Ok(undefined))));
      expect((await directory.tenantOfMonitoringKey(MONITORING_HASH)).unwrap()).toBe(TEST_TENANT_ID);
    });

    it('never hands a recorded hash to another tenant', async () => {
      await inA(() => directory.recordMonitoringKey({ connectionId: CONNECTION_A, secretHash: MONITORING_HASH }));
      await expect(inB(() => directory.recordMonitoringKey({ connectionId: CONNECTION_A, secretHash: MONITORING_HASH }))).rejects.toThrow(TenantIsolationError);
    });

    it('keeps its own collection: it never answers for an API key or a personal access token, nor they for it', async () => {
      await inA(() => directory.recordApiKey({ apiKeyId: KEY_A, secretHash: HASH }));
      await inA(() => directory.recordMonitoringKey({ connectionId: CONNECTION_A, secretHash: MONITORING_HASH }));
      const asked = [directory.tenantOfMonitoringKey(HASH), directory.tenantOfApiKey(MONITORING_HASH), directory.tenantOfPersonalAccessToken(MONITORING_HASH)];
      expect((await Promise.all(asked)).map((tenant) => tenant.isNone())).toEqual([true, true, true]);
    });
  });

  describe('forgetting a deleted product and its keys (ADR-0115 §3)', () => {
    it('removes the entry of the product and its issuer in this tenant only, leaving every other product as it was', async () => {
      await inA(() => directory.recordProduct(product(PRODUCT_A, ISSUER)));
      await inA(() => directory.recordProduct(product(PRODUCT_A2, 'https://auth.a2.example.com')));
      await inB(() => directory.recordProduct(product(PRODUCT_B, 'https://auth.b.example.com')));
      await inB(() => directory.forgetProduct(PRODUCT_A)); // another tenant cannot forget it
      expect((await directory.tenantOfProduct(PRODUCT_A)).isSome()).toBe(true);
      await inA(() => directory.forgetProduct(PRODUCT_A));
      expect((await directory.tenantOfProduct(PRODUCT_A)).isNone()).toBe(true);
      expect(await models.customerIssuers.countDocuments({ _id: ISSUER })).toBe(0);
      expect((await directory.tenantOfProduct(PRODUCT_A2)).unwrap()).toBe(TEST_TENANT_ID);
      expect((await directory.tenantOfProduct(PRODUCT_B)).unwrap()).toBe(OTHER_TENANT_ID);
      expect(await models.customerIssuers.countDocuments({})).toBe(2);
    });

    it('removes the API keys whose hashes it is given in this tenant only', async () => {
      const other = 'cd'.repeat(32);
      await inA(() => directory.recordApiKey({ apiKeyId: KEY_A, secretHash: HASH }));
      await inB(() => directory.recordApiKey({ apiKeyId: KEY_A, secretHash: other }));
      await inA(() => directory.forgetApiKeys([HASH, other]));
      expect((await directory.tenantOfApiKey(HASH)).isNone()).toBe(true);
      expect((await directory.tenantOfApiKey(other)).unwrap()).toBe(OTHER_TENANT_ID);
    });

    it('forgets nothing when the unit of work it joined rolls back', async () => {
      await inA(() => directory.recordProduct(product(PRODUCT_A, ISSUER)));
      await inA(() => rolledBack(() => directory.forgetProduct(PRODUCT_A)));
      expect((await directory.tenantOfProduct(PRODUCT_A)).unwrap()).toBe(TEST_TENANT_ID);
    });
  });

  describe('agent identities (Q1: unique per tenant)', () => {
    const identities = async (): Promise<unknown[]> =>
      (await models.agentIdentities.find().sort({ _id: 1 }).lean()).map(({ provider, subject, tenantId, agentId }) => ({ provider, subject, tenantId: fromBinary(tenantId), agentId: fromBinary(agentId) }));

    it('keeps one entry per (tenant, provider, subject): the same account may be an agent in two tenants', async () => {
      await inA(() => directory.recordAgentIdentities({ agentId: AGENT_A, identities: [{ provider: 'google', subject: 's-1' }] }));
      await inB(() => directory.recordAgentIdentities({ agentId: AGENT_B, identities: [{ provider: 'google', subject: 's-1' }] }));
      expect(await identities()).toHaveLength(2);
    });

    it('replaces the identities of an agent with the ones it holds now', async () => {
      await inA(() => directory.recordAgentIdentities({ agentId: AGENT_A, identities: [{ provider: 'google', subject: 's-1' }, { provider: 'bridge', subject: 'u-1' }] }));
      await inA(() => directory.recordAgentIdentities({ agentId: AGENT_A, identities: [{ provider: 'bridge', subject: 'u-1' }] }));
      expect(await identities()).toEqual([{ provider: 'bridge', subject: 'u-1', tenantId: TEST_TENANT_ID, agentId: AGENT_A }]);
    });

    // P2: an identity of the tenant that another agent holds is that agent's: it is never taken over, and the caller is told which provider (never the subject).
    it('refuses an identity another agent of the tenant holds, leaving its entry as it was', async () => {
      await inA(() => directory.recordAgentIdentities({ agentId: AGENT_A, identities: [{ provider: 'google', subject: 's-1' }] }));
      expect(await inA(() => directory.recordAgentIdentities({ agentId: AGENT_B, identities: [{ provider: 'google', subject: 's-1' }] }))).toEqual({ kind: 'IDENTITY_TAKEN', provider: 'google' });
      expect(await identities()).toEqual([{ provider: 'google', subject: 's-1', tenantId: TEST_TENANT_ID, agentId: AGENT_A }]);
    });

    // F18: the refusal is checked before any write, so it holds without a unit of work: no identity dropped, none added before the taken one.
    it('writes nothing at all when one identity is taken, even outside a unit of work', async () => {
      await inA(() => directory.recordAgentIdentities({ agentId: AGENT_A, identities: [{ provider: 'google', subject: 's-1' }, { provider: 'github', subject: 'g-1' }] }));
      await inA(() => directory.recordAgentIdentities({ agentId: AGENT_B, identities: [{ provider: 'bridge', subject: 'u-1' }] }));
      const before = await identities();
      const recording = { agentId: AGENT_A, identities: [{ provider: 'google', subject: 's-1' }, { provider: 'okta', subject: 'o-1' }, { provider: 'bridge', subject: 'u-1' }] };
      expect(await inA(() => directory.recordAgentIdentities(recording))).toEqual({ kind: 'IDENTITY_TAKEN', provider: 'bridge' });
      expect(await identities()).toEqual(before);
    });

    it('writes nothing when the unit of work it joined rolls back', async () => {
      await inA(() => rolledBack(() => directory.recordAgentIdentities({ agentId: AGENT_A, identities: [{ provider: 'google', subject: 's-1' }] })));
      expect(await identities()).toEqual([]);
    });
  });

  /**
   * F16: two upserts of one new key can both miss and both try to insert it; the store refuses the second with a duplicate `_id`. When the winner is of the SAME
   * tenant (and, for an issuer, the same product) that is the same entry recorded twice at once, never an isolation fault nor a taken issuer.
   */
  describe('concurrent recordings of the same entry, on the real store', () => {
    const ROUNDS = 25;
    const productOf = (round: number): string => `00000000-0000-7000-8000-0000000c${round.toString(16).padStart(4, '0')}`;
    const apiKeyOf = (round: number): string => `00000000-0000-7000-8000-0000000e${round.toString(16).padStart(4, '0')}`;
    afterEach(() => {
      vi.restoreAllMocks();
    });

    /**
     * The next `updateOne` of `model` loses the insert race on purpose: `winner` records the same entry first, then the write fails with the store's own
     * duplicate `_id`. Whether three concurrent calls ever collide depends on timing; this collision happens every run.
     */
    const loseNextInsertRace = (model: Model<never>, winner: () => Promise<unknown>): void => {
      vi.spyOn(model, 'updateOne').mockImplementationOnce(((filter: { _id: never }) => ({
        exec: async () => {
          await winner();
          await model.collection.insertOne({ _id: filter._id }); // the key exists now: refused as the loser's own insert was
          throw new Error('the store accepted a second entry with the same _id');
        },
      })) as never);
    };

    it('records a new product after losing the insert race to a writer of the same tenant', async () => {
      const entry = product(productOf(2000), 'https://auth.lost-race.example.com');
      loseNextInsertRace(models.products as unknown as Model<never>, () => directory.recordProduct(entry));
      expect(await inA(() => directory.recordProduct(entry))).toBe('RECORDED');
      expect((await directory.tenantOfProduct(entry.productId)).unwrap()).toBe(TEST_TENANT_ID);
    });

    it('records a new API key after losing the insert race to a writer of the same tenant', async () => {
      const entry = { apiKeyId: apiKeyOf(2000), secretHash: 'f'.repeat(64) };
      loseNextInsertRace(models.apiKeys as unknown as Model<never>, () => directory.recordApiKey(entry));
      await inA(() => directory.recordApiKey(entry));
      expect((await directory.tenantOfApiKey(entry.secretHash)).unwrap()).toBe(TEST_TENANT_ID);
    });

    it('records the identities of an agent after losing the insert race to a writer of the same agent', async () => {
      const entry = { agentId: AGENT_A, identities: [{ provider: 'google', subject: 'lost-race' }] };
      loseNextInsertRace(models.agentIdentities as unknown as Model<never>, () => directory.recordAgentIdentities(entry));
      expect(await inA(() => directory.recordAgentIdentities(entry))).toEqual({ kind: 'RECORDED' });
    });

    it('never hands a group\u2019s issuer to a product that lost the insert race to the group', async () => {
      const issuer = 'https://auth.group-race.example.com';
      loseNextInsertRace(models.customerIssuers as unknown as Model<never>, () => directory.recordGroup(group(GROUP_A, issuer)));
      expect(await inA(() => directory.recordProduct(product(PRODUCT_A, issuer)))).toBe('ISSUER_TAKEN');
      expect((await models.customerIssuers.findById(issuer).lean().exec())?.ownerKind).toBe('GROUP');
    });

    it('records a new group (with its issuer) after losing the insert race to a writer of the same tenant', async () => {
      const entry = group(GROUP_A, 'https://auth.group-lost-race.example.com');
      loseNextInsertRace(models.productGroups as unknown as Model<never>, () => directory.recordGroup(entry));
      expect(await inA(() => directory.recordGroup(entry))).toBe('RECORDED');
      expect((await directory.tenantOfGroup(GROUP_A)).unwrap()).toBe(TEST_TENANT_ID);
    });

    // Stress, beside the forced collisions above: three calls at once, every round; any interleaving must end in the same answers.
    it('records a new product (with its issuer) from three concurrent writers without calling it cross-tenant or taken', async () => {
      for (let round = 0; round < ROUNDS; round += 1) {
        const entry = product(productOf(round), `https://auth.race-${round}.example.com`);
        const outcomes = await inA(() => Promise.allSettled([directory.recordProduct(entry), directory.recordProduct(entry), directory.recordProduct(entry)]));
        expect(outcomes.map((outcome) => (outcome.status === 'fulfilled' ? outcome.value : String(outcome.reason)))).toEqual(['RECORDED', 'RECORDED', 'RECORDED']);
      }
    });

    it('records a new product from three concurrent units of work: a loser is re-run whole and finds the entry', async () => {
      for (let round = 0; round < ROUNDS; round += 1) {
        const entry = product(productOf(1000 + round), `https://auth.tx-race-${round}.example.com`);
        const inUnit = (): Promise<Result<IssuerRecording, string>> => unitOfWork.run(async () => Ok(await directory.recordProduct(entry)));
        const outcomes = await inA(() => Promise.allSettled([inUnit(), inUnit(), inUnit()]));
        expect(outcomes.map((outcome) => (outcome.status === 'fulfilled' ? outcome.value.unwrap() : String(outcome.reason)))).toEqual(['RECORDED', 'RECORDED', 'RECORDED']);
      }
    });

    it('records a new API key from three concurrent writers without calling it cross-tenant', async () => {
      for (let round = 0; round < ROUNDS; round += 1) {
        const entry = { apiKeyId: apiKeyOf(round), secretHash: round.toString(16).padStart(64, 'e') };
        const outcomes = await inA(() => Promise.allSettled([directory.recordApiKey(entry), directory.recordApiKey(entry), directory.recordApiKey(entry)]));
        expect(outcomes.filter((outcome) => outcome.status === 'rejected').map((outcome) => String(outcome.reason))).toEqual([]);
        expect((await directory.tenantOfApiKey(entry.secretHash)).unwrap()).toBe(TEST_TENANT_ID);
      }
    });

    it('records the identities of one agent from three concurrent writers', async () => {
      for (let round = 0; round < ROUNDS; round += 1) {
        const entry = { agentId: AGENT_A, identities: [{ provider: 'google', subject: `race-${round}` }] };
        const outcomes = await inA(() => Promise.allSettled([directory.recordAgentIdentities(entry), directory.recordAgentIdentities(entry), directory.recordAgentIdentities(entry)]));
        expect(outcomes.map((outcome) => (outcome.status === 'fulfilled' ? outcome.value.kind : String(outcome.reason)))).toEqual(['RECORDED', 'RECORDED', 'RECORDED']);
      }
    });
  });

  describe('agent sessions (ADR-0040, stored in the directory database by the identity context)', () => {
    it('answers the tenant of the session that holds a refresh token, current or retired, and none for an unknown one', async () => {
      const collection = db.directory.collection(DIRECTORY_COLLECTIONS.agentSessions);
      await collection.deleteMany({});
      await collection.insertOne({ _id: toBinary(AGENT_B) as never, tenantId: toBinary(OTHER_TENANT_ID), tokenHash: HASH, retiredHashes: ['ef'.repeat(32)] });
      expect((await directory.tenantOfSessionToken(HASH)).unwrap()).toBe(OTHER_TENANT_ID);
      expect((await directory.tenantOfSessionToken('ef'.repeat(32))).unwrap()).toBe(OTHER_TENANT_ID);
      expect((await directory.tenantOfSessionToken('cd'.repeat(32))).isNone()).toBe(true);
    });
  });

  describe('the preflight of the widget (ADR-0044)', () => {
    it('says whether ANY active product of any tenant allows an origin, and nothing else', async () => {
      await inA(() => directory.recordProduct({ productId: PRODUCT_A, active: true, allowedOrigins: ['https://app.a.example.com'], issuer: null }));
      await inB(() => directory.recordProduct({ productId: PRODUCT_B, active: false, allowedOrigins: ['https://app.b.example.com'], issuer: null }));
      expect(await directory.anyActiveProductAllows('https://app.a.example.com')).toBe(true);
      expect(await directory.anyActiveProductAllows('https://app.b.example.com')).toBe(false); // an inactive product allows nothing
      expect(await directory.anyActiveProductAllows('https://other.example.com')).toBe(false);
    });

    it('ignores the products of an organization that is not ACTIVE: suspended, of a status it does not know, or unknown (F84)', async () => {
      const collection = db.directory.collection(DIRECTORY_COLLECTIONS.tenants);
      const UNKNOWN_TENANT = TenantId('00000000-0000-7000-a000-0000000000c6');
      await inA(() => directory.recordProduct({ productId: PRODUCT_A, active: true, allowedOrigins: ['https://app.a.example.com'], issuer: null }));
      await inB(() => directory.recordProduct({ productId: PRODUCT_B, active: true, allowedOrigins: ['https://app.b.example.com'], issuer: null }));
      await tenants.run(UNKNOWN_TENANT, () => directory.recordProduct({ productId: PRODUCT_A2, active: true, allowedOrigins: ['https://app.c.example.com'], issuer: null }));
      await collection.updateOne({ _id: toBinary(TEST_TENANT_ID) }, { $set: { status: 'SUSPENDED' } });
      await collection.updateOne({ _id: toBinary(OTHER_TENANT_ID) }, { $set: { status: 'ARCHIVED' } });
      expect(await directory.anyActiveProductAllows('https://app.a.example.com')).toBe(false);
      expect(await directory.anyActiveProductAllows('https://app.b.example.com')).toBe(false);
      expect(await directory.anyActiveProductAllows('https://app.c.example.com')).toBe(false);
      // Another product of an ACTIVE organization allowing the same origin is enough.
      await collection.updateOne({ _id: toBinary(OTHER_TENANT_ID) }, { $set: { status: 'ACTIVE' } });
      await inB(() => directory.recordProduct({ productId: PRODUCT_B, active: true, allowedOrigins: ['https://app.b.example.com', 'https://app.a.example.com'], issuer: null }));
      expect(await directory.anyActiveProductAllows('https://app.a.example.com')).toBe(true);
    });
  });

  describe('tenants', () => {
    it('knows a tenant once its document is in the directory database, with its status (F17, Q4)', async () => {
      const collection = db.directory.collection(DIRECTORY_COLLECTIONS.tenants);
      await collection.deleteMany({});
      expect((await directory.statusOfTenant(TEST_TENANT_ID)).isNone()).toBe(true);
      await collection.insertOne({ _id: toBinary(TEST_TENANT_ID) as never, slug: 'default', status: 'ACTIVE', version: 1, location: { kind: 'SHARED' } });
      expect((await directory.statusOfTenant(TEST_TENANT_ID)).unwrap()).toBe('ACTIVE');
      expect((await directory.statusOfTenant(OTHER_TENANT_ID)).isNone()).toBe(true);
      await collection.updateOne({ _id: toBinary(TEST_TENANT_ID) }, { $set: { status: 'SUSPENDED' } });
      expect((await directory.statusOfTenant(TEST_TENANT_ID)).unwrap()).toBe('SUSPENDED');
      // A status this code does not know is never taken for ACTIVE: it fails closed.
      await collection.updateOne({ _id: toBinary(TEST_TENANT_ID) }, { $set: { status: 'ARCHIVED' } });
      expect((await directory.statusOfTenant(TEST_TENANT_ID)).unwrap()).toBe('SUSPENDED');
      expect((await directory.statusOfTenant('not-an-id' as TenantId)).isNone()).toBe(true);
    });

    it('finds a tenant by its slug (the organization a sign-in names, ADR-0046 §8), and nothing for a slug it does not know', async () => {
      const collection = db.directory.collection(DIRECTORY_COLLECTIONS.tenants);
      await collection.deleteMany({});
      await collection.insertMany([
        { _id: toBinary(TEST_TENANT_ID) as never, slug: 'default', status: 'ACTIVE', version: 1, location: { kind: 'SHARED' } },
        { _id: toBinary(OTHER_TENANT_ID) as never, slug: 'acme', status: 'ACTIVE', version: 1, location: { kind: 'SHARED' } },
      ]);
      expect((await directory.tenantOfSlug('acme')).unwrap()).toBe(OTHER_TENANT_ID);
      expect((await directory.tenantOfSlug('default')).unwrap()).toBe(TEST_TENANT_ID);
      for (const unknown of ['globex', 'ACME', ' acme', '', 'x'.repeat(300)]) expect((await directory.tenantOfSlug(unknown)).isNone()).toBe(true);
    });

    it('finds an ACTIVE organization by its slug with its name (S9: the panel\u2019s subdomain), and nothing for a suspended or unknown one', async () => {
      const collection = db.directory.collection(DIRECTORY_COLLECTIONS.tenants);
      await collection.deleteMany({});
      const SUSPENDED = '00000000-0000-7000-a000-0000000000c5';
      await collection.insertMany([
        { _id: toBinary(TEST_TENANT_ID) as never, slug: 'default', name: 'Default organization', status: 'ACTIVE', version: 1, location: { kind: 'SHARED' } },
        { _id: toBinary(OTHER_TENANT_ID) as never, slug: 'acme', name: 'Acme Corp', status: 'ACTIVE', version: 1, location: { kind: 'SHARED' } },
        { _id: toBinary(SUSPENDED) as never, slug: 'gone', name: 'Gone Inc', status: 'SUSPENDED', version: 1, location: { kind: 'SHARED' } },
      ]);
      expect((await directory.activeOrganizationOfSlug('acme')).unwrap()).toEqual({ tenantId: OTHER_TENANT_ID, slug: 'acme', name: 'Acme Corp' });
      for (const none of ['gone', 'globex', 'ACME', ' acme', '', 'x'.repeat(300)]) expect((await directory.activeOrganizationOfSlug(none)).isNone()).toBe(true);
      expect((await directory.tenantOfSlug('gone')).unwrap()).toBe(SUSPENDED); // the key set of a provider (by slug) is not a sign-in: unchanged
    });

    it('keeps where each tenant lives (ADR-0030 §2), and every database of its own one lives in', async () => {
      const collection = db.directory.collection(DIRECTORY_COLLECTIONS.tenants);
      await collection.deleteMany({});
      const THIRD = '00000000-0000-7000-a000-0000000000c3';
      const FOURTH = '00000000-0000-7000-a000-0000000000c4';
      await collection.insertMany([
        { _id: toBinary(TEST_TENANT_ID) as never, slug: 'default', status: 'ACTIVE', version: 1, location: { kind: 'SHARED' } },
        { _id: toBinary(OTHER_TENANT_ID) as never, slug: 'big', status: 'ACTIVE', version: 1, location: { kind: 'DATABASE', database: 'tenant_big' } },
        { _id: toBinary(THIRD) as never, slug: 'bigger', status: 'ACTIVE', version: 1, location: { kind: 'DATABASE', database: 'tenant_bigger' } },
        { _id: toBinary(FOURTH) as never, slug: 'also-big', status: 'ACTIVE', version: 1, location: { kind: 'DATABASE', database: 'tenant_big' } },
      ]);
      expect(await directory.locationOfTenant(TEST_TENANT_ID)).toEqual({ kind: 'SHARED' });
      expect(await directory.locationOfTenant(OTHER_TENANT_ID)).toEqual({ kind: 'DATABASE', database: 'tenant_big' });
      expect(await directory.locationOfTenant(TenantId('00000000-0000-7000-a000-0000000000c5'))).toBeUndefined();
      expect(await directory.locationOfTenant(TenantId('not-an-id'))).toBeUndefined();
      expect((await directory.databaseLocations()).sort((x, y) => (x.kind === 'DATABASE' && y.kind === 'DATABASE' ? x.database.localeCompare(y.database) : 0))).toEqual([
        { kind: 'DATABASE', database: 'tenant_big' },
        { kind: 'DATABASE', database: 'tenant_bigger' },
      ]);
    });

    it('refuses a stored location it cannot serve instead of guessing one', async () => {
      const collection = db.directory.collection(DIRECTORY_COLLECTIONS.tenants);
      await collection.deleteMany({});
      await collection.insertMany([
        { _id: toBinary(TEST_TENANT_ID) as never, slug: 'default', status: 'ACTIVE', version: 1, location: { kind: 'CLUSTER' } },
        { _id: toBinary(OTHER_TENANT_ID) as never, slug: 'big', status: 'ACTIVE', version: 1, location: { kind: 'DATABASE' } },
      ]);
      await expect(directory.locationOfTenant(TEST_TENANT_ID)).rejects.toThrow(TenantLocationError);
      await expect(directory.locationOfTenant(OTHER_TENANT_ID)).rejects.toThrow(TenantLocationError);
    });
  });
});
