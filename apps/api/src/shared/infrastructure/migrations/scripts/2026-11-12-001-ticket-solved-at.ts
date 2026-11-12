import type { Migration, MigrationDb } from '../migration.js';

/** Frozen with the migration: the names and words as they were when it was written, never imported from code that may change. */
const COLLECTION = 'tickets';
const PRODUCT = 'PRODUCT';
const SOLVED = 'SOLVED';

/**
 * ADR-0107 §15: a ticket stores when it last entered a SOLVED-category status (`solvedAt`), so the customer reads «Resuelta el 24 oct». The tickets already
 * SOLVED when the field arrived get the best date known: the start of the retention of their attachments (ADR-0072 §6: the same entry, unless the ticket
 * went through SOLVED into CLOSED and back), else the last change of status, else (stored before P18 had it) the creation. The category is the one the ticket
 * stores next to its status (golden rule 5), never a status name. Idempotent: it writes only where no date is stored, and a ticket that is not SOLVED keeps
 * no field, which the repository reads as none.
 */
export const ticketSolvedAt: Migration = {
  id: '2026-11-12-001-ticket-solved-at',
  target: 'organization',
  async up(db: MigrationDb): Promise<void> {
    await db.collection(COLLECTION).updateMany({ state: PRODUCT, statusCategory: SOLVED, solvedAt: null }, [
      { $set: { solvedAt: { $ifNull: ['$retentionStartsAt', '$statusChangedAt', '$createdAt'] } } },
    ]);
  },
};
