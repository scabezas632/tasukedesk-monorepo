import { withoutAttachmentReferences } from '../../../kernel/canned-response-template.js';
import { searchTextOf } from '../../../kernel/message-body.js';
import type { Migration, MigrationContext, MigrationDb } from '../migration.js';

/** Frozen with the migration: the names as they were when it was written, never imported from code that may change. */
const ATTACHMENTS = 'attachments';
const MESSAGES = 'messages';
const EXPIRED = 'EXPIRED';
const MARKDOWN = 'MARKDOWN';
const PAGE = 500;

interface AttachmentRow {
  _id: unknown;
  tenantId: unknown;
  ticketId: unknown;
}

interface MessageRow {
  _id: unknown;
  tenantId: unknown;
  pii: { markdown: string };
}

/** The canonical text of a stored id, as the parser reads a reference: a BSON UUID, or the string a test may store. */
const idTextOf = (value: unknown): string => (typeof value === 'string' ? value : (value as { toUUID(): { toHexString(): string } }).toUUID().toHexString());

/**
 * ADR-0072 §8 (decision D1): from now on the expiry takes an expired file's references out of the bodies of its ticket; a file that expired before keeps its name
 * in them, as `[contrato-juan-perez.pdf](attachment:<id>)` in `pii.markdown` and as words in `pii.body`, which the search reads. This does for those what the
 * expiry does now, with the same kernel rule, so a body reads the same whichever of the two rewrote it. It runs after `2026-10-30-003-message-search-text`, so
 * every readable `MARKDOWN` body has its `pii.markdown`.
 *
 * Batched by `_id` pages of the `EXPIRED` files. The messages are read by organization and ticket, the prefix of the thread's index. Every write names the
 * organization and the body it read, so a message saved meanwhile keeps what it has. The version stays: nothing an aggregate holds in memory across this boot.
 * Idempotent: a body without the references comes back unchanged and is not written. A stored markdown body that does not parse is left as it is and counted
 * in one warning, with no id or text (they are personal data).
 */
export const expiredAttachmentReferences = {
  id: '2026-11-01-001-expired-attachment-references',
  target: 'organization',
  // The page size, for its tests, comes after the runner's context.
  async up(db: MigrationDb, context?: MigrationContext, page = PAGE): Promise<void> {
    const attachments = db.collection<AttachmentRow>(ATTACHMENTS);
    const messages = db.collection<MessageRow>(MESSAGES);
    const unreadable = new Set<string>();
    let after: unknown;
    for (;;) {
      const filter = { state: EXPIRED, ...(after === undefined ? {} : { _id: { $gt: after } }) };
      const files = await attachments.find(filter as never, { projection: { _id: 1, tenantId: 1, ticketId: 1 }, sort: { _id: 1 }, limit: page }).toArray();
      if (files.length === 0) break;
      after = files[files.length - 1]?._id;
      // One pass per organization and ticket of the page: the tickets' ids are unique only inside an organization.
      const tickets = new Map<string, { tenantId: unknown; ticketId: unknown; ids: Set<string> }>();
      for (const file of files) {
        const key = `${idTextOf(file.tenantId)} ${idTextOf(file.ticketId)}`;
        const ticket = tickets.get(key) ?? { tenantId: file.tenantId, ticketId: file.ticketId, ids: new Set<string>() };
        tickets.set(key, ticket);
        ticket.ids.add(idTextOf(file._id));
      }
      for (const { tenantId, ticketId, ids } of tickets.values()) {
        const rows = await messages.find({ tenantId, ticketId, bodyFormat: MARKDOWN, 'pii.markdown': { $type: 'string' } } as never, { projection: { _id: 1, tenantId: 1, 'pii.markdown': 1 } }).toArray();
        const writes = rows.flatMap((row) => {
          const markdown = withoutAttachmentReferences(row.pii.markdown, ids);
          if (markdown === null) {
            unreadable.add(idTextOf(row._id));
            return [];
          }
          if (markdown === row.pii.markdown) return [];
          const update = { $set: { 'pii.markdown': markdown, 'pii.body': searchTextOf(markdown, MARKDOWN) } };
          return [{ updateOne: { filter: { _id: row._id, tenantId: row.tenantId, 'pii.markdown': row.pii.markdown } as never, update } }];
        });
        if (writes.length > 0) await messages.bulkWrite(writes, { ordered: false });
      }
      if (files.length < page) break;
    }
    if (unreadable.size > 0) context?.log?.warn(`expired-attachment-references: ${String(unreadable.size)} markdown message bodies do not parse and keep their text`);
  },
} satisfies Migration;
