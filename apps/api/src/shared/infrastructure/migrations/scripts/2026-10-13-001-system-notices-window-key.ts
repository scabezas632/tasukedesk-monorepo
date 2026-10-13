import type { Migration, MigrationDb } from '../migration.js';

/** Frozen with the migration: the names as they were when it was written, never imported from code that may change. */
const COLLECTION = 'system_notices';
const PER_TICKET_AND_KIND = 'tenantId_1_ticketId_1_kind_1';

/** Mongo's answers for "nothing to drop": the collection or the index does not exist. */
const NAMESPACE_NOT_FOUND = 26;
const INDEX_NOT_FOUND = 27;

const isNothingToDrop = (error: unknown): boolean => {
  const code = (error as { code?: unknown } | null)?.code;
  return code === NAMESPACE_NOT_FOUND || code === INDEX_NOT_FOUND;
};

/**
 * ADR-0053 §5: an automatic notice is unique per ticket, kind and window (`{tenantId, ticketId, kind, windowKey}`, built by the schema when the app starts),
 * because an escalation notice may leave once per escalation window. The unique index per ticket and kind alone (ADR-0050, SP-5) would refuse the notice of a
 * second window, so it is dropped. The records stay as they are: a missing `windowKey` is `null` for the new index, as the acknowledgement and the NOT_SUPPORT
 * notice write it. Idempotent, and a no-op where there is no collection or no such index.
 */
export const systemNoticesWindowKey: Migration = {
  id: '2026-10-13-001-system-notices-window-key',
  target: 'organization',
  async up(db: MigrationDb): Promise<void> {
    try {
      await db.collection(COLLECTION).dropIndex(PER_TICKET_AND_KIND);
    } catch (error) {
      if (!isNothingToDrop(error)) throw error;
    }
  },
};
