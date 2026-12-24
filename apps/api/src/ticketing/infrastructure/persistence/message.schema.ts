import { Schema } from 'mongoose';
import type { VersionedDoc } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { TICKET_TEXT_INDEX_LANGUAGE_OVERRIDE } from './ticket.schema.js';

export const MESSAGES_COLLECTION = 'messages';

/**
 * RETENTION (Ley 21.719, Phase 4, ADR-0021): the body is what a person typed and may hold anything about them, so it is the
 * only personal field and lives apart under `pii`, where an anonymizer clears it in one place. Everything else is ids, the
 * visibility and an instant. Nothing personal ever reaches an event, a log line or a span. The anonymizer is not built yet; this
 * layout is what it relies on (see its test).
 */
export interface MessageDoc extends VersionedDoc {
  /** ADR-0030: the tenant the message (and its ticket) belongs to, stamped by the TenantScopedCollection. */
  tenantId: Binary;
  ticketId: Binary;
  /**
   * ADR-0104 §6: the product of the ticket, copied so that a search restricted to some products filters its candidates in the query itself (both text engines). Stamped
   * when the message is written, from the ticket the same unit of work reads, and set on every message of a triage ticket when it is classified (ADR-0018); a move or a
   * split writes new messages, stamped with the new ticket's. Absent while the ticket is in triage, on a message stored before it (until
   * `2026-11-26-001-message-product-id` backfills it) and on one an older replica wrote during a rolling update: absent is UNKNOWN, which a restricted search never
   * matches (fail closed). The panel's search does not read it.
   */
  productId?: Binary;
  /** `PUBLIC` or `INTERNAL` (golden rule 2). */
  visibility: string;
  /** ADR-0087 §1: `PLAIN` or `MARKDOWN`, where the body comes from. Absent on a message stored before it, which is `PLAIN`. */
  bodyFormat?: string;
  /** A contact or an agent by id; an `IMPORTED` author (ADR-0078 §4) has no id, and its display name is personal data, under `pii.authorName`. */
  author: { type: string; id?: Binary };
  createdAt: Date;
  /** The delivery of a reply to the customer (ADR-0008, ADR-0048 §9): ids, a state and instants. `null` for any other message. */
  reply: ReplyDoc | null;
  /** ADR-0049: the files of the message, in order (ids only; what each one is lives in `attachments`). Absent on a message stored before them. */
  attachmentIds?: Binary[];
  /** ADR-0048: the e-mail facts of the message; its `Message-ID` is unique in the organization. Absent for a message that never was an e-mail. */
  /** ADR-0073: `signatureStart` and `inlineImages` are offsets and file ids, never text; absent on an e-mail stored before them. ADR-0167: so are `quotedMessages`. */
  email?: { messageId: string; senderAuthenticated: boolean; quoteStart: number | null; truncated: boolean; signatureStart?: number | null; inlineImages?: Array<{ start: number; length: number; attachmentId: Binary }>; quotedMessages?: QuotedMessageDoc[]; forwardsQuoted?: boolean };
  /**
   * `signature` and `senderName` belong to a reply only: they may name the agent, so they live with the body. `rejectedAttachments`: the files of an e-mail that
   * were not kept, with their names (ADR-0048 §6).
   *
   * ADR-0087 §9: `body` is what the text indexes read, the search form of the body: a `PLAIN` body as it is (it is its own search form, so it is stored once),
   * and for a `MARKDOWN` one its text without marks (`Message.searchText()`), while the markdown itself is `markdown`, present on a `MARKDOWN` message only.
   * Laid out this way, rather than a copy of the search form for every message, so a plain body (every message stored before ADR-0087, and every customer's)
   * is not stored twice, and the indexes on `pii.body` stay as they were: no index is rebuilt and search never stops. A `MARKDOWN` message stored before its
   * search form had its markdown in `body` and no `markdown`; it reads as that markdown (`2026-10-30-003-message-search-text` moves it).
   */
  pii: { body: string; markdown?: string; signature?: string | null; senderName?: string; rejectedAttachments?: Array<{ filename: string; size: number; reason: string }>; authorName?: string; links?: LinkMarkDoc[]; tables?: TableMarkDoc[]; copyAdd?: string[]; copyRemove?: string[]; deliveredCc?: string[] };
  // ADR-0141 §3: `pii.copyAdd` and `pii.copyRemove` are the addresses a reply adds to and removes from its ticket's copy: addresses of people, so under `pii`. Absent on every other message and before it.
  // `pii.deliveredCc`: the copy the e-mail of a delivered reply left with (possibly empty); absent on a reply not delivered by e-mail and on one delivered before it was recorded.
  /** ADR-0078 §2: the comment an imported message was in its source help desk (`zendesk:<id>`), unique in its ticket. Absent for every other message. */
  externalId?: string;
  /** ADR-0078 §7: the `Message-ID`s the source help desk sent the imported comment with, which thread a customer's answer. Absent for every other message, and when none. */
  knownMessageIds?: string[];
  /** ADR-0106 §4: the version of the importer that wrote the body of an imported message (a number, not personal data). Absent before it: the first. */
  importVersion?: number;
  /** ADR-0110 §5: the agent who signed a requester message of an internal request, by id (not personal data). Absent on every other message and before it. */
  writtenByAgentId?: Binary;
  /** ADR-0156 §11: the OAuth client id whose assistant wrote an internal note; the repository reads it back as one. */
  viaMcpClient?: string;
  /** ADR-0095 §4: the ticket and the message a copied message comes from, by id (not personal data). Absent on every other message and before it. */
  copiedFrom?: { ticketId: Binary; messageId: Binary };
}

/**
 * ADR-0137 §5: a data table of a PLAIN body, as offsets of the body. Under `pii`, with the body, which they index. Absent on a message without tables and on one
 * stored before them (no migration).
 */
export interface TableMarkDoc {
  start: number;
  length: number;
}

/**
 * ADR-0108 §4, §5: a link of a PLAIN body, its text and the address after it the panel hides, as offsets of the body. Under `pii`, with the body: its `href` is
 * an address a person wrote. Absent on a message without links and on one stored before them (no migration).
 */
export interface LinkMarkDoc {
  start: number;
  length: number;
  hiddenStart: number;
  hiddenLength: number;
  href: string;
}

export interface ReplyDoc {
  productId: Binary;
  /** `SCHEDULED`, `SENDING`, `SENT`, `FAILED` or `CANCELLED`: the one field cancel and send race on (a conditional update on the version). */
  status: string;
  sendAt: Date;
  sentAt: Date | null;
  failureReason: string | null;
  /** When the effects of the delivery were applied to the ticket (golden rule 4, once per reply); absent on a reply stored before, which is none. */
  effectsAppliedAt?: Date | null;
  /** Since when the reply waits for its channel, and when that was last warned of (ADR-0048 §9). */
  channelWaitSince?: Date | null;
  channelWarnedAt?: Date | null;
  /** ADR-0058 §3: «Esperar respuesta del cliente»; absent on a reply stored before, which is `false`. */
  awaitCustomerReply?: boolean;
  /** ADR-0061 §3: which send of the reply this is; absent on a reply stored before, which is its first send. */
  sendNumber?: number;
  /** ADR-0061 §4: when the last report of a delay of the current send arrived, and why the reply bounced (a closed code, never the report's text); absent before. */
  deliveryDelayedAt?: Date | null;
  bounceCode?: string | null;
  /** ADR-0076 §5: the common reply that holds the reply, and until when at most; absent for every other reply. */
  heldBy?: { commonReplyId: Binary; until: Date } | null;
  /** ADR-0141 §5: «Incluir la conversación»; absent on a reply stored before it and on one that does not ask for it, which is `false`. */
  includeConversation?: boolean;
  /** ADR-0145 §8: the request for the missing fields that the e-mail of the reply makes; absent on a reply that asks for none (and on one stored before). */
  fieldRequestId?: Binary;
  /** ADR-0150 §2: the reply is the e-mail of an agent, stored as already delivered; absent on every other reply (and on one stored before). */
  fromAgentEmail?: boolean;
  /** ADR-0153 §2: the MCP client (an OAuth client id) whose assistant wrote the reply; absent on every other reply (and on one stored before). */
  viaMcpClient?: string; // an OAuth client id of `@tasuke/contracts`; the repository reads it back as one
}

/** Every author but an imported one (ADR-0078 §4) is somebody here, by id. */
function authorHasId(this: { type?: unknown }): boolean {
  return this.type !== 'IMPORTED';
}

const AuthorSchema = new Schema<MessageDoc['author']>(
  {
    type: { type: String, required: true },
    id: { type: Schema.Types.UUID, required: authorHasId },
  },
  { _id: false },
);

/** Mongoose's `required` refuses an empty string, and a message with files may have no text (ADR-0049 §7): the body must only be there. */
function bodyMissing(this: { body?: unknown }): boolean {
  return typeof this.body !== 'string';
}

const PiiSchema = new Schema<MessageDoc['pii']>(
  {
    body: { type: String, required: bodyMissing },
    markdown: { type: String, required: false },
    signature: { type: String, required: false },
    senderName: { type: String, required: false },
    authorName: { type: String, required: false },
    rejectedAttachments: { type: [new Schema({ filename: { type: String, required: true }, size: { type: Number, required: true }, reason: { type: String, required: true } }, { _id: false })], required: false, default: undefined },
    links: {
      type: [new Schema<LinkMarkDoc>({ start: { type: Number, required: true }, length: { type: Number, required: true }, hiddenStart: { type: Number, required: true }, hiddenLength: { type: Number, required: true }, href: { type: String, required: true } }, { _id: false })],
      required: false,
      default: undefined,
    },
    copyAdd: { type: [String], required: false, default: undefined },
    copyRemove: { type: [String], required: false, default: undefined },
    deliveredCc: { type: [String], required: false, default: undefined },
    tables: { type: [new Schema<TableMarkDoc>({ start: { type: Number, required: true }, length: { type: Number, required: true } }, { _id: false })], required: false, default: undefined },
  },
  { _id: false },
);

/** ADR-0167 §1: a message the e-mail quotes, as offsets of the body; `author` and `date` are absent when it does not say them. */
export interface QuotedMessageDoc {
  start: number;
  length: number;
  textStart: number;
  depth: number;
  author?: { start: number; length: number } | null;
  date?: { start: number; length: number } | null;
}

const SpanSchema = new Schema({ start: { type: Number, required: true }, length: { type: Number, required: true } }, { _id: false });
const QuotedMessageSchema = new Schema<QuotedMessageDoc>(
  {
    start: { type: Number, required: true },
    length: { type: Number, required: true },
    textStart: { type: Number, required: true },
    depth: { type: Number, required: true },
    author: { type: SpanSchema, required: false, default: undefined },
    date: { type: SpanSchema, required: false, default: undefined },
  },
  { _id: false },
);

const EmailSchema = new Schema<NonNullable<MessageDoc['email']>>(
  {
    messageId: { type: String, required: true },
    senderAuthenticated: { type: Boolean, required: true },
    quoteStart: { type: Number, required: false, default: null },
    truncated: { type: Boolean, required: true },
    signatureStart: { type: Number, required: false, default: undefined },
    inlineImages: {
      type: [new Schema({ start: { type: Number, required: true }, length: { type: Number, required: true }, attachmentId: { type: Schema.Types.UUID, required: true } }, { _id: false })],
      required: false,
      default: undefined,
    },
    quotedMessages: { type: [QuotedMessageSchema], required: false, default: undefined },
    forwardsQuoted: { type: Boolean, required: false, default: undefined },
  },
  { _id: false },
);

const ReplySchema = new Schema<ReplyDoc>(
  {
    productId: { type: Schema.Types.UUID, required: true },
    status: { type: String, required: true },
    sendAt: { type: Date, required: true },
    sentAt: { type: Date, required: false, default: null },
    failureReason: { type: String, required: false, default: null },
    effectsAppliedAt: { type: Date, required: false, default: null },
    channelWaitSince: { type: Date, required: false, default: null },
    channelWarnedAt: { type: Date, required: false, default: null },
    awaitCustomerReply: { type: Boolean, required: false, default: false },
    sendNumber: { type: Number, required: false, default: 1 },
    deliveryDelayedAt: { type: Date, required: false, default: null },
    bounceCode: { type: String, required: false, default: null },
    includeConversation: { type: Boolean, required: false, default: undefined },
    fieldRequestId: { type: Schema.Types.UUID, required: false, default: undefined },
    fromAgentEmail: { type: Boolean, required: false, default: undefined },
    viaMcpClient: { type: String, required: false, default: undefined },
    heldBy: { type: new Schema({ commonReplyId: { type: Schema.Types.UUID, required: true }, until: { type: Date, required: true } }, { _id: false }), required: false },
  },
  { _id: false },
);

export const MessageSchema = new Schema<MessageDoc>(
  {
    _id: { type: Schema.Types.UUID, required: true },
    version: { type: Number, required: true },
    tenantId: { type: Schema.Types.UUID, required: true },
    ticketId: { type: Schema.Types.UUID, required: true },
    productId: { type: Schema.Types.UUID, required: false, default: undefined },
    visibility: { type: String, required: true },
    bodyFormat: { type: String, required: false, default: undefined },
    author: { type: AuthorSchema, required: true },
    createdAt: { type: Date, required: true },
    reply: { type: ReplySchema, required: false, default: null },
    attachmentIds: { type: [Schema.Types.UUID], required: false, default: undefined },
    email: { type: EmailSchema, required: false, default: undefined },
    pii: { type: PiiSchema, required: true },
    externalId: { type: String, required: false, default: undefined },
    knownMessageIds: { type: [String], required: false, default: undefined },
    importVersion: { type: Number, required: false, default: undefined },
    writtenByAgentId: { type: Schema.Types.UUID, required: false, default: undefined },
    viaMcpClient: { type: String, required: false, default: undefined },
    copiedFrom: {
      type: new Schema<NonNullable<MessageDoc['copiedFrom']>>({ ticketId: { type: Schema.Types.UUID, required: true }, messageId: { type: Schema.Types.UUID, required: true } }, { _id: false }),
      required: false,
      default: undefined,
    },
  },
  { collection: MESSAGES_COLLECTION, versionKey: false, timestamps: false },
);

// The thread of a ticket, in the order it was written: the index serves the filter and the sort (the id breaks a tie of instants). It starts with the
// tenant, like every index of a tenant-scoped collection (ADR-0030).
MessageSchema.index({ tenantId: 1, ticketId: 1, createdAt: 1, _id: 1 });
// ADR-0034 §1, ADR-0048 §4: an e-mail is received once in the organization, however many mailboxes it reached and however often it is polled. The same key
// finds the message an answer refers to (`In-Reply-To`, `References`).
MessageSchema.index({ tenantId: 1, 'email.messageId': 1 }, { unique: true, partialFilterExpression: { 'email.messageId': { $type: 'string' } } });
// ADR-0078 §2: a comment of the source help desk is imported once in its ticket, so a new pass adds only the comments the ticket does not have. PARTIAL, so
// the messages that were never imported (no `externalId`) are not in it. Built by the schema when the app starts, like every index (no data has the field yet).
MessageSchema.index({ tenantId: 1, ticketId: 1, externalId: 1 }, { unique: true, partialFilterExpression: { externalId: { $type: 'string' } } });
// ADR-0078 §7: a customer's answer to an e-mail the source help desk sent finds the imported message by any of its `Message-ID`s (multikey). Not unique: the
// source names them, and a repeat must not refuse an import; PARTIAL, so only the imported messages that have some are in it (the field is never stored empty).
// `$exists` rather than `$type`: a plain `{ knownMessageIds: { $in: [...] } }` implies it, so the lookup uses the index without repeating the filter.
MessageSchema.index({ tenantId: 1, knownMessageIds: 1 }, { partialFilterExpression: { knownMessageIds: { $exists: true } } });
// Decision D3: the replies not yet sent, which the purge of the signature files asks about. PARTIAL, so its size follows them and not every message stored.
export const UNSENT_REPLY_STATUSES = ['SCHEDULED', 'SENDING'] as const;
MessageSchema.index({ tenantId: 1, 'reply.status': 1 }, { partialFilterExpression: { 'reply.status': { $in: [...UNSENT_REPLY_STATUSES] } } });
// ADR-0082 §6 phase B: the text search of the inbox reads the bodies too (their search form, ADR-0087 §9: `MessageDoc.pii`), through the `$text` engine (the fallback of Atlas Search, so it always exists). The
// tenant leads as an equality, which `$text` requires before the text part and the chokepoint always adds; Spanish words, stemmed, case and accents ignored,
// like the tickets' (`ticket.schema.ts`), with the same `language_override`, so a `language` field never switches the analyzer. ONE text index per collection.
// Built when the app starts over the messages already stored (a deployment note).
export const MESSAGE_TEXT_INDEX_NAME = 'message_text';
MessageSchema.index({ tenantId: 1, 'pii.body': 'text' }, { name: MESSAGE_TEXT_INDEX_NAME, default_language: 'spanish', language_override: TICKET_TEXT_INDEX_LANGUAGE_OVERRIDE });
