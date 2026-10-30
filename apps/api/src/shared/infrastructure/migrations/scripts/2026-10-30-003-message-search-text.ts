import { searchTextOf } from '../../../kernel/message-body.js';
import type { Migration, MigrationContext, MigrationDb } from '../migration.js';

/** Frozen with the migration: the names as they were when it was written, never imported from code that may change. */
const MESSAGES = 'messages';
const MARKDOWN = 'MARKDOWN';
const PAGE = 500;

interface MessageRow {
  _id: unknown;
  pii: { body: string };
}

/**
 * ADR-0087 §9: the text indexes of the messages (`$text` and Atlas Search) read `pii.body`, which holds the search form of the body: a `PLAIN` body as it is,
 * the text without marks of a `MARKDOWN` one, whose markdown lives in `pii.markdown`. A `MARKDOWN` message stored before that (no `pii.markdown`) had its
 * markdown in `pii.body`: it gets its markdown moved to `pii.markdown` and its search form written in `pii.body`. A `PLAIN` message, and every message stored
 * before ADR-0087 (no `bodyFormat`), is already in its final form: untouched, so no plain body is ever stored twice.
 *
 * The search form is derived by the kernel's `searchTextOf`, the one the repository writes on every save: a second implementation here would index a different
 * text. The indexes stay as they were, so search keeps working while this runs: a message not reached yet is found by its markdown, as before.
 *
 * Batched by `_id` pages. Idempotent: it reads and writes only where `pii.markdown` is absent, and each write is conditional on the body it read, so a rerun,
 * or a message saved by the new code meanwhile, keeps what it has. A stored markdown body that does not parse (a broken store) is left as it is and counted in
 * one warning, with no id or text (they are personal data).
 */
export const messageSearchText = {
  id: '2026-10-30-003-message-search-text',
  target: 'organization',
  // The page size, for its tests, comes after the runner's context.
  async up(db: MigrationDb, context?: MigrationContext, page = PAGE): Promise<void> {
    const messages = db.collection<MessageRow>(MESSAGES);
    let unreadable = 0;
    let after: unknown;
    for (;;) {
      const filter = { bodyFormat: MARKDOWN, 'pii.body': { $type: 'string' }, 'pii.markdown': { $exists: false }, ...(after === undefined ? {} : { _id: { $gt: after } }) };
      const rows = await messages.find(filter as never, { projection: { _id: 1, 'pii.body': 1 }, sort: { _id: 1 }, limit: page }).toArray();
      if (rows.length === 0) break;
      after = rows[rows.length - 1]?._id;
      const writes = rows.flatMap((row) => {
        let search: string;
        try {
          search = searchTextOf(row.pii.body, MARKDOWN);
        } catch {
          unreadable += 1;
          return [];
        }
        const update = { $set: { 'pii.markdown': row.pii.body, 'pii.body': search } };
        return [{ updateOne: { filter: { _id: row._id, 'pii.markdown': { $exists: false }, 'pii.body': row.pii.body } as never, update } }];
      });
      if (writes.length > 0) await messages.bulkWrite(writes, { ordered: false });
      if (rows.length < page) break;
    }
    if (unreadable > 0) context?.log?.warn(`message-search-text: ${String(unreadable)} markdown message bodies do not parse and keep their markdown as their search form`);
  },
} satisfies Migration;
