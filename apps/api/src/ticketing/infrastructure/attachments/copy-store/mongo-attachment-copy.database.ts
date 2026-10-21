import mongoose from 'mongoose';
import type { Connection } from 'mongoose';
import { directoryDatabaseOf } from '../../../../shared/infrastructure/directory/directory-database.js';
import { DIRECTORY_COLLECTIONS } from '../../../../shared/infrastructure/directory/directory.schema.js';
import { databaseLocationsIn } from '../../../../shared/infrastructure/directory/mongo-global-directory.js';
import { storedLocationOf, TenantModels } from '../../../../shared/infrastructure/persistence/tenant-models.js';
import type { DataLocation, TenantLocationDirectory } from '../../../../shared/infrastructure/persistence/tenant-models.js';
import { fromBinary, toBinary } from '../../../../shared/infrastructure/persistence/uuid-binary.js';
import type { Binary } from '../../../../shared/infrastructure/persistence/uuid-binary.js';
import { TenantContext } from '../../../../shared/infrastructure/tenancy/tenant-context.js';
import type { Clock } from '../../../../shared/kernel/clock.js';
import { TenantId } from '../../../../shared/kernel/tenant-id.js';
import { isCanonicalUuid } from '../../../../shared/kernel/uuid.js';
import type { AttachmentCopyCheckpoints, AttachmentCopySource, CopyableAttachment, StorePair } from '../../../application/attachment-store-copy.js';
import { ATTACHMENTS_COLLECTION } from '../../persistence/attachment.schema.js';
import type { AttachmentDoc } from '../../persistence/attachment.schema.js';

/**
 * The checkpoints of `attachments copy-store` (ADR-0072 §4 step 2): one document per organization and pair of stores, in the organization's own location
 * next to its `attachments`, so moving or restoring an organization carries where its copy stands. Ids and store identities only.
 */
export const ATTACHMENT_STORE_COPIES_COLLECTION = 'attachment_store_copies';

interface StoreCopyDoc {
  /** `<tenantId> <previous> -> <current>`: one checkpoint per organization and pair. */
  _id: string;
  tenantId: Binary;
  previous: string;
  current: string;
  lastAttachmentId: Binary;
  updatedAt: Date;
}

/** A copyable row (`PENDING` or `LINKED`) always has its SHA-256: only an `EXPIRED` one lost it (ADR-0072 §8), and it has no content to copy. */
type CopyableRow = Pick<AttachmentDoc, '_id' | 'type' | 'size'> & { sha256: string };

/**
 * What `attachments copy-store` reads and writes in MongoDB, outside any tenant (like `migrate` and `doctor`, it serves the whole installation): the
 * organizations of the directory, the `attachments` rows of each one in its location, and the checkpoints. Every read of rows asks for the organization's
 * `tenantId`, so an organization of a shared database never sees another one's rows. It writes only its checkpoints.
 *
 * It answers the registry of the tenants' locations too, so the GridFS store finds each organization's database the way the API does.
 */
export class MongoAttachmentCopyDatabase implements AttachmentCopySource, AttachmentCopyCheckpoints, TenantLocationDirectory {
  private readonly models: TenantModels;

  constructor(
    private readonly shared: Connection,
    private readonly directory: Connection,
    private readonly clock: Clock,
  ) {
    this.models = new TenantModels(shared, directory, new TenantContext(), this);
  }

  /** Opens its own connection to `uri` (no models, no indexes, no migrations): the command changes nothing but its checkpoints and the current store. */
  static async open(uri: string, options: { readonly serverSelectionTimeoutMs: number; readonly clock: Clock }): Promise<MongoAttachmentCopyDatabase> {
    const shared = await mongoose.createConnection(uri, { serverSelectionTimeoutMS: options.serverSelectionTimeoutMs, autoIndex: false }).asPromise();
    return new MongoAttachmentCopyDatabase(shared, shared.useDb(directoryDatabaseOf(uri), { useCache: true }), options.clock);
  }

  /** The registry of the tenants' locations over this connection, for the GridFS store. */
  tenantModels(): TenantModels {
    return this.models;
  }

  async organizations(): Promise<readonly TenantId[]> {
    const tenants = await this.directory.collection(DIRECTORY_COLLECTIONS.tenants).find({}, { projection: { _id: 1 } }).sort({ _id: 1 }).toArray();
    return tenants.map((tenant) => TenantId(fromBinary(tenant._id as unknown as Binary)));
  }

  async rowsAfter(tenantId: TenantId, after: string | undefined, states: readonly string[], limit: number): Promise<readonly CopyableAttachment[]> {
    const connection = await this.connectionOf(tenantId);
    const rows = await connection
      .collection<CopyableRow>(ATTACHMENTS_COLLECTION)
      .find(
        { tenantId: toBinary(tenantId), state: { $in: [...states] }, ...(after === undefined ? {} : { _id: { $gt: toBinary(after) } }) },
        { projection: { _id: 1, type: 1, size: 1, sha256: 1 } },
      )
      .sort({ _id: 1 })
      .limit(limit)
      .toArray();
    return rows.map((row) => ({ attachmentId: fromBinary(row._id), type: row.type, size: row.size, sha256: row.sha256 }));
  }

  async stateOf(tenantId: TenantId, attachmentId: string): Promise<string | undefined> {
    const connection = await this.connectionOf(tenantId);
    const row = await connection
      .collection<Pick<AttachmentDoc, '_id' | 'state'>>(ATTACHMENTS_COLLECTION)
      .findOne({ _id: toBinary(attachmentId), tenantId: toBinary(tenantId) }, { projection: { state: 1 } });
    return row?.state;
  }

  async lastCopied(tenantId: TenantId, pair: StorePair): Promise<string | undefined> {
    const doc = await (await this.checkpointsOf(tenantId)).findOne({ _id: checkpointIdOf(tenantId, pair) }, { projection: { lastAttachmentId: 1 } });
    return doc === null ? undefined : fromBinary(doc.lastAttachmentId);
  }

  async advance(tenantId: TenantId, pair: StorePair, attachmentId: string): Promise<void> {
    await (await this.checkpointsOf(tenantId)).updateOne(
      { _id: checkpointIdOf(tenantId, pair) },
      { $set: { tenantId: toBinary(tenantId), previous: pair.previous, current: pair.current, lastAttachmentId: toBinary(attachmentId), updatedAt: this.clock.now() } },
      { upsert: true },
    );
  }

  async locationOfTenant(tenantId: TenantId): Promise<DataLocation | undefined> {
    if (!isCanonicalUuid(tenantId)) return undefined;
    const doc = await this.directory.collection(DIRECTORY_COLLECTIONS.tenants).findOne({ _id: toBinary(tenantId) } as never, { projection: { location: 1 } });
    return doc === null ? undefined : storedLocationOf(doc['location']);
  }

  databaseLocations(): Promise<DataLocation[]> {
    return databaseLocationsIn(this.directory);
  }

  async close(): Promise<void> {
    await this.shared.close();
  }

  /** The connection of the organization's location, through the registry (which refuses a location that is not a valid database of its own). */
  private async connectionOf(tenantId: TenantId): Promise<Connection> {
    return this.models.connectionAt(await this.models.locationOf(tenantId));
  }

  private async checkpointsOf(tenantId: TenantId) {
    return (await this.connectionOf(tenantId)).collection<StoreCopyDoc>(ATTACHMENT_STORE_COPIES_COLLECTION);
  }
}

const checkpointIdOf = (tenantId: TenantId, pair: StorePair): string => `${tenantId} ${pair.previous} -> ${pair.current}`;
