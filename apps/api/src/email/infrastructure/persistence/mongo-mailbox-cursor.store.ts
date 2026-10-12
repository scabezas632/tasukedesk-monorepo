import { Schema } from 'mongoose';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { None, Some } from '../../../shared/kernel/result.js';
import type { Option } from '../../../shared/kernel/result.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import type { MailboxCursorStore, MailboxSyncState } from '../../application/ports/mailbox-cursor.store.js';

export const MAILBOX_SYNC_COLLECTION = 'mailbox_sync';

/** Where the poller of a mailbox is (ADR-0048 §2): the provider's cursor and the last read, keyed by the mailbox. Ids and instants only. */
export interface MailboxSyncDoc {
  _id: Binary;
  tenantId: Binary;
  cursor: string;
  lastSyncAt: Date;
}

export const MailboxSyncSchema = new Schema<MailboxSyncDoc>(
  {
    _id: { type: Schema.Types.UUID, required: true },
    tenantId: { type: Schema.Types.UUID, required: true },
    cursor: { type: String, required: true },
    lastSyncAt: { type: Date, required: true },
  },
  { collection: MAILBOX_SYNC_COLLECTION, versionKey: false, timestamps: false },
);

/** `MailboxCursorStore` behind the tenant chokepoint. Only the poller of a mailbox writes its row (the scheduler runs one at a time), so a plain upsert. */
export class MongoMailboxCursorStore implements MailboxCursorStore {
  constructor(private readonly states: TenantScopedCollection<MailboxSyncDoc>) {}

  async get(mailboxId: string): Promise<Option<MailboxSyncState>> {
    const id = canonicalUuid(mailboxId);
    if (id === undefined) return None;
    const doc = await this.states.findOne({ _id: toBinary(id) });
    return doc === null ? None : Some({ cursor: doc.cursor, lastSyncAt: doc.lastSyncAt });
  }

  async save(mailboxId: string, state: MailboxSyncState): Promise<void> {
    await this.states.updateOne({ _id: toBinary(mailboxId) }, { $set: { cursor: state.cursor, lastSyncAt: state.lastSyncAt } }, { upsert: true });
  }

  async lastSyncOf(mailboxIds: readonly string[]): Promise<ReadonlyMap<string, Date>> {
    const ids = mailboxIds.flatMap((id) => canonicalUuid(id) ?? []);
    if (ids.length === 0) return new Map();
    const docs = await this.states.find({ _id: { $in: ids.map(toBinary) } });
    return new Map(docs.map((doc) => [fromBinary(doc._id), doc.lastSyncAt]));
  }
}
