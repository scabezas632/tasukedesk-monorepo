import type { Migration, MigrationDb } from '../migration.js';

/** Frozen with the migration: the names and words as they were when it was written, never imported from code that may change. */
const COLLECTION = 'tickets';
const PRODUCT = 'PRODUCT';
const DISCARDED = 'DISCARDED';
const RESOLVED_CATEGORIES = ['SOLVED', 'CLOSED'];

/**
 * ADR-0072 §6 and «Migración y despliegue» 5: a ticket starts the retention of its attachments when it enters a SOLVED or CLOSED status or is discarded
 * (`retentionStartsAt`). The tickets already there when the field arrived get the best date known: the discard for a discarded one, the last change of status
 * (or, for a ticket stored before P18 had it, the creation) for a SOLVED or CLOSED one. Idempotent: it writes only where no start is stored, and a ticket
 * that is not resolved keeps no field, which the repository reads as none. The index the expiry reads by is built by the schema when the app starts.
 */
export const ticketRetentionStartsAt: Migration = {
  id: '2026-10-21-001-ticket-retention-starts-at',
  target: 'organization',
  async up(db: MigrationDb): Promise<void> {
    const tickets = db.collection(COLLECTION);
    await tickets.updateMany({ state: DISCARDED, retentionStartsAt: null }, [{ $set: { retentionStartsAt: { $ifNull: ['$discard.discardedAt', '$statusChangedAt', '$createdAt'] } } }]);
    await tickets.updateMany({ state: PRODUCT, statusCategory: { $in: RESOLVED_CATEGORIES }, retentionStartsAt: null }, [
      { $set: { retentionStartsAt: { $ifNull: ['$statusChangedAt', '$createdAt'] } } },
    ]);
  },
};
