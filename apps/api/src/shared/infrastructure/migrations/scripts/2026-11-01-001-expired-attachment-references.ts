import { imageMarkerLabelOf, searchTextOf, withoutAttachmentReferences, withoutImageMarkers } from '../../../kernel/message-body.js';
import type { Migration, MigrationContext, MigrationDb } from '../migration.js';

/** Frozen with the migration: the names as they were when it was written, never imported from code that may change. */
const ATTACHMENTS = 'attachments';
const MESSAGES = 'messages';
const TICKETS = 'tickets';
const COMMON_REPLIES = 'common_replies';
const EXPIRED = 'EXPIRED';
const MARKDOWN = 'MARKDOWN';
const PAGE = 500;
/** What a ticket keeps of a first message with no text (`NO_TEXT`), and the length of an excerpt. */
const NO_TEXT = '(sin texto)';
const EXCERPT_LENGTH = 140;
const BLANKS = /[\s\p{Cc}]+/gu;
const graphemes = new Intl.Segmenter('en', { granularity: 'grapheme' });

/** The excerpt of a body, as `excerptOf` read it when this was written (ADR-0039). */
function excerptOf(body: string): string {
  const text = body.replace(BLANKS, ' ').trim();
  if (text.length <= EXCERPT_LENGTH) return text;
  let kept = '';
  for (const { segment } of graphemes.segment(text)) {
    if (kept.length + segment.length > EXCERPT_LENGTH) break;
    kept += segment;
  }
  return kept.trimEnd();
}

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

interface MarkerRow {
  start: number;
  length: number;
  attachmentId: unknown;
}

interface PlainRow {
  _id: unknown;
  tenantId: unknown;
  bodyFormat?: string;
  pii: { body: string };
  email?: { quoteStart?: number | null; signatureStart?: number | null; inlineImages?: MarkerRow[] };
}

interface TicketRow {
  _id: unknown;
  tenantId: unknown;
  origin?: { ticketId: unknown };
  pii?: { excerpt?: string };
}

interface RecordRow {
  _id: unknown;
  tenantId: unknown;
  attachmentIds: unknown[];
  tickets: Array<{ attachmentIds: unknown[] }>;
  pii: { body: string };
}

/** A body this run rewrites, for the excerpt that came from it. */
interface Rewrite {
  before: string;
  after: string;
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
 * Idempotent: a body without the references comes back unchanged and is not written.
 *
 * A PLAIN body names a file by its `[image: X]` marker (ADR-0073 §1). Its registered markers go with the fold's offsets moved, and so does any other marker that
 * reads with one of their labels (a repeat, a later quote). A marker no offset ties to an expired file stays: that file's name left its row, so nothing says
 * it stands for that file and not for a remote image, whose text ADR-0073 §1 keeps. A ticket's excerpt, which the search and the customer's subject read, follows a
 * body it came from; it is written first, because a rerun no longer sees a rewritten body.
 *
 * A split ticket's first message is a copy of a customer's body and carries no file, so no expiry reaches it: it loses the labels of the registered markers of the
 * original's thread, whatever state their files are in, as a split does now. This runs before any original is rewritten, while those markers are there.
 *
 * The markdown record of a common reply loses a source when it, or any ticket's copy of it, expired (`CommonReply.forgetFiles`). Inside a ticket the bodies holding registered markers are written last, for
 * the same reason: a rerun takes the labels from them. A stored markdown body that does not parse is left as it is and counted
 * in one warning, with no id or text (they are personal data).
 */
export const expiredAttachmentReferences = {
  id: '2026-11-01-001-expired-attachment-references',
  target: 'organization',
  // The page size, for its tests, comes after the runner's context.
  async up(db: MigrationDb, context?: MigrationContext, page = PAGE): Promise<void> {
    const attachments = db.collection<AttachmentRow>(ATTACHMENTS);
    const messages = db.collection<MessageRow>(MESSAGES);
    await splitCopiesForget(db, page);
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
        const rewrites: Rewrite[] = [];
        const writes = rows.flatMap((row) => {
          const markdown = withoutAttachmentReferences(row.pii.markdown, ids);
          if (markdown === null) {
            unreadable.add(idTextOf(row._id));
            return [];
          }
          if (markdown === row.pii.markdown) return [];
          rewrites.push({ before: row.pii.markdown, after: markdown });
          const update = { $set: { 'pii.markdown': markdown, 'pii.body': searchTextOf(markdown, MARKDOWN) } };
          return [{ updateOne: { filter: { _id: row._id, tenantId: row.tenantId, 'pii.markdown': row.pii.markdown } as never, update } }];
        });
        const plain = await plainWritesOf(db, tenantId, ticketId, ids, rewrites);
        await excerptsFollow(db, tenantId, ticketId, rewrites);
        if (writes.length > 0) await messages.bulkWrite(writes, { ordered: false });
        if (plain.length > 0) await db.collection<PlainRow>(MESSAGES).bulkWrite(plain, { ordered: true });
      }
      await recordsForget(db, files, unreadable);
      if (files.length < page) break;
    }
    if (unreadable.size > 0) context?.log?.warn(`expired-attachment-references: ${String(unreadable.size)} markdown message bodies do not parse and keep their text`);
  },
} satisfies Migration;

/** The writes of the PLAIN bodies of a ticket that name `ids`, those holding registered markers last. Each is conditional on the body it read. */
async function plainWritesOf(db: MigrationDb, tenantId: unknown, ticketId: unknown, ids: ReadonlySet<string>, rewrites: Rewrite[]) {
  const rows = await db.collection<PlainRow>(MESSAGES).find({ tenantId, ticketId, bodyFormat: { $ne: MARKDOWN }, 'pii.body': /\[image: / } as never, { projection: { _id: 1, tenantId: 1, 'pii.body': 1, email: 1 } }).toArray();
  const isGone = (marker: MarkerRow): boolean => ids.has(idTextOf(marker.attachmentId));
  const labels = new Set(rows.flatMap((row) => (row.email?.inlineImages ?? []).filter(isGone).flatMap((marker) => imageMarkerLabelOf(row.pii.body, marker) ?? [])));
  const holdsMarker = (row: PlainRow): boolean => (row.email?.inlineImages ?? []).some(isGone);
  return [...rows.filter((row) => !holdsMarker(row)), ...rows.filter(holdsMarker)].flatMap((row) => {
    const markers = row.email?.inlineImages ?? [];
    const out = withoutImageMarkers({ body: row.pii.body, quoteStart: row.email?.quoteStart ?? null, signatureStart: row.email?.signatureStart ?? null, markers }, isGone, labels);
    if (out.body === row.pii.body && out.markers.length === markers.length) return [];
    rewrites.push({ before: row.pii.body, after: out.body });
    const fold = row.email === undefined ? {} : { 'email.quoteStart': out.quoteStart, 'email.signatureStart': out.signatureStart, 'email.inlineImages': out.markers };
    return [{ updateOne: { filter: { _id: row._id, tenantId: row.tenantId, 'pii.body': row.pii.body } as never, update: { $set: { 'pii.body': out.body, ...fold } } } }];
  });
}

/** ADR-0039: the excerpt of the ticket, where it came from a rewritten body. */
async function excerptsFollow(db: MigrationDb, tenantId: unknown, ticketId: unknown, rewrites: readonly Rewrite[]): Promise<void> {
  for (const { before, after } of rewrites) {
    const excerpt = excerptOf(excerptOf(after) === '' ? NO_TEXT : after);
    if (excerpt !== excerptOf(before)) await db.collection<TicketRow>(TICKETS).updateOne({ _id: ticketId, tenantId, 'pii.excerpt': excerptOf(before) } as never, { $set: { 'pii.excerpt': excerpt } });
  }
}

/** The first message of every split ticket, without the labels of the registered markers of the thread it was copied from. */
async function splitCopiesForget(db: MigrationDb, page: number): Promise<void> {
  const tickets = db.collection<TicketRow>(TICKETS);
  const messages = db.collection<PlainRow>(MESSAGES);
  let after: unknown;
  for (;;) {
    const filter = { 'origin.kind': 'SPLIT', ...(after === undefined ? {} : { _id: { $gt: after } }) };
    const splits = await tickets.find(filter as never, { projection: { _id: 1, tenantId: 1, origin: 1 }, sort: { _id: 1 }, limit: page }).toArray();
    for (const { _id: ticketId, tenantId, origin } of splits) {
      const thread = await messages.find({ tenantId, ticketId: origin?.ticketId, 'email.inlineImages.0': { $exists: true } } as never, { projection: { 'pii.body': 1, email: 1 } }).toArray();
      const labels = new Set(thread.flatMap((row) => (row.email?.inlineImages ?? []).flatMap((marker) => imageMarkerLabelOf(row.pii.body, marker) ?? [])));
      if (labels.size === 0) continue;
      const [first] = await messages.find({ tenantId, ticketId } as never, { projection: { 'pii.body': 1, bodyFormat: 1 }, sort: { createdAt: 1, _id: 1 }, limit: 1 }).toArray();
      if (first === undefined || first.bodyFormat === MARKDOWN) continue;
      const cut = withoutImageMarkers({ body: first.pii.body, quoteStart: null, signatureStart: null, markers: [] }, () => true, labels).body;
      if (cut === first.pii.body) continue;
      const body = cut.trim() === '' ? NO_TEXT : cut;
      await excerptsFollow(db, tenantId, ticketId, [{ before: first.pii.body, after: body }]);
      await messages.updateOne({ _id: first._id, tenantId, 'pii.body': first.pii.body }, { $set: { 'pii.body': body } });
    }
    if (splits.length < page) return;
    after = splits[splits.length - 1]?._id;
  }
}

/** The markdown records of common replies that hold one of `files`, per organization, without the sources that went. */
async function recordsForget(db: MigrationDb, files: readonly AttachmentRow[], unreadable: Set<string>): Promise<void> {
  const replies = db.collection<RecordRow>(COMMON_REPLIES);
  const byTenant = new Map<string, { tenantId: unknown; raw: unknown[]; ids: Set<string> }>();
  for (const file of files) {
    const key = idTextOf(file.tenantId);
    const tenant = byTenant.get(key) ?? { tenantId: file.tenantId, raw: [], ids: new Set<string>() };
    byTenant.set(key, tenant);
    tenant.raw.push(file._id);
    tenant.ids.add(idTextOf(file._id));
  }
  for (const { tenantId, raw, ids } of byTenant.values()) {
    const rows = await replies.find({ tenantId, bodyFormat: MARKDOWN, $or: [{ attachmentIds: { $in: raw } }, { 'tickets.attachmentIds': { $in: raw } }] } as never, { projection: { _id: 1, tenantId: 1, attachmentIds: 1, tickets: 1, 'pii.body': 1 } }).toArray();
    const writes = rows.flatMap((row) => {
      const holds = (value: unknown): boolean => value !== undefined && ids.has(idTextOf(value));
      const gone = new Set(row.attachmentIds.filter((source, index) => holds(source) || row.tickets.some((ticket) => holds(ticket.attachmentIds[index]))).map(idTextOf));
      const body = withoutAttachmentReferences(row.pii.body, gone);
      if (body === null) {
        unreadable.add(idTextOf(row._id));
        return [];
      }
      if (body === row.pii.body) return [];
      return [{ updateOne: { filter: { _id: row._id, tenantId: row.tenantId, 'pii.body': row.pii.body } as never, update: { $set: { 'pii.body': body } } } }];
    });
    if (writes.length > 0) await replies.bulkWrite(writes, { ordered: false });
  }
}
