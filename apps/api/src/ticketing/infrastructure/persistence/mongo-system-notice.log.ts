import { Schema } from 'mongoose';
import { isDuplicateKey } from '../../../shared/infrastructure/persistence/mongo-errors.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import type { KeyedHasher } from '../../../shared/application/keyed-hasher.js';
import { assertQuotaOptions } from '../../application/ports/system-notice.log.js';
import type { NoticeChange, OpenNotice, QuotaAnswer, QuotaPlace, SystemNoticeLog, SystemNoticeQuota, SystemNoticeRecord } from '../../application/ports/system-notice.log.js';
import type { SystemNoticeKind } from '../../application/system-notice.policy.js';

export const SYSTEM_NOTICES_COLLECTION = 'system_notices';
export const SYSTEM_NOTICE_QUOTAS_COLLECTION = 'system_notice_quotas';
/** The unique index of a notice per ticket, kind and window (ADR-0053 §5). */
export const SYSTEM_NOTICE_UNIQUE_INDEX = 'tenantId_1_ticketId_1_kind_1_windowKey_1';

/** One automatic notice of one ticket (ADR-0050 §4.4, ADR-0035 §3, ADR-0053 §5): ids, a status and a closed reason. No address, no text. */
export interface SystemNoticeDoc {
  _id: Binary;
  tenantId: Binary;
  ticketId: Binary;
  kind: string;
  /** ADR-0053 §5: the escalation window of an escalation notice (the id of the escalation that opened it); `null` (or absent, before it) for the others. */
  windowKey?: string | null;
  /** ADR-0085 §3: the rule of an automation notice; `null` for the other kinds, and absent on the records written before it. */
  ruleId?: Binary | null;
  /** ADR-0085 §9: an automation notice that stands for the escalation notice; absent (false) on every other record. */
  onEscalation?: boolean;
  productId: Binary;
  status: string;
  reason: string | null;
  admitted: boolean;
  handedOver: number;
  waitingSince: Date | null;
  createdAt: Date;
  settledAt: Date | null;
}

export const SystemNoticeSchema = new Schema<SystemNoticeDoc>(
  {
    _id: { type: Schema.Types.UUID, required: true },
    tenantId: { type: Schema.Types.UUID, required: true },
    ticketId: { type: Schema.Types.UUID, required: true },
    kind: { type: String, required: true },
    windowKey: { type: String, default: null },
    ruleId: { type: Schema.Types.UUID, default: null },
    onEscalation: { type: Boolean },
    productId: { type: Schema.Types.UUID, required: true },
    status: { type: String, required: true },
    reason: { type: String, default: null },
    admitted: { type: Boolean, required: true },
    handedOver: { type: Number, required: true },
    waitingSince: { type: Date, default: null },
    createdAt: { type: Date, required: true },
    settledAt: { type: Date, default: null },
  },
  { collection: SYSTEM_NOTICES_COLLECTION, versionKey: false, timestamps: false },
);
// The conditional write that makes a notice unique per ticket, kind and window (ADR-0053 §5): `null` for the notices that are once per ticket, which a missing
// field equals, so the records written before the window existed keep their uniqueness. The index per ticket and kind alone it replaces is dropped by the
// migration `2026-10-13-001-system-notices-window-key`.
SystemNoticeSchema.index({ tenantId: 1, ticketId: 1, kind: 1, windowKey: 1 }, { unique: true, name: SYSTEM_NOTICE_UNIQUE_INDEX });
// When a kind of notice last left for a ticket (ADR-0053 §4.4).
SystemNoticeSchema.index({ tenantId: 1, ticketId: 1, kind: 1, status: 1, settledAt: -1 });

/**
 * The places of one recipient of one product and kind in the last window (ADR-0050 §4.5): the recipient only as a keyed hash (HMAC with a key derived from the
 * sealing key), each place by the notice that holds it. `expiresAt` is a window after the latest place: the TTL index forgets a recipient nobody wrote to since.
 */
export interface SystemNoticeQuotaDoc {
  tenantId: Binary;
  key: string;
  places: Array<{ noticeId: string; at: Date }>;
  expiresAt: Date;
}

export const SystemNoticeQuotaSchema = new Schema<SystemNoticeQuotaDoc>(
  {
    tenantId: { type: Schema.Types.UUID, required: true },
    key: { type: String, required: true },
    places: { type: [new Schema({ noticeId: { type: String, required: true }, at: { type: Date, required: true } }, { _id: false })], default: [] },
    expiresAt: { type: Date, required: true },
  },
  { collection: SYSTEM_NOTICE_QUOTAS_COLLECTION, versionKey: false, timestamps: false },
);
SystemNoticeQuotaSchema.index({ tenantId: 1, key: 1 }, { unique: true });
SystemNoticeQuotaSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

/** The records a kind stands for: the escalation notice and the automation notices that replaced it (ADR-0085 §9); any other kind, itself. */
const kindFilter = (kind: SystemNoticeKind): Record<string, unknown> =>
  kind === 'ESCALATION_NOTICE' ? { $or: [{ kind }, { kind: 'AUTOMATION_NOTICE', onEscalation: true }] } : { kind };

const recordOf = (doc: SystemNoticeDoc): SystemNoticeRecord => ({
  id: fromBinary(doc._id),
  ticketId: fromBinary(doc.ticketId),
  kind: doc.kind as SystemNoticeKind,
  windowKey: doc.windowKey ?? null,
  ruleId: doc.ruleId === undefined || doc.ruleId === null ? null : fromBinary(doc.ruleId),
  onEscalation: doc.onEscalation === true,
  productId: fromBinary(doc.productId),
  status: doc.status as SystemNoticeRecord['status'],
  reason: doc.reason as SystemNoticeRecord['reason'],
  admitted: doc.admitted,
  handedOver: doc.handedOver,
  waitingSince: doc.waitingSince ?? null,
  createdAt: doc.createdAt,
});

/** `SystemNoticeLog` behind the tenant chokepoint: `open` is an upsert on the unique `(ticketId, kind, windowKey)`; every other change is conditional on PENDING. */
export class MongoSystemNoticeLog implements SystemNoticeLog {
  constructor(private readonly notices: TenantScopedCollection<SystemNoticeDoc>) {}

  async open(input: OpenNotice): Promise<SystemNoticeRecord> {
    // `windowKey: null` also matches a record written before the field existed: the same notice, never a second one.
    const filter = { ticketId: toBinary(input.ticketId), kind: input.kind, windowKey: input.windowKey ?? null };
    const insert = { $setOnInsert: { _id: toBinary(input.id), ruleId: input.ruleId === undefined || input.ruleId === null ? null : toBinary(input.ruleId), ...(input.onEscalation === true ? { onEscalation: true } : {}), productId: toBinary(input.productId), status: 'PENDING', reason: null, admitted: false, handedOver: 0, waitingSince: null, createdAt: input.at, settledAt: null } };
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

  async recordOf(ticketId: string, kind: SystemNoticeKind, windowKey: string | null): Promise<SystemNoticeRecord | undefined> {
    const canonical = canonicalUuid(ticketId);
    if (canonical === undefined) return undefined;
    const doc = await this.notices.findOne({ ticketId: toBinary(canonical), kind, windowKey });
    return doc === null ? undefined : recordOf(doc);
  }

  async lastSentAt(ticketId: string, kind: SystemNoticeKind): Promise<Date | undefined> {
    const canonical = canonicalUuid(ticketId);
    if (canonical === undefined) return undefined;
    const [latest] = await this.notices.find({ ticketId: toBinary(canonical), ...kindFilter(kind), status: 'SENT' }, { sort: { settledAt: -1 }, limit: 1 });
    return latest?.settledAt ?? undefined;
  }

  async uncertainOther(ticketId: string, kind: SystemNoticeKind, exceptId: string, since: Date): Promise<boolean> {
    const canonical = canonicalUuid(ticketId);
    const except = canonicalUuid(exceptId);
    if (canonical === undefined || except === undefined) return false;
    const [other] = await this.notices.find({ ticketId: toBinary(canonical), ...kindFilter(kind), status: 'PENDING', handedOver: { $gt: 0 }, createdAt: { $gte: since }, _id: { $ne: toBinary(except) } }, { limit: 1 });
    return other !== undefined;
  }

  async recordsOf(ticketId: string, kind: SystemNoticeKind, since: Date, ruleId?: string): Promise<SystemNoticeRecord[]> {
    const canonical = canonicalUuid(ticketId);
    const rule = ruleId === undefined ? undefined : canonicalUuid(ruleId);
    if (canonical === undefined || (ruleId !== undefined && rule === undefined)) return [];
    const docs = await this.notices.find({ ticketId: toBinary(canonical), kind, createdAt: { $gte: since }, ...(rule === undefined ? {} : { ruleId: toBinary(rule) }) });
    return docs.map(recordOf);
  }

  admit(id: string): Promise<boolean> {
    return this.pending(id, { $set: { admitted: true } });
  }

  handOver(id: string): Promise<boolean> {
    return this.pending(id, { $inc: { handedOver: 1 } });
  }

  async waitForChannel(id: string, at: Date): Promise<Date | undefined> {
    const canonical = canonicalUuid(id);
    if (canonical === undefined) return undefined;
    await this.notices.updateOne({ _id: toBinary(canonical), status: 'PENDING', waitingSince: null }, { $set: { waitingSince: at } });
    const doc = await this.notices.findOne({ _id: toBinary(canonical), status: 'PENDING' });
    return doc?.waitingSince ?? undefined;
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

/** The purpose of the keyed hash of a quota's recipient: its own HMAC key. */
const QUOTA_HASH_PURPOSE = 'system-notice-quota/v1';

/**
 * `SystemNoticeQuota` in Mongo, shared by the replicas (ADR-0050 §4.5). One document per recipient, product and kind holds the places taken within the window:
 * the old ones are pulled, then ONE atomic update pushes the notice's place only while it holds none and fewer than `limit` remain. A notice that already holds
 * one is answered RESERVED again (a retried run, two runs at once). Two first reservations race on the unique key: the loser asks once more against the
 * document the winner wrote. It runs outside any transaction (a duplicate key would abort it). Without a sealing key it cannot hash the recipient: UNAVAILABLE.
 */
export class MongoSystemNoticeQuota implements SystemNoticeQuota {
  constructor(
    private readonly quotas: TenantScopedCollection<SystemNoticeQuotaDoc>,
    private readonly hasher: KeyedHasher,
    private readonly options: { readonly limit: number; readonly windowMs: number },
  ) {
    assertQuotaOptions(options);
  }

  async reserve(input: QuotaPlace & { readonly at: Date }): Promise<QuotaAnswer> {
    const key = this.keyOf(input);
    if (key === undefined) return 'UNAVAILABLE';
    await this.quotas.updateOne({ key }, { $pull: { places: { at: { $lte: new Date(input.at.getTime() - this.options.windowMs) } } } });
    const filter = { key, 'places.noticeId': { $ne: input.noticeId }, [`places.${this.options.limit - 1}`]: { $exists: false } };
    const update = { $push: { places: { noticeId: input.noticeId, at: input.at } }, $max: { expiresAt: new Date(input.at.getTime() + this.options.windowMs) } };
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      try {
        if ((await this.quotas.findOneAndUpdate(filter, update, { upsert: true, outsideTransaction: true })) !== null) return 'RESERVED';
      } catch (error) {
        if (!isDuplicateKey(error)) throw error; // full, holds this notice already, or a first reservation won the race to write it
      }
    }
    return (await this.quotas.findOne({ key, 'places.noticeId': input.noticeId })) === null ? 'LIMITED' : 'RESERVED';
  }

  async release(input: QuotaPlace): Promise<void> {
    const key = this.keyOf(input);
    if (key === undefined) return;
    await this.quotas.updateOne({ key }, { $pull: { places: { noticeId: input.noticeId } } });
  }

  private keyOf(place: QuotaPlace): string | undefined {
    return this.hasher.digest(QUOTA_HASH_PURPOSE, `${place.productId}:${place.kind}${place.scope === undefined ? '' : `:${place.scope}`}:${place.recipient.trim().toLowerCase()}`);
  }
}
