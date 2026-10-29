import type { Migration, MigrationContext, MigrationDb } from '../migration.js';

/** Frozen with the migration: the names as they were when it was written. */
const SURVEYS = 'satisfaction_surveys';
const TICKETS = 'tickets';
const PAGE = 500;

interface SurveyRow {
  _id: unknown;
  ticketId: unknown;
}

interface TicketRow {
  _id: unknown;
  tenantId: unknown;
}

/**
 * ADR-0086: `tenantId` became required on satisfaction survey documents so tenant-scoped persistence can find them. Surveys stored in the brief window
 * before that field was stamped could lack it; they are backfilled from their ticket's tenant. Idempotent: only rows with no `tenantId` are updated.
 * A row whose tenant cannot be resolved (no ticket, more than one tenant in the location) is left as it is and skipped: the pages advance by `_id`,
 * so such rows never make the migration read the same page again.
 */
export const satisfactionSurveyTenantId = {
  id: '2026-10-28-001-satisfaction-survey-tenant-id',
  target: 'organization' as const,
  async up(db: MigrationDb, context?: MigrationContext, page = PAGE): Promise<void> {
    const surveys = db.collection<SurveyRow>(SURVEYS);
    const tickets = db.collection<TicketRow>(TICKETS);
    const fallbackTenantId = context?.tenantIds.length === 1 ? context.tenantIds[0] : undefined;
    let after: unknown;
    let skipped = 0;
    for (;;) {
      const filter = after === undefined ? { tenantId: { $exists: false } } : { tenantId: { $exists: false }, _id: { $gt: after } };
      const rows = await surveys.find(filter as Parameters<typeof surveys.find>[0], { projection: { _id: 1, ticketId: 1 }, sort: { _id: 1 }, limit: page }).toArray();
      if (rows.length === 0) break;
      after = rows[rows.length - 1]?._id;
      const ticketIds = rows.map((row) => row.ticketId);
      const owners = await tickets
        .find({ _id: { $in: ticketIds } } as unknown as Parameters<typeof tickets.find>[0], { projection: { _id: 1, tenantId: 1 } })
        .toArray();
      const tenantOf = new Map(owners.map((ticket) => [String(ticket._id), ticket.tenantId]));
      const writes = rows.flatMap((row) => {
        const tenantId = tenantOf.get(String(row.ticketId)) ?? fallbackTenantId;
        if (tenantId === undefined) {
          skipped += 1;
          return [];
        }
        return [{ updateOne: { filter: { _id: row._id, tenantId: { $exists: false } }, update: { $set: { tenantId } } } }];
      });
      if (writes.length > 0) await surveys.bulkWrite(writes);
      if (rows.length < page) break;
    }
    if (skipped > 0) context?.log?.warn(`satisfaction_survey_tenant_unresolved surveys=${String(skipped)}`);
  },
} satisfies Migration;
