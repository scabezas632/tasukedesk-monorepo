import type { Migration, MigrationContext, MigrationDb } from '../migration.js';

/** Frozen with the migration: the names and limits as they were when it was written. */
const PRODUCTS = 'products';
const SURVEYS = 'satisfaction_surveys';
const MAX_REASONS = 100;

interface StoredReason {
  id: { toString(encoding: 'hex'): string };
  text: string;
  archived?: boolean;
}

interface ProductRow {
  _id: unknown;
  tenantId: unknown;
  satisfactionSurvey?: { lowRatingReasons?: StoredReason[] } | null;
}

interface CapturedReason {
  _id: StoredReason['id'];
  text: string;
}

const keyOf = (id: StoredReason['id']): string => id.toString('hex');

/**
 * ADR-0089 §2: before reasons could be archived, an administrator could remove one, and the report could no longer name the id the surveys still hold
 * (shown as removed). For each product with survey settings, every reason id its surveys captured that its list no longer has comes back ARCHIVED, with
 * the latest text a survey captured for it: never offered again, always named. The list keeps at most 100 reasons: the extra ones (lowest ids first, so
 * every run picks the same) are left out and only counted in the log. A rerun finds nothing missing and changes nothing; the write is also guarded, so
 * a reason added meanwhile is never duplicated.
 *
 * Each product reads only its own surveys, by its tenant and id: the prefix of the `{ tenantId, productId, sentAt }` index, so no product scans the whole
 * collection. When two surveys captured different texts for the same reason at the same `ratedAt`, the one with the higher id (UUIDv7, so the later
 * one) wins, and every run restores the same text.
 */
export const satisfactionHistoricalReasons: Migration = {
  id: '2026-10-28-003-satisfaction-historical-reasons',
  target: 'organization',
  async up(db: MigrationDb, context?: MigrationContext): Promise<void> {
    const products = db.collection<ProductRow>(PRODUCTS);
    const surveys = db.collection(SURVEYS);
    let skippedProducts = 0;
    let skippedReasons = 0;
    const configured = products.find({ satisfactionSurvey: { $type: 'object' } } as never, { projection: { _id: 1, tenantId: 1, 'satisfactionSurvey.lowRatingReasons': 1 } });
    for await (const product of configured) {
      const current = product.satisfactionSurvey?.lowRatingReasons ?? [];
      const known = new Set(current.map((reason) => keyOf(reason.id)));
      const captured = await surveys
        .aggregate<CapturedReason>([
          { $match: { tenantId: product.tenantId, productId: product._id, 'reasons.0': { $exists: true } } },
          { $project: { _id: 1, ratedAt: 1, reasons: 1 } },
          { $unwind: '$reasons' },
          { $sort: { ratedAt: -1, _id: -1 } },
          { $group: { _id: '$reasons.id', text: { $first: '$reasons.text' } } },
        ])
        .toArray();
      const missing = captured.filter((reason) => !known.has(keyOf(reason._id))).sort((a, b) => (keyOf(a._id) < keyOf(b._id) ? -1 : 1));
      if (missing.length === 0) continue;
      const room = Math.max(0, MAX_REASONS - current.length);
      const restored = missing.slice(0, room);
      if (missing.length > restored.length) {
        skippedProducts += 1;
        skippedReasons += missing.length - restored.length;
      }
      if (restored.length === 0) continue;
      await products.updateOne(
        { _id: product._id, 'satisfactionSurvey.lowRatingReasons.id': { $nin: restored.map((reason) => reason._id) } },
        { $push: { 'satisfactionSurvey.lowRatingReasons': { $each: restored.map((reason) => ({ id: reason._id, text: reason.text, archived: true })) } } },
      );
    }
    if (skippedReasons > 0) context?.log?.warn(`satisfaction_historical_reasons_skipped products=${String(skippedProducts)} reasons=${String(skippedReasons)}`);
  },
};
