import { escapeMarkdownText } from '@tasuke/contracts/message-markdown';
import type { Migration, MigrationDb } from '../migration.js';

/** Frozen with the migration: the names as they were when it was written, never imported from code that may change. */
const COLLECTION = 'canned_responses';
const MARKER = 'textFormat';
const MARKDOWN = 'MARKDOWN';
/** How many replies are rewritten per round trip: an organization keeps a few hundred per owner. */
const BATCH = 500;

/** The part of a stored quick reply the migration reads. */
interface ReplyRow {
  _id: unknown;
  text?: unknown;
}

/**
 * ADR-0087 §1, §6: a quick reply's text is markdown of the closed subset. The replies stored before were plain text: each one is escaped here
 * (`escapeMarkdownText`), so a `*`, a `#` or a `[` of the original stays literal and the reply reads exactly as before. A `{{field}}` stays as it is (braces are
 * not escaped), so its fields still resolve. The reply then carries `textFormat: 'MARKDOWN'`, which the repository writes on every save too: a reply already
 * marked (migrated, or saved by this build) is never escaped twice, so a rerun changes nothing. A reply stored before had no inline images or files: its
 * references to them are new. Its history needs nothing: the audit entries of a quick reply (ADR-0080 §10) never hold its text, and there are no versions of it.
 * Each write is conditional on the text it read, so a reply edited meanwhile (already markdown, and marked) is left alone.
 */
export const quickRepliesMarkdown: Migration = {
  id: '2026-10-30-002-quick-replies-markdown',
  target: 'organization',
  async up(db: MigrationDb): Promise<void> {
    const replies = db.collection<ReplyRow>(COLLECTION);
    const pending = replies.find({ [MARKER]: { $exists: false } }, { projection: { _id: 1, text: 1 } });
    let batch: Parameters<typeof replies.bulkWrite>[0][number][] = [];
    for await (const reply of pending) {
      const text = typeof reply.text === 'string' ? reply.text : '';
      batch.push({ updateOne: { filter: { _id: reply._id, text: reply.text, [MARKER]: { $exists: false } }, update: { $set: { text: escapeMarkdownText(text), [MARKER]: MARKDOWN } } } });
      if (batch.length >= BATCH) {
        await replies.bulkWrite(batch, { ordered: false });
        batch = [];
      }
    }
    if (batch.length > 0) await replies.bulkWrite(batch, { ordered: false });
  },
};
