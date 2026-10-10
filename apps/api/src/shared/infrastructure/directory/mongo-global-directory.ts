import type { Connection } from 'mongoose';
import { None, Some } from '../../kernel/result.js';
import type { Option } from '../../kernel/result.js';
import { TenantId } from '../../kernel/tenant-id.js';
import { isCanonicalUuid } from '../../kernel/uuid.js';
import { isDuplicateKeyOn } from '../persistence/mongo-errors.js';
import { TenantIsolationError } from '../persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../persistence/uuid-binary.js';
import type { Binary } from '../persistence/uuid-binary.js';
import type { TenantContext } from '../tenancy/tenant-context.js';
import { DIRECTORY_COLLECTIONS } from './directory.schema.js';
import type { DirectoryModels } from './directory.schema.js';
import type { DirectoryAgentIdentities, DirectoryApiKeyEntry, DirectoryProductEntry, GlobalDirectory, ProductRecording } from './global-directory.js';

const tenantOf = (doc: { tenantId: Binary } | null): Option<TenantId> => (doc === null ? None : Some(TenantId(fromBinary(doc.tenantId))));

/** The key of an agent identity: the tenant first (Q1), as JSON so that no provider or subject can be read as another. */
const identityKey = (tenantId: TenantId, provider: string, subject: string): string => JSON.stringify([tenantId, provider, subject]);

/**
 * The global directory over its own database (ADR-0030 §3). Writes go through the models of the directory connection, which share the client and the
 * ambient transaction of the tenants' data (Mongoose's AsyncLocalStorage), so an entry commits or rolls back with the aggregate it describes. Reads are
 * by key, with the tenant as the only answer.
 */
export class MongoGlobalDirectory implements GlobalDirectory {
  constructor(
    private readonly models: DirectoryModels,
    /** The directory connection, for the one read of a collection another context owns (`tenants`, written by the tenancy context). */
    private readonly connection: Connection,
    private readonly tenants: Pick<TenantContext, 'current'>,
  ) {}

  async tenantOfProduct(productId: string): Promise<Option<TenantId>> {
    if (!isCanonicalUuid(productId)) return None; // a BSON UUID would throw on it
    return tenantOf(await this.models.products.findById(toBinary(productId), { tenantId: 1 }).lean<{ tenantId: Binary }>().exec());
  }

  async tenantOfApiKey(secretHash: string): Promise<Option<TenantId>> {
    return tenantOf(await this.models.apiKeys.findById(secretHash, { tenantId: 1 }).lean<{ tenantId: Binary }>().exec());
  }

  async isTenant(tenantId: TenantId): Promise<boolean> {
    if (!isCanonicalUuid(tenantId)) return false;
    return (await this.connection.collection(DIRECTORY_COLLECTIONS.tenants).countDocuments({ _id: toBinary(tenantId) as never }, { limit: 1 })) > 0;
  }

  async tenantOfSessionToken(tokenHash: string): Promise<Option<TenantId>> {
    const doc = await this.connection.collection(DIRECTORY_COLLECTIONS.agentSessions).findOne({ $or: [{ tokenHash }, { retiredHashes: tokenHash }] }, { projection: { tenantId: 1 } });
    return tenantOf(doc as { tenantId: Binary } | null);
  }

  async anyActiveProductAllows(origin: string): Promise<boolean> {
    return (await this.models.products.exists({ allowedOrigins: origin, active: true }).exec()) !== null;
  }

  async recordProduct(entry: DirectoryProductEntry): Promise<ProductRecording> {
    const tenantId = toBinary(this.tenants.current());
    const productId = toBinary(entry.productId);
    await this.upsertOwned(() => this.models.products.updateOne({ _id: productId, tenantId }, { $set: { active: entry.active, allowedOrigins: [...entry.allowedOrigins] } }, { upsert: true }).exec(), 'product');
    if (entry.issuer !== null) {
      try {
        // Matches only this product's own entry: an issuer held by another product makes the upsert insert a second `_id`, which the store refuses.
        await this.models.customerIssuers.updateOne({ _id: entry.issuer, productId }, { $set: { tenantId } }, { upsert: true }).exec();
      } catch (error) {
        if (isDuplicateKeyOn(error, '_id')) return 'ISSUER_TAKEN';
        throw error;
      }
    }
    await this.models.customerIssuers.deleteMany({ productId, ...(entry.issuer === null ? {} : { _id: { $ne: entry.issuer } }) }).exec(); // the issuer it stopped using is free again
    return 'RECORDED';
  }

  async recordApiKey(entry: DirectoryApiKeyEntry): Promise<void> {
    const tenantId = toBinary(this.tenants.current());
    await this.upsertOwned(() => this.models.apiKeys.updateOne({ _id: entry.secretHash, tenantId }, { $set: { apiKeyId: toBinary(entry.apiKeyId) } }, { upsert: true }).exec(), 'API key');
  }

  async recordAgentIdentities(entry: DirectoryAgentIdentities): Promise<void> {
    const tenant = this.tenants.current();
    const [tenantId, agentId] = [toBinary(tenant), toBinary(entry.agentId)];
    const keys = entry.identities.map(({ provider, subject }) => identityKey(tenant, provider, subject));
    await this.models.agentIdentities.deleteMany({ tenantId, agentId, _id: { $nin: keys } }).exec();
    for (const { provider, subject } of entry.identities) {
      // The key embeds the tenant, so it can never name another tenant's entry; within the tenant the agents' own unique index decides who holds an identity.
      await this.models.agentIdentities.updateOne({ _id: identityKey(tenant, provider, subject) }, { $set: { tenantId, agentId, provider, subject } }, { upsert: true }).exec();
    }
  }

  /** An upsert filtered by key AND tenant: a key of another tenant makes it insert a second `_id`, which is refused as the isolation fault it is. */
  private async upsertOwned(write: () => Promise<unknown>, what: string): Promise<void> {
    try {
      await write();
    } catch (error) {
      if (isDuplicateKeyOn(error, '_id')) throw new TenantIsolationError(`A ${what} of another tenant cannot be recorded in this one`);
      throw error;
    }
  }
}
