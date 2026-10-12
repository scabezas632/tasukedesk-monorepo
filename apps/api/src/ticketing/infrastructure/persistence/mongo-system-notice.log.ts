import { createHash } from 'node:crypto';
import { Schema } from 'mongoose';
import { isDuplicateKey } from '../../../shared/infrastructure/persistence/mongo-errors.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import type { NoticeChange, SystemNoticeLog, SystemNoticeQuota, SystemNoticeRecord } from '../../application/ports/system-notice.log.js';
import type { SystemNoticeKind } from '../../application/system-notice.policy.js';

export const SYSTEM_NOTICES_COLLECTION = 'system_notices';
export const SYSTEM_NOTICE_QUOTAS_COLLECTION = 'system_notice_quotas';

/** One automatic notice of one ticket (ADR-0050 §4.4, ADR-0035 §3): ids, a status and a closed reason. No address, no text. */
export interface SystemNoticeDoc {
  _id: Binary;
  tenantId: Binary;
  ticketId: Binary;
  kind: string;
  productId: Binary;
  status: string;
  reason: string | null;
  admitted: boolean;
  handedOver: number;
  createdAt: Date;
  settledAt: Date | null;
}

export const SystemNoticeSchema = new Schema<SystemNoticeDoc>(
  {
    _id: { type: Schema.Types.UUID, required: true },
    tenantId: { type: Schema.Types.UUID, required: true },
    ticketId: { type: Schema.Types.UUID, required: true },
    kind: { type: String, required: true },
    productId: { type: Schema.Types.UUID, required: true },
    status: { type: String, required: true },
    reason: { type: String, default: null },
    admitted: { type: Boolean, required: true },
    handedOver: { type: Number, required: true },
    createdAt: { type: Date, required: true },
    settledAt: { type: Date, default: null },
  },
  { collection: SYSTEM_NOTICES_COLLECTION, versionKey: false, timestamps: false },
);
// The conditional write that makes a notice unique per ticket and kind.
SystemNoticeSchema.index({ tenantId: 1, ticketId: 1, kind: 1 }, { unique: true });

/** The notices of one recipient of one product and kind, in the last window (ADR-0050 §4.5): the recipient only as a SHA-256 of its normalized address. */
export interface SystemNoticeQuotaDoc {
  tenantId: Binary;
  key: string;
  stamps: Date[];
}

export const SystemNoticeQuotaSchema = new Schema<SystemNoticeQuotaDoc>(
  {
    tenantId: { type: Schema.Types.UUID, required: true },
    key: { type: String, required: true },
    stamps: { type: [Date], default: [] },
  },
  { collection: SYSTEM_NOTICE_QUOTAS_COLLECTION, versionKey: false, timestamps: false },
);
SystemNoticeQuotaSchema.index({ tenantId: 1, key: 1 }, { unique: true });

const recordOf = (doc: SystemNoticeDoc): SystemNoticeRecord => ({
  id: fromBinary(doc._id),
  ticketId: fromBinary(doc.ticketId),
  kind: doc.kind as SystemNoticeKind,
  productId: fromBinary(doc.productId),
  status: doc.status as SystemNoticeRecord['status'],
  reason: doc.reason as SystemNoticeRecord['reason'],
  admitted: doc.admitted,
  handedOver: doc.handedOver,
  createdAt: doc.createdAt,
});

/** `SystemNoticeLog` behind the tenant chokepoint: `open` is an upsert on the unique `(ticketId, kind)`; every other change is conditional on PENDING. */
export class MongoSystemNoticeLog implements SystemNoticeLog {
  constructor(private readonly notices: TenantScopedCollection<SystemNoticeDoc>) {}

  async open(input: { readonly id: string; readonly ticketId: string; readonly kind: SystemNoticeKind; readonly productId: string; readonly at: Date }): Promise<SystemNoticeRecord> {
    const filter = { ticketId: toBinary(input.ticketId), kind: input.kind };
    const insert = { $setOnInsert: { _id: toBinary(input.id), productId: toBinary(input.productId), status: 'PENDING', reason: null, admitted: false, handedOver: 0, createdAt: input.at, settledAt: null } };
    try {
      const doc = await this.notices.findOneAndUpdate(filter, insert, { upsert: true });
      if (doc !== null) return recordOf(doc);
    } catch (error) {
      if (!isDuplicateKey(error)) throw error; // two runs opened it at once: the other one wrote it
    }
    const found = await this.notices.findOne(filter);
    if (found === null) throw new Error('A system notice that was just written is not there');
    return recordOf(found);
  }

  admit(id: string): Promise<boolean> {
    return this.pending(id, { $set: { admitted: true } });
  }

  handOver(id: string): Promise<boolean> {
    return this.pending(id, { $inc: { handedOver: 1 } });
  }

  settle(id: string, change: NoticeChange): Promise<boolean> {
    return this.pending(id, { $set: { status: change.status, reason: change.status === 'SENT' ? null : change.reason, settledAt: change.at } });
  }

  private async pending(id: string, update: Record<string, unknown>): Promise<boolean> {
    const canonical = canonicalUuid(id);
    if (canonical === undefined) return false;
    const result = await this.notices.updateOne({ _id: toBinary(canonical), status: 'PENDING' }, update);
    return result.matchedCount === 1;
  }
}

/**
 * `SystemNoticeQuota` in Mongo, shared by the replicas (ADR-0050 §4.5). One document per recipient, product and kind holds the instants admitted within the
 * window: the old ones are pulled, then one atomic update pushes the new instant only while fewer than `limit` remain. Two first admissions at once race on the
 * unique key: the loser asks again against the document the winner wrote. It runs outside any transaction (a duplicate key would abort it).
 */
export class MongoSystemNoticeQuota implements SystemNoticeQuota {
  constructor(
    private readonly quotas: TenantScopedCollection<SystemNoticeQuotaDoc>,
    private readonly options: { readonly limit: number; readonly windowMs: number },
  ) {}

  async admit(input: { readonly productId: string; readonly kind: SystemNoticeKind; readonly recipient: string; readonly at: Date }): Promise<boolean> {
    const key = createHash('sha256').update(`${input.productId}:${input.kind}:${input.recipient.trim().toLowerCase()}`).digest('hex');
    await this.quotas.updateOne({ key }, { $pull: { stamps: { $lte: new Date(input.at.getTime() - this.options.windowMs) } } });
    for (let attempt = 1; ; attempt += 1) {
      try {
        const doc = await this.quotas.findOneAndUpdate({ key, [`stamps.${this.options.limit - 1}`]: { $exists: false } }, { $push: { stamps: input.at } }, { upsert: true, outsideTransaction: true });
        return doc !== null;
      } catch (error) {
        // The document is there and full (or a first admission won the race to write it: asked once more against it).
        if (!isDuplicateKey(error)) throw error;
        if (attempt >= 2) return false;
      }
    }
  }
}
