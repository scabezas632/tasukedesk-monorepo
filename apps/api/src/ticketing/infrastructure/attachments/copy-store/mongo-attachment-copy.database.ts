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
import { SIGNATURE_ATTACHMENTS_COLLECTION } from '../../../../products/infrastructure/persistence/signature-attachment.schema.js';
import type { SignatureAttachmentDoc } from '../../../../products/infrastructure/persistence/signature-attachment.schema.js';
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

/** A row in the asked states (`PENDING`, `LINKED`, `EXPIRING`) always has its SHA-256: only an `EXPIRED` one lost it (ADR-0072 §8), and it has no content to copy. */
type CopyableRow = Pick<AttachmentDoc, '_id' | 'type' | 'size' | 'state'> & { sha256: string };
/** A quick reply's own file always has its SHA-256 (ADR-0080 §7). */
type CopyableCannedFile = Pick<CannedResponseAttachmentDoc, '_id' | 'type' | 'size' | 'sha256'>;
/** A file of a product's signature with its bytes, attached or detached (ADR-0087 §5): `SIGNATURE_FILE_WITH_BYTES` reads only rows with a SHA-256. */
type CopyableSignatureFile = Pick<SignatureAttachmentDoc, '_id' | 'type' | 'size'> & { sha256: string; expiryState?: string };

/** The states of a signature file its retention claimed (`EXPIRING`) or purged (`EXPIRED`); a kept one has no `expiryState`. */
const SIGNATURE_FILE_EXPIRY_STATES: readonly string[] = [AttachmentState.EXPIRING, AttachmentState.EXPIRED];

/**
 * A signature file that still has its bytes: attached or detached, in `states` as an `attachments` row would be, so one its retention claimed comes only when the
 * caller asks for `EXPIRING` and a purged one (ADR-0072 §7-§8 applied to it: its id without bytes, name or hash) never. A row without a hash has nothing to copy.
 */
const signatureFilesWithBytes = (states: readonly string[]) => ({ sha256: { $type: 'string' as const, $ne: '' }, expiryState: { $nin: SIGNATURE_FILE_EXPIRY_STATES.filter((state) => !states.includes(state)) } });

/**
 * What `attachments copy-store` reads and writes in MongoDB, outside any tenant (like `migrate` and `doctor`, it serves the whole installation): the
 * organizations of the directory, the `attachments` rows, the quick replies' files (`canned_response_attachments`, ADR-0080 §7) and the files of the products'
 * signatures (`product_signature_attachments`, ADR-0087 §5) of each one in its location, and the checkpoints. Every read of rows asks for the organization's
 * `tenantId`, so an organization of a shared database never sees another one's rows. It writes only its checkpoints.
 *
 * It answers the registry of the tenants' locations too, so the GridFS store finds each organization's database the way the API does.
 */
export class MongoAttachmentCopyDatabase implements AttachmentCopySource, AttachmentCopyCheckpoints, TenantLocationDirectory {
  /** The organization whose work is in progress, for a step that reads through the models: this class reads each organization by its id. */
  readonly tenants = new TenantContext();
  private readonly models: TenantModels;

  constructor(
    private readonly shared: Connection,
    private readonly directory: Connection,
    private readonly clock: Clock,
  ) {
    this.models = new TenantModels(shared, directory, this.tenants, this);
  }

  /** Opens its own connection to `uri` (no indexes, no empty collections, no migrations): the command changes nothing but its checkpoints and the current store. */
  static async open(uri: string, options: { readonly serverSelectionTimeoutMs: number; readonly clock: Clock }): Promise<MongoAttachmentCopyDatabase> {
    const shared = await mongoose.createConnection(uri, { serverSelectionTimeoutMS: options.serverSelectionTimeoutMs, autoIndex: false, autoCreate: false }).asPromise();
    return new MongoAttachmentCopyDatabase(shared, shared.useDb(directoryDatabaseOf(uri), { useCache: true }), options.clock);
  }

  /** The registry of the tenants' locations over this connection, for the GridFS store and the steps of other contexts. */
  tenantModels(): TenantModels {
    return this.models;
  }

  async organizations(): Promise<readonly TenantId[]> {
    const tenants = await this.directory.collection(DIRECTORY_COLLECTIONS.tenants).find({}, { projection: { _id: 1 } }).sort({ _id: 1 }).toArray();
    return tenants.map((tenant) => TenantId(fromBinary(tenant._id as unknown as Binary)));
  }

  /**
   * The `attachments` rows in `states`, the files of the quick replies (ADR-0080 §7, which have no state: a row exists while its reply keeps the file) and the
   * signature files that still have their bytes (ADR-0087 §5, attached or detached), merged in ONE `_id` order (UUIDv7, unique across the three), so one
   * checkpoint per organization covers every collection. Each is asked for its first `limit` after `after`, and the merge keeps the first `limit` of all:
   * nothing is skipped.
   */
  async rowsAfter(tenantId: TenantId, after: string | undefined, states: readonly string[], limit: number): Promise<readonly CopyableAttachment[]> {
    const connection = await this.connectionOf(tenantId);
    const filter = { tenantId: toBinary(tenantId), ...(after === undefined ? {} : { _id: { $gt: toBinary(after) } }) };
    const projection = { _id: 1, type: 1, size: 1, sha256: 1, state: 1, expiryState: 1 };
    const [attachments, cannedFiles, signatureFiles] = await Promise.all([
      connection.collection<CopyableRow>(ATTACHMENTS_COLLECTION).find({ ...filter, state: { $in: [...states] } }, { projection }).sort({ _id: 1 }).limit(limit).toArray(),
      connection.collection<CopyableCannedFile>(CANNED_RESPONSE_ATTACHMENTS_COLLECTION).find(filter, { projection }).sort({ _id: 1 }).limit(limit).toArray(),
      connection.collection<CopyableSignatureFile>(SIGNATURE_ATTACHMENTS_COLLECTION).find({ ...filter, ...signatureFilesWithBytes(states) }, { projection }).sort({ _id: 1 }).limit(limit).toArray(),
    ]);
    return [...attachments, ...cannedFiles, ...signatureFiles]
      .map((row: CopyableRow | CopyableCannedFile | CopyableSignatureFile) => ({
        attachmentId: fromBinary(row._id),
        type: row.type,
        size: row.size,
        sha256: row.sha256,
        ...(('state' in row && row.state === AttachmentState.EXPIRING) || ('expiryState' in row && row.expiryState === AttachmentState.EXPIRING) ? { claimed: true as const } : {}),
      }))
      .sort((a, b) => a.attachmentId.localeCompare(b.attachmentId))
      .slice(0, limit);
  }

  /**
   * The state of an `attachments` row; a quick reply's file counts as `LINKED` (kept, copyable) while its row exists, and a signature file while it has its
   * bytes. A signature file its retention claimed or purged answers its `expiryState` (`EXPIRING`, `EXPIRED`), and one without a hash `EXPIRED`: not
   * copyable, so a copy written meanwhile is withdrawn.
   */
  async stateOf(tenantId: TenantId, attachmentId: string): Promise<string | undefined> {
    const connection = await this.connectionOf(tenantId);
    const key = { _id: toBinary(attachmentId), tenantId: toBinary(tenantId) };
    const row = await connection.collection<Pick<AttachmentDoc, '_id' | 'state'>>(ATTACHMENTS_COLLECTION).findOne(key, { projection: { state: 1 } });
    if (row !== null) return row.state;
    const cannedFile = await connection.collection<Pick<CannedResponseAttachmentDoc, '_id'>>(CANNED_RESPONSE_ATTACHMENTS_COLLECTION).findOne(key, { projection: { _id: 1 } });
    if (cannedFile !== null) return AttachmentState.LINKED;
    const signatureFile = await connection
      .collection<Pick<SignatureAttachmentDoc, '_id' | 'sha256'> & { expiryState?: string | null }>(SIGNATURE_ATTACHMENTS_COLLECTION)
      .findOne(key, { projection: { sha256: 1, expiryState: 1 } });
    if (signatureFile === null) return undefined;
    if (typeof signatureFile.expiryState === 'string' && SIGNATURE_FILE_EXPIRY_STATES.includes(signatureFile.expiryState)) return signatureFile.expiryState;
    return typeof signatureFile.sha256 === 'string' && signatureFile.sha256 !== '' ? AttachmentState.LINKED : AttachmentState.EXPIRED;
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
