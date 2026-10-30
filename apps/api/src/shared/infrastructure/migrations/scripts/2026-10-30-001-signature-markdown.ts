import { escapeMarkdownText } from '@tasuke/contracts/message-markdown';
import type { Migration, MigrationDb } from '../migration.js';

/** Frozen with the migration: the names as they were when it was written, never imported from code that may change. */
const COLLECTION = 'products';
const MARKDOWN = 'MARKDOWN';

/** The part of a stored product this migration reads and writes. */
interface ProductSignatureRow {
  _id: unknown;
  replySettings?: { signature?: string | null; signatureFormat?: string } | null;
}

/**
 * ADR-0087 §1 («Datos existentes»): the product signature becomes markdown of the subset. A signature stored before is plain text; it is ESCAPED
 * (`escapeMarkdownText`), so a `*` or a `#` it had stays literal and it reads exactly as before, and its smart fields (`{{agent.displayName}}`...) stay as they
 * were (braces are not marks). The 1,000 characters of a plain signature fit the 2,000 of the markdown one, whatever it has (assumption A3). Idempotent: it
 * writes only a signature without the marker `replySettings.signatureFormat: 'MARKDOWN'` and sets it in the same update, conditioned on its absence, so a second
 * run (or two at once) never escapes twice; every signature this build saves carries the marker. Products without a signature are left alone.
 */
export const signatureMarkdown: Migration = {
  id: '2026-10-30-001-signature-markdown',
  target: 'organization',
  async up(db: MigrationDb): Promise<void> {
    const products = db.collection<ProductSignatureRow>(COLLECTION);
    const pending = { 'replySettings.signature': { $type: 'string' }, 'replySettings.signatureFormat': { $exists: false } };
    const cursor = products.find(pending, { projection: { _id: 1, 'replySettings.signature': 1 } });
    for await (const row of cursor) {
      const signature = row.replySettings?.signature;
      if (typeof signature !== 'string') continue;
      await products.updateOne(
        { _id: row._id, 'replySettings.signature': signature, 'replySettings.signatureFormat': { $exists: false } },
        { $set: { 'replySettings.signature': escapeMarkdownText(signature), 'replySettings.signatureFormat': MARKDOWN } },
      );
    }
  },
};
