import type { Migration, MigrationDb } from '../migration.js';

/** Frozen with the migration: the names as they were when it was written, never imported from code that may change. */
const COLLECTION = 'contacts';

/**
 * ADR-0092 §1: a contact keeps the normalized domain of its address in `pii.emailDomain`, derived on every save, so that adding a domain to a company finds
 * the contacts of that domain without a company through an index. The contacts stored before it get it here: the part of the stored address after its `@`
 * (the address is stored normalized, so that part is already the normalized domain), or null for a contact with no address (an anonymized one). Under
 * `pii`, like the address it comes from. Idempotent: it writes only where no domain is stored, so a rerun, or a contact saved since, keeps what it has.
 * The index the domain is read by is built by the schema when the app starts.
 */
export const contactEmailDomain: Migration = {
  id: '2026-10-29-001-contact-email-domain',
  target: 'organization',
  async up(db: MigrationDb): Promise<void> {
    await db.collection(COLLECTION).updateMany({ pii: { $type: 'object' }, 'pii.emailDomain': { $exists: false } }, [
      {
        $set: {
          'pii.emailDomain': {
            $cond: [{ $eq: [{ $type: '$pii.email' }, 'string'] }, { $ifNull: [{ $arrayElemAt: [{ $split: ['$pii.email', '@'] }, 1] }, null] }, null],
          },
        },
      },
    ]);
  },
};
