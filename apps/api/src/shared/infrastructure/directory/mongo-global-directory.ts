import type { Connection } from 'mongoose';
import { None, Some } from '../../kernel/result.js';
import type { Option } from '../../kernel/result.js';
import { TenantId } from '../../kernel/tenant-id.js';
import { isCanonicalUuid } from '../../kernel/uuid.js';
import { isDuplicateKeyOn } from '../persistence/mongo-errors.js';
import { TenantIsolationError } from '../persistence/tenant-scoped-collection.js';
import { storedLocationOf } from '../persistence/tenant-models.js';
import type { DataLocation } from '../persistence/tenant-models.js';
import { fromBinary, toBinary } from '../persistence/uuid-binary.js';
import type { Binary } from '../persistence/uuid-binary.js';
import type { TenantContext } from '../tenancy/tenant-context.js';
import { DIRECTORY_COLLECTIONS } from './directory.schema.js';
import type { CustomerIssuerDoc, DirectoryModels } from './directory.schema.js';
import type {
  AgentIdentitiesRecording,
  DirectoryAgentIdentities,
  DirectoryApiKeyEntry,
  DirectoryMonitoringKeyEntry,
  DirectoryOrganization,
  DirectoryPersonalAccessTokenEntry,
  DirectoryProductEntry,
  DirectoryProductGroupEntry,
  DirectoryTenantStatus,
  GlobalDirectory,
  IssuerRecording,
} from './global-directory.js';

/** A tenant slug is a DNS label (ADR-0030 §7). */
const MAX_SLUG = 63;

/** How often a key is written again after a concurrent writer of the same owner inserted it first: the next attempt finds it and updates it. */
const MAX_UPSERT_ATTEMPTS = 3;

const tenantOf = (doc: { tenantId: Binary } | null): Option<TenantId> => (doc === null ? None : Some(TenantId(fromBinary(doc.tenantId))));

const uuidOf = (binary: Binary | undefined): string | undefined => (binary === undefined ? undefined : fromBinary(binary));

type IssuerHolder = Pick<CustomerIssuerDoc, 'ownerKind' | 'productId' | 'groupId'>;
const ISSUER_HOLDER = { ownerKind: 1, productId: 1, groupId: 1 } as const;
const productOwner = (productId: string): string => `PRODUCT:${productId}`;
const groupOwner = (groupId: string): string => `GROUP:${groupId}`;

/**
 * The owner of a stored issuer, as one text (ADR-0116 §1). A document stored before groups has a product id and no owner kind: it is the product's. One that names
 * no owner of its kind is nobody's that could ask, so it is never handed over (fails closed).
 */
const issuerOwnerOf = (holder: IssuerHolder): string => {
  if (holder.ownerKind === 'GROUP') return holder.groupId === undefined ? 'GROUP:?' : groupOwner(fromBinary(holder.groupId));
  return holder.productId === undefined ? 'PRODUCT:?' : productOwner(fromBinary(holder.productId));
};

/** The key of an agent identity: the tenant first (Q1), as JSON so that no provider or subject can be read as another. */
const identityKey = (tenantId: TenantId, provider: string, subject: string): string => JSON.stringify([tenantId, provider, subject]);

/**
 * Every database of its own any tenant lives in (ADR-0030 §2), each once, as the `tenants` collection of the directory records them. Shared by the
 * directory and the migration runner, which runs before any tenant is in context.
 */
export async function databaseLocationsIn(directory: Connection): Promise<DataLocation[]> {
  const databases = await directory.collection(DIRECTORY_COLLECTIONS.tenants).distinct('location.database', { 'location.kind': 'DATABASE' });
  return databases.map((database: unknown) => storedLocationOf({ kind: 'DATABASE', database }));
}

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

  async tenantOfGroup(groupId: string): Promise<Option<TenantId>> {
    if (!isCanonicalUuid(groupId)) return None; // a BSON UUID would throw on it
    return tenantOf(await this.models.productGroups.findById(toBinary(groupId), { tenantId: 1 }).lean<{ tenantId: Binary }>().exec());
  }

  async tenantOfApiKey(secretHash: string): Promise<Option<TenantId>> {
    return tenantOf(await this.models.apiKeys.findById(secretHash, { tenantId: 1 }).lean<{ tenantId: Binary }>().exec());
  }

  async tenantOfPersonalAccessToken(secretHash: string): Promise<Option<TenantId>> {
    return tenantOf(await this.models.personalAccessTokens.findById(secretHash, { tenantId: 1 }).lean<{ tenantId: Binary }>().exec());
  }

  async tenantOfMonitoringKey(secretHash: string): Promise<Option<TenantId>> {
    return tenantOf(await this.models.monitoringKeys.findById(secretHash, { tenantId: 1 }).lean<{ tenantId: Binary }>().exec());
  }

  async statusOfTenant(tenantId: TenantId): Promise<Option<DirectoryTenantStatus>> {
    if (!isCanonicalUuid(tenantId)) return None;
    // The status of the tenancy context's `Tenant`, read as stored: anything but ACTIVE is not worked in (fails closed).
    const doc = await this.connection.collection(DIRECTORY_COLLECTIONS.tenants).findOne({ _id: toBinary(tenantId) }, { projection: { status: 1 } });
    if (doc === null) return None;
    return Some(doc['status'] === 'ACTIVE' ? 'ACTIVE' : 'SUSPENDED');
  }

  /** Read outside any transaction (a driver collection): the committed location, which the registry keeps for the life of the process. */
  async locationOfTenant(tenantId: TenantId): Promise<DataLocation | undefined> {
    if (!isCanonicalUuid(tenantId)) return undefined;
    const doc = await this.connection.collection(DIRECTORY_COLLECTIONS.tenants).findOne({ _id: toBinary(tenantId) }, { projection: { location: 1 } });
    return doc === null ? undefined : storedLocationOf(doc['location']);
  }

  async databaseLocations(): Promise<DataLocation[]> {
    return databaseLocationsIn(this.connection);
  }

  async tenantOfSessionToken(tokenHash: string): Promise<Option<TenantId>> {
    const doc = await this.connection.collection(DIRECTORY_COLLECTIONS.agentSessions).findOne({ $or: [{ tokenHash }, { retiredHashes: tokenHash }] }, { projection: { tenantId: 1 } });
    return tenantOf(doc as { tenantId: Binary } | null);
  }

  async tenantOfSlug(slug: string): Promise<Option<TenantId>> {
    if (typeof slug !== 'string' || slug === '' || slug.length > MAX_SLUG) return None; // no slug is longer than a DNS label: nothing to ask
    const doc = await this.connection.collection(DIRECTORY_COLLECTIONS.tenants).findOne({ slug }, { projection: { _id: 1 } });
    return doc === null ? None : Some(TenantId(fromBinary(doc._id as unknown as Binary)));
  }

  async activeOrganizationOfSlug(slug: string): Promise<Option<DirectoryOrganization>> {
    if (typeof slug !== 'string' || slug === '' || slug.length > MAX_SLUG) return None;
    // The status of the tenancy context's `Tenant` (ACTIVE / SUSPENDED), read as stored: the directory does not import the aggregate.
    const doc = await this.connection.collection(DIRECTORY_COLLECTIONS.tenants).findOne({ slug, status: 'ACTIVE' }, { projection: { _id: 1, slug: 1, name: 1 } });
    if (doc === null) return None;
    return Some({ tenantId: TenantId(fromBinary(doc._id as unknown as Binary)), slug: String(doc['slug']), name: String(doc['name']) });
  }

  async anyActiveProductAllows(origin: string): Promise<boolean> {
    // Only a product of an ACTIVE organization counts (F84): its requests would be refused anyway. A status read as stored, anything but ACTIVE fails closed.
    return this.anyActiveTenantOf(await this.models.products.distinct('tenantId', { allowedOrigins: origin, active: true }).exec());
  }

  async anyGroupAllows(origin: string): Promise<boolean> {
    // As for products (F84): only a group of an ACTIVE organization counts.
    return this.anyActiveTenantOf(await this.models.productGroups.distinct('tenantId', { allowedOrigins: origin }).exec());
  }

  private async anyActiveTenantOf(owners: unknown[]): Promise<boolean> {
    if (owners.length === 0) return false;
    return (await this.connection.collection(DIRECTORY_COLLECTIONS.tenants).findOne({ _id: { $in: owners as never[] }, status: 'ACTIVE' }, { projection: { _id: 1 } })) !== null;
  }

  async recordProduct(entry: DirectoryProductEntry): Promise<IssuerRecording> {
    const tenantId = toBinary(this.tenants.current());
    const productId = toBinary(entry.productId);
    // The issuer's owner is checked before any write (F20), so a refusal leaves the directory as it was even without a unit of work.
    if (await this.issuerHeldByOther(entry.issuer, productOwner(entry.productId))) return 'ISSUER_TAKEN';
    const product = await this.upsertKey(
      () => this.models.products.updateOne({ _id: productId, tenantId }, { $set: { active: entry.active, allowedOrigins: [...entry.allowedOrigins] } }, { upsert: true }).exec(),
      async () => uuidOf((await this.models.products.findById(productId, { tenantId: 1 }).session(null).lean<{ tenantId: Binary }>().exec())?.tenantId),
      fromBinary(tenantId),
    );
    if (product === 'OTHER_OWNER') throw new TenantIsolationError('A product of another tenant cannot be recorded in this one');
    if (entry.issuer !== null) {
      // Matches only this product's own entry (never a group's, whose kind is GROUP): an issuer held by another owner makes the upsert insert a second `_id`,
      // which the store refuses.
      const recorded = await this.upsertIssuer(entry.issuer, { productId, ownerKind: { $ne: 'GROUP' } }, { tenantId, ownerKind: 'PRODUCT' }, productOwner(entry.productId));
      if (recorded === 'OTHER_OWNER') return 'ISSUER_TAKEN'; // taken by a concurrent writer after the check: only the unit of work undoes the product entry
    }
    await this.models.customerIssuers.deleteMany({ productId, ...(entry.issuer === null ? {} : { _id: { $ne: entry.issuer } }) }).exec(); // the issuer it stopped using is free again
    return 'RECORDED';
  }

  async recordGroup(entry: DirectoryProductGroupEntry): Promise<IssuerRecording> {
    const tenantId = toBinary(this.tenants.current());
    const groupId = toBinary(entry.groupId);
    // As for a product (F20): the issuer's owner is checked before any write, of products and groups alike (ADR-0116 §1).
    if (await this.issuerHeldByOther(entry.issuer, groupOwner(entry.groupId))) return 'ISSUER_TAKEN';
    const recordedGroup = await this.upsertKey(
      () => this.models.productGroups.updateOne({ _id: groupId, tenantId }, { $set: { allowedOrigins: [...entry.allowedOrigins] } }, { upsert: true }).exec(),
      async () => uuidOf((await this.models.productGroups.findById(groupId, { tenantId: 1 }).session(null).lean<{ tenantId: Binary }>().exec())?.tenantId),
      fromBinary(tenantId),
    );
    if (recordedGroup === 'OTHER_OWNER') throw new TenantIsolationError('A product group of another tenant cannot be recorded in this one');
    if (entry.issuer !== null) {
      // Matches only this group's own entry: an issuer held by a product or another group makes the upsert insert a second `_id`, which the store refuses.
      const recorded = await this.upsertIssuer(entry.issuer, { ownerKind: 'GROUP', groupId }, { tenantId }, groupOwner(entry.groupId));
      if (recorded === 'OTHER_OWNER') return 'ISSUER_TAKEN'; // taken by a concurrent writer after the check: only the unit of work undoes the group entry
    }
    await this.models.customerIssuers.deleteMany({ ownerKind: 'GROUP', groupId, ...(entry.issuer === null ? {} : { _id: { $ne: entry.issuer } }) }).exec(); // the issuer it stopped using is free again
    return 'RECORDED';
  }

  async forgetGroup(groupId: string): Promise<void> {
    const [tenantId, group] = [toBinary(this.tenants.current()), toBinary(groupId)];
    await this.models.productGroups.deleteOne({ _id: group, tenantId }).exec();
    await this.models.customerIssuers.deleteMany({ ownerKind: 'GROUP', groupId: group, tenantId }).exec();
  }

  /** Whether an owner other than `owner` (a product or a group, of any tenant) holds `issuer` now. */
  private async issuerHeldByOther(issuer: string | null, owner: string): Promise<boolean> {
    if (issuer === null) return false;
    const holder = await this.models.customerIssuers.findById(issuer, ISSUER_HOLDER).lean<IssuerHolder>().exec();
    return holder !== null && issuerOwnerOf(holder) !== owner;
  }

  /** The issuer upserted on a filter that names its owner, so it never takes over another owner's entry. */
  private upsertIssuer(issuer: string, ownedBy: Record<string, unknown>, set: Record<string, unknown>, owner: string): Promise<'WRITTEN' | 'OTHER_OWNER'> {
    return this.upsertKey(
      () => this.models.customerIssuers.updateOne({ _id: issuer, ...ownedBy }, { $set: set }, { upsert: true }).exec(),
      async () => {
        const holder = await this.models.customerIssuers.findById(issuer, ISSUER_HOLDER).session(null).lean<IssuerHolder>().exec();
        return holder === null ? undefined : issuerOwnerOf(holder);
      },
      owner,
    );
  }

  async recordApiKey(entry: DirectoryApiKeyEntry): Promise<void> {
    const tenantId = toBinary(this.tenants.current());
    const recorded = await this.upsertKey(
      () => this.models.apiKeys.updateOne({ _id: entry.secretHash, tenantId }, { $set: { apiKeyId: toBinary(entry.apiKeyId) } }, { upsert: true }).exec(),
      async () => uuidOf((await this.models.apiKeys.findById(entry.secretHash, { tenantId: 1 }).session(null).lean<{ tenantId: Binary }>().exec())?.tenantId),
      fromBinary(tenantId),
    );
    if (recorded === 'OTHER_OWNER') throw new TenantIsolationError('An API key of another tenant cannot be recorded in this one');
  }

  async recordPersonalAccessToken(entry: DirectoryPersonalAccessTokenEntry): Promise<void> {
    const tenantId = toBinary(this.tenants.current());
    const recorded = await this.upsertKey(
      () => this.models.personalAccessTokens.updateOne({ _id: entry.secretHash, tenantId }, { $set: { personalAccessTokenId: toBinary(entry.personalAccessTokenId) } }, { upsert: true }).exec(),
      async () => uuidOf((await this.models.personalAccessTokens.findById(entry.secretHash, { tenantId: 1 }).session(null).lean<{ tenantId: Binary }>().exec())?.tenantId),
      fromBinary(tenantId),
    );
    if (recorded === 'OTHER_OWNER') throw new TenantIsolationError('A personal access token of another tenant cannot be recorded in this one');
  }

  async recordMonitoringKey(entry: DirectoryMonitoringKeyEntry): Promise<void> {
    const tenantId = toBinary(this.tenants.current());
    const recorded = await this.upsertKey(
      () => this.models.monitoringKeys.updateOne({ _id: entry.secretHash, tenantId }, { $set: { connectionId: toBinary(entry.connectionId) } }, { upsert: true }).exec(),
      async () => uuidOf((await this.models.monitoringKeys.findById(entry.secretHash, { tenantId: 1 }).session(null).lean<{ tenantId: Binary }>().exec())?.tenantId),
      fromBinary(tenantId),
    );
    if (recorded === 'OTHER_OWNER') throw new TenantIsolationError('A monitoring key of another tenant cannot be recorded in this one');
  }

  async forgetProduct(productId: string): Promise<void> {
    const [tenantId, product] = [toBinary(this.tenants.current()), toBinary(productId)];
    await this.models.products.deleteOne({ _id: product, tenantId }).exec();
    await this.models.customerIssuers.deleteMany({ productId: product, tenantId }).exec();
  }

  async forgetApiKeys(secretHashes: readonly string[]): Promise<void> {
    if (secretHashes.length === 0) return;
    await this.models.apiKeys.deleteMany({ _id: { $in: [...secretHashes] }, tenantId: toBinary(this.tenants.current()) }).exec();
  }

  async recordAgentIdentities(entry: DirectoryAgentIdentities): Promise<AgentIdentitiesRecording> {
    const tenant = this.tenants.current();
    const [tenantId, agentId] = [toBinary(tenant), toBinary(entry.agentId)];
    const keys = entry.identities.map(({ provider, subject }) => identityKey(tenant, provider, subject));
    // Every owner is checked before any write (F18), so a refusal leaves the directory as it was even without a unit of work.
    const held = new Set((await this.models.agentIdentities.find({ _id: { $in: keys }, agentId: { $ne: agentId } }, { _id: 1 }).lean<Array<{ _id: string }>>().exec()).map((doc) => doc._id));
    const taken = entry.identities.find((_, index) => held.has(keys[index] ?? ''));
    if (taken !== undefined) return { kind: 'IDENTITY_TAKEN', provider: taken.provider };
    await this.models.agentIdentities.deleteMany({ tenantId, agentId, _id: { $nin: keys } }).exec();
    for (const { provider, subject } of entry.identities) {
      // The key embeds the tenant, so it never names another tenant's entry; matching on the agent too, an identity another agent of the tenant holds is refused.
      const key = identityKey(tenant, provider, subject);
      const recorded = await this.upsertKey(
        () => this.models.agentIdentities.updateOne({ _id: key, agentId }, { $set: { tenantId, provider, subject } }, { upsert: true }).exec(),
        async () => uuidOf((await this.models.agentIdentities.findById(key, { agentId: 1 }).session(null).lean<{ agentId: Binary }>().exec())?.agentId),
        fromBinary(agentId),
      );
      if (recorded === 'OTHER_OWNER') return { kind: 'IDENTITY_TAKEN', provider }; // taken by a concurrent writer after the check: only the unit of work undoes what ran
    }
    return { kind: 'RECORDED' };
  }

  /**
   * An upsert whose filter names the key AND its owner. A duplicate `_id` means the key exists with another owner, or that a concurrent writer inserted it a moment
   * before (F16). The committed owner, read outside any transaction, tells them apart: another owner is `OTHER_OWNER`; the same owner (or none any more) is written
   * again, and this time the upsert finds the key. Inside a transaction the store has aborted it, so writing again fails with a transient error and the unit of work
   * is re-run whole, which then finds the entry. Other faults propagate.
   */
  private async upsertKey(write: () => Promise<unknown>, committedOwner: () => Promise<string | undefined>, owner: string): Promise<'WRITTEN' | 'OTHER_OWNER'> {
    for (let attempt = 1; ; attempt += 1) {
      try {
        await write();
        return 'WRITTEN';
      } catch (error) {
        if (!isDuplicateKeyOn(error, '_id')) throw error;
        const holder = await committedOwner();
        if (holder !== undefined && holder !== owner) return 'OTHER_OWNER';
        if (attempt >= MAX_UPSERT_ATTEMPTS) throw error;
      }
    }
  }
}
