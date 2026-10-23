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
import { CANNED_RESPONSE_ATTACHMENTS_COLLECTION } from '../../../../canned-responses/infrastructure/persistence/canned-response-attachment.schema.js';
import type { CannedResponseAttachmentDoc } from '../../../../canned-responses/infrastructure/persistence/canned-response-attachment.schema.js';
import type { AttachmentCopyCheckpoints, AttachmentCopySource, CopyableAttachment, StorePair } from '../../../application/attachment-store-copy.js';
import { AttachmentState } from '../../../domain/attachment.js';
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
/** A quick reply's own file always has its SHA-256 (ADR-0080 §7). */
type CopyableCannedFile = Pick<CannedResponseAttachmentDoc, '_id' | 'type' | 'size' | 'sha256'>;

/**
 * What `attachments copy-store` reads and writes in MongoDB, outside any tenant (like `migrate` and `doctor`, it serves the whole installation): the
 * organizations of the directory, the `attachments` rows and the quick replies' files (`canned_response_attachments`, ADR-0080 §7) of each one in its location,
 * and the checkpoints. Every read of rows asks for the organization's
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

  /**
   * The copyable `attachments` rows and the files of the quick replies (ADR-0080 §7, which have no state: a row exists while its reply keeps the file), merged in
   * ONE `_id` order (UUIDv7, unique across both), so one checkpoint per organization covers both collections. Each is asked for its first `limit` after `after`,
   * and the merge keeps the first `limit` of both: nothing is skipped.
   */
  async rowsAfter(tenantId: TenantId, after: string | undefined, states: readonly string[], limit: number): Promise<readonly CopyableAttachment[]> {
    const connection = await this.connectionOf(tenantId);
    const filter = { tenantId: toBinary(tenantId), ...(after === undefined ? {} : { _id: { $gt: toBinary(after) } }) };
    const projection = { _id: 1, type: 1, size: 1, sha256: 1 };
    const [attachments, cannedFiles] = await Promise.all([
      connection.collection<CopyableRow>(ATTACHMENTS_COLLECTION).find({ ...filter, state: { $in: [...states] } }, { projection }).sort({ _id: 1 }).limit(limit).toArray(),
      connection.collection<CopyableCannedFile>(CANNED_RESPONSE_ATTACHMENTS_COLLECTION).find(filter, { projection }).sort({ _id: 1 }).limit(limit).toArray(),
    ]);
    return [...attachments, ...cannedFiles]
      .map((row) => ({ attachmentId: fromBinary(row._id), type: row.type, size: row.size, sha256: row.sha256 }))
      .sort((a, b) => a.attachmentId.localeCompare(b.attachmentId))
      .slice(0, limit);
  }

  /** The state of an `attachments` row; a quick reply's file counts as `LINKED` (kept, copyable) while its row exists. */
  async stateOf(tenantId: TenantId, attachmentId: string): Promise<string | undefined> {
    const connection = await this.connectionOf(tenantId);
    const key = { _id: toBinary(attachmentId), tenantId: toBinary(tenantId) };
    const row = await connection.collection<Pick<AttachmentDoc, '_id' | 'state'>>(ATTACHMENTS_COLLECTION).findOne(key, { projection: { state: 1 } });
    if (row !== null) return row.state;
    const cannedFile = await connection.collection<Pick<CannedResponseAttachmentDoc, '_id'>>(CANNED_RESPONSE_ATTACHMENTS_COLLECTION).findOne(key, { projection: { _id: 1 } });
    return cannedFile === null ? undefined : AttachmentState.LINKED;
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
