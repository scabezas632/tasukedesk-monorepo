import type { McpOAuthClientId } from '@tasuke/contracts/mcp-client-ids';
import { mapAttachmentReferences, toMessageMarkdown } from '@tasuke/contracts/message-markdown';
import { AggregateRoot } from '../../shared/kernel/aggregate-root.js';
import type { DomainContext } from '../../shared/kernel/domain-context.js';
import { eventOf } from '../../shared/kernel/event-factory.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { checkMarkdownBody, documentOf, inlineReferencesOf, MAX_MARKDOWN_BODY, plainTextOf, plainTextWithoutReferencesOf, searchTextOf, imageMarkerLabelOf, withoutAttachmentReferences, withoutImageMarkers } from '../../shared/kernel/message-body.js';
import type { InlineReferences, MessageBodyFormat, QuotedMessageSpan } from '../../shared/kernel/message-body.js';
import { characterCount } from '../../shared/kernel/text.js';
import { isCanonicalUuid } from '../../shared/kernel/uuid.js';
import { withoutQuotedLines } from './quoted-lines.js';
import { copyQuotedMessages, quotedMessagesField, quotedMessagesOf } from './quoted-messages.js';
import { cleanExternalId } from './ticket.js';
import { isMessageVisibility, MessageVisibility } from './ticket-vocabulary.js';
import { InvalidMessageDataError, InvalidMessageMarkdownError, ReplyCancelNotAllowedError, ReplyDeliveryStateError, ReplyInCommonReplyError, ReplySendNowNotAllowedError } from './ticketing.errors.js';

/**
 * Who wrote a message. Customers write public messages; agents write internal notes and, through `ReplyToCustomer` only, replies (golden rules 1 and 2). An
 * `IMPORTED` author wrote it in another help desk and matched no agent here (ADR-0078 §4): only the name it showed there, never an id, so it is never an actor
 * and never resolved as an agent or a contact. `id?: never` keeps `author.id` readable (as `undefined`) on the union. PERSONAL DATA: the display name.
 */
export type MessageAuthor = PersonAuthor | AutomationAuthor | IntegrationAuthor | ImportedAuthor;

export interface PersonAuthor {
  type: 'CONTACT' | 'AGENT';
  id: string;
}

/** ADR-0085 §3, §5: a rule of the product left an internal note; `id` is the rule's. Never a public message: a rule never writes to the customer (golden rule 1). */
export interface AutomationAuthor {
  type: 'AUTOMATION';
  id: string;
}

/**
 * ADR-0126 §2, §3: an integration left the fixed internal note that explains a change it could not apply; `id` is its connection's. Never a public message
 * (golden rule 1), and the panel shows it by the integration's name (only Linear today).
 */
export interface IntegrationAuthor {
  type: 'INTEGRATION';
  id: string;
}

export interface ImportedAuthor {
  type: 'IMPORTED';
  displayName: string;
  id?: never;
}

export interface MessageSnapshot {
  id: string;
  version: number;
  ticketId: string;
  visibility: MessageVisibility;
  author: MessageAuthor;
  /** PERSONAL DATA: whatever a person typed. Never in an event, a log line or a span; stored apart under `pii` so it can be anonymized. */
  body: string;
  /**
   * ADR-0087 §1: where the body comes from, not a preference. `MARKDOWN` for what an agent writes in the panel or through the agents' API, a body of the
   * closed subset (`@tasuke/contracts/message-markdown`); `PLAIN` for what reaches the ticket from the customer or another system, and for every message
   * stored before the format (read as `PLAIN`, never migrated).
   */
  bodyFormat: MessageBodyFormat;
  createdAt: Date;
  /** The delivery of a reply to the customer (a PUBLIC message an agent wrote); `null` for every other message. */
  reply: ReplyDetails | null;
  /** ADR-0049: the files of the message, in the order they were given. They take the visibility of the message (golden rule 2). Empty for most. */
  attachmentIds: readonly string[];
  /** What the e-mail channel knows of the message (ADR-0048 §4, §6): a customer's mail, or a reply once it left by e-mail. Absent for every other message. */
  email?: EmailDetails;
  /** ADR-0078 §2: the id of the comment an imported message was in its source help desk, so that a new pass adds only new comments. Absent for every other message. */
  externalId?: string;
  /**
   * ADR-0078 §7: the `Message-ID`s (without angle brackets) of the e-mails the source help desk sent with an imported comment, so that a customer's answer to
   * one of them threads here. Absent for every other message, and when there are none.
   */
  knownMessageIds?: readonly string[];
  /**
   * ADR-0106 §4: the version of the importer that wrote the body of an imported message (`IMPORTER_VERSION` since ADR-0105), so a re-sync takes a message
   * once. Absent on a message imported before it, which counts as the first, and on every message written here. Not personal data.
   */
  importVersion?: number;
  /**
   * ADR-0110 §5: the agent who wrote a requester message of an internal request (the interlocutor of the dependency, or the agent who opened it), by id. The
   * author stays the requester contact: the message is the requester side of the conversation, never a reply of the product (golden rule 1). Absent for every
   * other message and on every message stored before it. Not personal data.
   */
  writtenByAgentId?: string;
  /**
   * ADR-0156 §11: on an internal note, the MCP client (an OAuth client id such as `claude`) whose assistant wrote it for the agent; the author stays the agent. A reply keeps
   * its own mark inside `reply` (ADR-0153 §2). Shown to agents in the panel only: never in the customer's view, the widget, the e-mail or an event payload. Absent on every
   * other message and on every message stored before it. Not personal data.
   */
  viaMcpClient?: McpOAuthClientId;
  /**
   * ADR-0095 §4: the message of another ticket this one is a copy of, by id, when a move to another product copied it into the ticket it opened. Absent for
   * every other message and on every message stored before it. Not personal data.
   */
  copiedFrom?: MessageCopiedFrom;
  /**
   * ADR-0108 §4, §5: where the links of a PLAIN body stand, so the panel shows each text as a link and hides the address written after it. Measured on intake
   * (an e-mail, an imported comment) only: absent on every other message, on one stored before them and when there are none. Hints for the panel, like the
   * ADR-0073 offsets: the body keeps every address, and nothing but the panel reads them (ADR-0108 §3, §7).
   */
  links?: readonly LinkMark[];
  /**
   * ADR-0137 §5: where the data tables of a PLAIN body stand, written in columns of spaces, so the panel draws them in a fixed-width font without cutting their
   * lines. Measured on intake (an e-mail) only: absent on every other message, on one stored before them and when there are none. Hints for the panel, like
   * `links`: the body is the same text, and nothing but the panel reads them.
   */
  tables?: readonly TableMark[];
}

/** A data table of a PLAIN body (ADR-0137 §5): `start`/`length` is its text, in UTF-16 code units of the stored body, like `LinkMark`. */
export interface TableMark {
  readonly start: number;
  readonly length: number;
}

/**
 * A link of a PLAIN body (ADR-0108 §4): `start`/`length` is its text, and `hiddenStart`/`hiddenLength` the span right after it that the panel hides, the
 * address as the body writes it (` <url>` in an e-mail, ` [url]` in an imported comment, with the blanks before it). Offsets are UTF-16 code units of the
 * stored body, like `InlineImage`. PERSONAL DATA: `href` is an address a person wrote, like the body: never in an event, a log line or a metric.
 */
export interface LinkMark {
  readonly start: number;
  readonly length: number;
  readonly hiddenStart: number;
  readonly hiddenLength: number;
  readonly href: string;
}

/** ADR-0095 §4: the ticket and the message a copied message comes from. Ids only. */
export interface MessageCopiedFrom {
  readonly ticketId: string;
  readonly messageId: string;
}

/** What copying a message takes (ADR-0095 §4): the ticket it goes to and the copies of its files, one for each of the source's and in its order. */
export interface CopyMessageInput {
  readonly ticketId: string;
  readonly attachmentIds?: readonly string[];
  readonly id?: string;
}

/** ADR-0106 §4: the importer of comments since ADR-0105 (whitespace, `html_body` and the inline images in place); 1 is the one before it. */
export const IMPORTER_VERSION = 2;

/** What re-importing the body of a comment takes (ADR-0106 §3): the body as a new import computes it, its format, and the files added to the message. */
export interface ReimportBodyInput {
  readonly body: string;
  readonly bodyFormat: MessageBodyFormat;
  readonly addedAttachmentIds: readonly string[];
  /** ADR-0108 §5: the link marks of the body as the import computes them now; none by default, so a changed body never keeps marks of the old one. */
  readonly links?: readonly LinkMark[];
}

/** A snapshot as the store may hold it: a message stored before ADR-0087 has no `bodyFormat` (it is `PLAIN`). */
export type StoredMessageSnapshot = Omit<MessageSnapshot, 'bodyFormat'> & { bodyFormat?: MessageBodyFormat | undefined };

/**
 * Why a file of an inbound e-mail was not kept (ADR-0048 §6, ADR-0049 §2-3): the message still enters, and says so to the agents. `MACROS` (ADR-0180 §3): an Excel
 * workbook of before 2007 with macros, or with a password that hides whether it has them.
 */
export const RejectedAttachmentReason = { TOO_LARGE: 'TOO_LARGE', TOO_MANY: 'TOO_MANY', TYPE_NOT_ALLOWED: 'TYPE_NOT_ALLOWED', MACROS: 'MACROS', EMPTY: 'EMPTY' } as const;
export type RejectedAttachmentReason = (typeof RejectedAttachmentReason)[keyof typeof RejectedAttachmentReason];
const REJECTED_ATTACHMENT_REASONS: readonly string[] = Object.values(RejectedAttachmentReason);

export interface RejectedAttachment {
  /** PERSONAL DATA, like the name of a kept file: stored under `pii`, never in an event or a log. */
  readonly filename: string;
  readonly size: number;
  readonly reason: RejectedAttachmentReason;
}

/**
 * The e-mail facts of a message (ADR-0048). `messageId` is its `Message-ID` without the angle brackets: unique in the organization (idempotent intake, ADR-0034
 * §1, and the threading of the next answer, §4). `senderAuthenticated`: SPF or DKIM passed aligned with `From`. `quoteStart`: where the quoted history starts in
 * the body (the panel folds it; the body keeps everything). `truncated`: the body was cut at 20,000 characters and the whole text is a derived attachment.
 * ADR-0073: `signatureStart`, where the customer's signature starts (before the quote; folded by the panel, left out of Slack), and `inlineImages`, the
 * `[image: X]` markers of the body that stand for a file of the message. Both are measured on intake only: a message stored before them has none.
 */
export interface EmailDetails {
  readonly messageId: string;
  readonly senderAuthenticated: boolean;
  readonly quoteStart: number | null;
  readonly truncated: boolean;
  readonly rejectedAttachments: readonly RejectedAttachment[];
  readonly signatureStart: number | null;
  readonly inlineImages: readonly InlineImage[];
  /**
   * ADR-0167 §1: the messages the body quotes, as offsets into it, in its order (the newest first), from the first one to its end. Absent when it quotes none,
   * when they could not be told apart and on every e-mail stored before them. Their authors and dates are what the e-mail wrote: never verified.
   */
  readonly quotedMessages?: readonly QuotedMessageSpan[];
  /** ADR-0167 §2: the e-mail forwards those messages: they are what it says, not the history of a reply. Absent for a reply and without any. */
  readonly forwardsQuoted?: boolean;
}

/** An `[image: X]` marker of the body (ADR-0073 §1): its offset and length, and the id of the attachment of the message it stands for. */
export interface InlineImage {
  readonly start: number;
  readonly length: number;
  readonly attachmentId: string;
}

/**
 * The details as a message is given them: without the ADR-0073 fields, none (a reply, a message built before them). `links`: the link marks of the body the
 * intake measured (ADR-0108 §4), which ride with the e-mail on its way in and are kept with the message, not with its e-mail details: an imported comment has
 * them and no e-mail. `tables` (ADR-0137 §5) go the same way.
 */
export type EmailDetailsInput = Omit<EmailDetails, 'signatureStart' | 'inlineImages'> & Partial<Pick<EmailDetails, 'signatureStart' | 'inlineImages'>> & { readonly links?: readonly LinkMark[]; readonly tables?: readonly TableMark[] };

/** RFC 5322 allows 998 characters a line: a longer id is no Message-ID. */
const MAX_EMAIL_MESSAGE_ID = 998;
const MAX_REJECTED_ATTACHMENTS = 100;
/** One per recipient of a notification of the source help desk: generous for a comment, small enough not to fill a document. */
const MAX_KNOWN_MESSAGE_IDS = 100;
const MAX_AUTHOR_NAME = 200;
const CONTROL_OR_SEPARATOR = /[\p{Cc}\p{Zl}\p{Zp}]/u;

/** A `Message-ID` as a message keeps it: without angle brackets, not blank, on one line and no longer than RFC 5322 allows. */
const isEmailMessageId = (messageId: unknown): messageId is string =>
  typeof messageId === 'string' && messageId.trim() !== '' && messageId.length <= MAX_EMAIL_MESSAGE_ID && !/[\s<>]/.test(messageId);

/**
 * The details in the one form a message keeps them, or `undefined` when they break a rule (the caller says the field `email`). The ADR-0073 offsets are
 * hints for the panel: one that does not fit the body (or a marker of a file the message does not have) is dropped, never a reason to refuse the message.
 */
function cleanEmailDetails(details: EmailDetailsInput, body: string, attachmentIds: readonly string[]): EmailDetails | undefined {
  const { messageId, senderAuthenticated, quoteStart, truncated, rejectedAttachments } = details;
  if (!isEmailMessageId(messageId)) return undefined;
  if (typeof senderAuthenticated !== 'boolean' || typeof truncated !== 'boolean') return undefined;
  if (quoteStart !== null && (!Number.isSafeInteger(quoteStart) || quoteStart < 0 || quoteStart > body.length)) return undefined;
  if (!Array.isArray(rejectedAttachments) || rejectedAttachments.length > MAX_REJECTED_ATTACHMENTS) return undefined;
  const listed: readonly RejectedAttachment[] = rejectedAttachments;
  const rejected = listed.map((file) => ({ filename: file.filename, size: file.size, reason: file.reason }));
  if (rejected.some((file) => typeof file.filename !== 'string' || file.filename.trim() === '' || !Number.isSafeInteger(file.size) || file.size < 0 || !REJECTED_ATTACHMENT_REASONS.includes(file.reason))) return undefined;
  const quotedMessages = quotedMessagesOf(details.quotedMessages, body);
  const signatureStart = signatureStartOf(details.signatureStart, quotedMessages[0] === undefined ? quoteStart : Math.min(quoteStart ?? body.length, quotedMessages[0].start), body);
  return { messageId, senderAuthenticated, quoteStart, truncated, rejectedAttachments: rejected, signatureStart, inlineImages: inlineImagesOf(details.inlineImages, body, attachmentIds), ...quotedMessagesField(quotedMessages, details.forwardsQuoted) };
}

/**
 * ADR-0073 §2, ADR-0104 §4 (1): the one rule every cut of a customer's text follows: the body before the first of these positions, with the blanks before it;
 * the whole body without one. What a position that cannot be trusted (not a whole number, negative or past the end of the body) does is the caller's:
 * `FAIL_CLOSED` cuts the whole text, so a damaged position never lets the signature or the quoted history leave (the MCP, ADR-0104 §4); `SLICE` cuts where the
 * position says, as the Slack mirror always did (ADR-0073 §2). Only a stored message can hold one: a new message's positions are checked when it is built.
 */
function bodyBeforeCuts(body: string, cuts: readonly (number | null)[], untrusted: 'FAIL_CLOSED' | 'SLICE'): string {
  const trusted = (cut: number): boolean => Number.isSafeInteger(cut) && cut >= 0 && cut <= body.length;
  const at = cuts.filter((cut): cut is number => cut !== null).map((cut) => (untrusted === 'SLICE' || trusted(cut) ? cut : 0));
  return at.length === 0 ? body : body.slice(0, Math.min(...at)).trimEnd();
}

/** ADR-0073 §2: a whole offset inside the body, before the quote when there is one; anything else is no signature. */
function signatureStartOf(signatureStart: number | null | undefined, quoteStart: number | null, body: string): number | null {
  if (signatureStart === undefined || signatureStart === null || !Number.isSafeInteger(signatureStart) || signatureStart < 0 || signatureStart >= body.length) return null;
  return quoteStart !== null && signatureStart >= quoteStart ? null : signatureStart;
}

/** ADR-0073 §1: the markers inside the body, of a file of the message, in body order; one that overlaps the marker before it is dropped. */
function inlineImagesOf(markers: readonly InlineImage[] | undefined, body: string, attachmentIds: readonly string[]): InlineImage[] {
  if (!Array.isArray(markers)) return [];
  const listed: readonly InlineImage[] = markers;
  const fitting = listed
    .map((marker) => ({ start: marker.start, length: marker.length, attachmentId: marker.attachmentId }))
    .filter((marker) => Number.isSafeInteger(marker.start) && Number.isSafeInteger(marker.length) && marker.start >= 0 && marker.length > 0 && marker.start + marker.length <= body.length && attachmentIds.includes(marker.attachmentId))
    .sort((a, b) => a.start - b.start);
  const kept: InlineImage[] = [];
  for (const marker of fitting) {
    const previous = kept.at(-1);
    if (previous === undefined || marker.start >= previous.start + previous.length) kept.push(marker);
  }
  return kept;
}

/** ADR-0108 §2: a link leads only to a web address. */
function isWebAddress(href: string): boolean {
  if (!URL.canParse(href)) return false;
  const { protocol } = new URL(href);
  return protocol === 'http:' || protocol === 'https:';
}

/** What a mark may hide: the address it leads to, in angle or square brackets, after blanks. Nothing else, so the panel never hides text the agent should read. */
const hidesItsAddress = (hidden: string, href: string): boolean => {
  const written = hidden.trimStart();
  return written === `<${href}>` || written === `[${href}]`;
};

/**
 * ADR-0108 §4, §5: the link marks of a PLAIN body that fit it, in body order. The hidden span starts right where the text ends (both intakes write ` <url>`
 * right after the text, so a span elsewhere is a mismatch, not a link) and holds the address only. A mark over an inline image marker (`images`) or over the
 * mark before it is dropped, as one to anything but `http`/`https`: hints for the panel, never a reason to refuse the message. A MARKDOWN body keeps none.
 */
function linksOf(marks: readonly LinkMark[] | undefined, body: string, format: MessageBodyFormat, images: readonly InlineImage[], tables: readonly TableMark[] = []): LinkMark[] {
  if (!Array.isArray(marks) || format !== 'PLAIN') return [];
  const listed: readonly LinkMark[] = marks;
  const overlapsImage = (start: number, end: number): boolean => images.some((image) => start < image.start + image.length && image.start < end);
  const inTable = (start: number, end: number): boolean => tables.some((table) => start < table.start + table.length && table.start < end); // ADR-0137 §6: the columns need the address where the text wrote it
  const fitting = listed
    .map((mark) => ({ start: mark.start, length: mark.length, hiddenStart: mark.hiddenStart, hiddenLength: mark.hiddenLength, href: mark.href }))
    .filter(
      (mark) =>
        [mark.start, mark.length, mark.hiddenStart, mark.hiddenLength].every(Number.isSafeInteger) &&
        mark.start >= 0 &&
        mark.length > 0 &&
        mark.hiddenLength > 0 &&
        mark.hiddenStart === mark.start + mark.length &&
        mark.hiddenStart + mark.hiddenLength <= body.length &&
        typeof mark.href === 'string' &&
        isWebAddress(mark.href) &&
        hidesItsAddress(body.slice(mark.hiddenStart, mark.hiddenStart + mark.hiddenLength), mark.href) &&
        !overlapsImage(mark.start, mark.hiddenStart + mark.hiddenLength) &&
        !inTable(mark.start, mark.hiddenStart + mark.hiddenLength),
    )
    .sort((a, b) => a.start - b.start);
  const kept: LinkMark[] = [];
  for (const mark of fitting) {
    const previous = kept.at(-1);
    if (previous === undefined || mark.start >= previous.hiddenStart + previous.hiddenLength) kept.push(mark);
  }
  return kept;
}

/**
 * ADR-0137 §5: the table marks of a PLAIN body that fit it, in body order: whole offsets inside the body, with some length, not over the mark before it and not
 * across the start of the quoted history or of the signature (a mark inside either is kept: the panel folds them as a whole). Hints for the panel, never a
 * reason to refuse the message, and the text is never cut. A MARKDOWN body keeps none.
 */
function tablesOf(marks: readonly TableMark[] | undefined, body: string, format: MessageBodyFormat, cuts: readonly (number | null)[]): TableMark[] {
  if (!Array.isArray(marks) || format !== 'PLAIN') return [];
  const listed: readonly TableMark[] = marks;
  const crossesCut = (start: number, end: number): boolean => cuts.some((cut) => cut !== null && start < cut && cut < end);
  const fitting = listed
    .map((mark) => ({ start: mark.start, length: mark.length }))
    .filter((mark) => [mark.start, mark.length].every(Number.isSafeInteger) && mark.start >= 0 && mark.length > 0 && mark.start + mark.length <= body.length && !crossesCut(mark.start, mark.start + mark.length))
    .sort((a, b) => a.start - b.start);
  const kept: TableMark[] = [];
  for (const mark of fitting) {
    const previous = kept.at(-1);
    if (previous === undefined || mark.start >= previous.start + previous.length) kept.push(mark);
  }
  return kept;
}

/** The table marks as a field to spread: none when empty (ADR-0137 §5: absent, like every field a message rarely has). */
const tablesField = (tables: readonly TableMark[]): { tables?: readonly TableMark[] } => (tables.length === 0 ? {} : { tables });

/** The link marks as a field to spread: none when empty (ADR-0108: absent, like every field a message rarely has). */
const linksField = (links: readonly LinkMark[]): { links?: readonly LinkMark[] } => (links.length === 0 ? {} : { links });

/**
 * ADR-0008, ADR-0048 §9, ADR-0061 §4: `SCHEDULED → SENDING → SENT | FAILED`, `SENT → FAILED` (a bounce of the current send), `SCHEDULED → CANCELLED`,
 * `FAILED → SCHEDULED` (resend).
 */
export const DeliveryStatus = {
  SCHEDULED: 'SCHEDULED',
  SENDING: 'SENDING',
  SENT: 'SENT',
  FAILED: 'FAILED',
  CANCELLED: 'CANCELLED',
} as const;
export type DeliveryStatus = (typeof DeliveryStatus)[keyof typeof DeliveryStatus];
export const DELIVERY_STATUSES: readonly DeliveryStatus[] = Object.freeze(Object.values(DeliveryStatus));

/** Why a reply failed for good (ADR-0048 §9): a closed set, so that an event and the audit trail can carry it (never an address or a provider message). */
export const ReplyFailureReason = {
  RECIPIENT_REJECTED: 'RECIPIENT_REJECTED',
  MESSAGE_REJECTED: 'MESSAGE_REJECTED',
  RETRIES_EXHAUSTED: 'RETRIES_EXHAUSTED',
  /** ADR-0049 §5: a file of the reply was found infected, or the scanner did not clear it in time: the reply never leaves with it. */
  ATTACHMENTS_NOT_CLEARED: 'ATTACHMENTS_NOT_CLEARED',
  /** ADR-0072 §8: a file of the reply expired under the retention policy before it left: it can never be sent with it. */
  ATTACHMENTS_EXPIRED: 'ATTACHMENTS_EXPIRED',
  /** Decision of 2026-10-12: the ticket's mailbox became READ_ONLY while the reply waited; it never leaves, and switching back does not send it. */
  MAILBOX_READ_ONLY: 'MAILBOX_READ_ONLY',
  /** ADR-0191 §5: the data of its person were frozen while the reply waited. It can be sent again once they are not. */
  DATA_FROZEN: 'DATA_FROZEN',
  /** ADR-0061 §4: it was SENT, and the delivery report of its current send said it bounced. Its `ReplyDelivered` happened, and its effects stay (§5). */
  BOUNCED: 'BOUNCED',
} as const;
export type ReplyFailureReason = (typeof ReplyFailureReason)[keyof typeof ReplyFailureReason];
export const REPLY_FAILURE_REASONS: readonly ReplyFailureReason[] = Object.freeze(Object.values(ReplyFailureReason));

/** Why a reply bounced (ADR-0061 §6), from the class and subject of the report's `Status` (RFC 3463): a closed set, never the text of the report. */
export const BounceCode = {
  /** `5.1.x`: the address does not exist. */
  UNKNOWN_RECIPIENT: 'UNKNOWN_RECIPIENT',
  /** `5.2.2`. */
  MAILBOX_FULL: 'MAILBOX_FULL',
  /** Any other `5.2.x`, a disabled mailbox for one. */
  MAILBOX_UNAVAILABLE: 'MAILBOX_UNAVAILABLE',
  /** `5.7.x`: refused by policy or security. */
  REJECTED: 'REJECTED',
  /** Anything else, or a `failed` action without a class 5 status. */
  OTHER: 'OTHER',
} as const;
export type BounceCode = (typeof BounceCode)[keyof typeof BounceCode];
export const BOUNCE_CODES: readonly BounceCode[] = Object.freeze(Object.values(BounceCode));

/** Why a delivery report changed nothing (ADR-0061 §3): not an error, an outcome the channel counts. */
export const DeliveryReportSkip = {
  /** The message is not a reply to the customer. */
  NOT_A_REPLY: 'NOT_A_REPLY',
  /** The report is of an earlier send of the reply, which was resent since. */
  STALE_SEND: 'STALE_SEND',
  /** The reply is FAILED already: the same report again, or a failure before it was sent. */
  ALREADY_FAILED: 'ALREADY_FAILED',
  /** The reply is not SENT (scheduled, being sent or cancelled): nothing left for a report to speak of. */
  NOT_SENT: 'NOT_SENT',
} as const;
export type DeliveryReportSkip = (typeof DeliveryReportSkip)[keyof typeof DeliveryReportSkip];

/** What a delivery report did to a reply: applied, or skipped as an idempotent no-op with the reason. */
export type DeliveryReportResult = { readonly applied: true } | { readonly applied: false; readonly skipped: DeliveryReportSkip };

export interface ReplyDetails {
  /** The product of the ticket, which every event of the reply names. */
  productId: string;
  status: DeliveryStatus;
  /** When the scheduler may deliver it: the end of the undo window (ADR-0008), or the instant of a resend. */
  sendAt: Date;
  /** When it was delivered; `null` until it is SENT. */
  sentAt: Date | null;
  /** Why it failed; `null` unless it is FAILED. */
  failureReason: ReplyFailureReason | null;
  /**
   * When the effects of its delivery were applied to its ticket (golden rule 4); `null` until then. Kept on the reply so that a `ReplyDelivered` that
   * arrives twice (a redelivery, a handler run again) changes the ticket once: the effects are idempotent per reply.
   */
  effectsAppliedAt: Date | null;
  /**
   * Since when the reply waits for its channel (no mailbox configured, a disconnected one): it stays SENDING without spending attempts (ADR-0048 §9), and this
   * makes the wait visible to the agents. `null` while it does not wait. `channelWarnedAt` is when an operator was last warned of it (once an hour).
   */
  channelWaitSince: Date | null;
  channelWarnedAt: Date | null;
  /**
   * PERSONAL DATA (the agent's name may be in it): the product's signature resolved when the reply was written (ADR-0048 §8), kept apart from the body so
   * that what the panel shows is what leaves; `null` when the product has none. Never in an event or a log.
   */
  signature: string | null;
  /** PERSONAL DATA, like the signature: the display name the reply leaves with (ADR-0048 §8, `AGENT_AND_PRODUCT` or `PRODUCT_ONLY`). */
  senderName: string;
  /**
   * ADR-0058 §3 (D11): the agent marked it «Esperar respuesta del cliente» while the ticket was escalated. It travels with the reply and only acts on its
   * delivery (golden rule 4): the customer's SLA clocks pause until the customer writes or the escalation window closes. `false` for a reply stored before.
   */
  awaitCustomerReply: boolean;
  /**
   * ADR-0061 §3: which send of the reply this is, 1 on the first and one more on every resend. The channel tells the sends apart by it (the e-mail
   * `Message-ID`), so a bounce or an uncertain retry of an earlier send never stands for the current one. A reply stored before it is on its first send.
   */
  sendNumber: number;
  /**
   * ADR-0061 §4: when the last report of a delay of the current send arrived; the reply stays SENT and only shows it. `null` without one, and again after a
   * resend. No event: a visible fact, like `channelWaitSince`.
   */
  deliveryDelayedAt: Date | null;
  /** ADR-0061 §6: why it bounced, while it is FAILED with the reason `BOUNCED`; `null` otherwise. */
  bounceCode: BounceCode | null;
  /** ADR-0076 §5: the common reply that holds this reply until it releases it (never sent alone); absent for every other reply, and after a resend. */
  heldBy?: ReplyHold;
  /**
   * ADR-0141 §3: what the agent adds to and removes from the ticket's copy with this reply, normalized. PERSONAL DATA (stored under `pii`). Applied when the reply is
   * delivered (golden rule 4), never when it is scheduled, and kept through a failure and a resend. Absent when the reply changes nothing (and on a reply stored before).
   */
  copyChange?: ReplyCopyChange;
  /** ADR-0141 §5: «Incluir la conversación»: the e-mail carries the ticket's public conversation under the reply. Absent when not (and on a reply stored before). */
  includeConversation?: boolean;
  /**
   * ADR-0145 §8: the reply asks the customer for the missing fields: the id of the request that the e-mail of this send makes, a new one on every resend. Never the link,
   * which the e-mail channel writes. Absent when the reply does not ask, and once its e-mail left without the link (nothing was missing any more).
   */
  fieldRequestId?: string;
  /**
   * ADR-0141 §3: the copy (`Cc`) the e-mail of this reply left with, normalized: who got it besides the contact. PERSONAL DATA (stored under `pii`). Recorded when
   * the reply is delivered by e-mail, so that its delivery effects add to the ticket's copy, and take out of the awaiting list, exactly the addresses it went to.
   * Absent on a reply not delivered by e-mail, and on one delivered before it was recorded.
   */
  deliveredCc?: readonly string[];
  /**
   * ADR-0150 §2: the reply is the e-mail of an agent that a customer received from the agent's own mailbox, recorded here as already SENT. Tasuke never sent it: it
   * is never resent, undone or sent now, and no delivery report touches it. Absent on every other reply (and on one stored before).
   */
  fromAgentEmail?: true;
  /**
   * ADR-0153 §2: the MCP client (an OAuth client id such as `claude`) whose assistant wrote the reply for the agent; shown to agents in the panel only. Never in the customer's
   * view, the widget, the e-mail or an event. Absent on every other reply (and on one stored before).
   */
  viaMcpClient?: McpOAuthClientId;
}

/** The addresses a reply adds to the copy of its ticket and the ones it removes (ADR-0141 §3). PERSONAL DATA. */
export interface ReplyCopyChange {
  readonly add: readonly string[];
  readonly remove: readonly string[];
}

/** A reply of a common reply, written held (ADR-0076 §5, decision of 2026-10-21): which record releases it, and until when at most it waits for that. */
export interface ReplyHold {
  readonly commonReplyId: string;
  readonly until: Date;
}

export interface ScheduleReplyInput {
  readonly ticketId: string;
  readonly productId: string;
  readonly agentId: string;
  readonly body: string;
  /** ADR-0087 §3: `MARKDOWN` from the panel, the agents' API and Slack (escaped, decision D2); `PLAIN` (the default) only for a common reply stored before the format. */
  readonly bodyFormat?: MessageBodyFormat;
  readonly signature: string | null;
  readonly senderName: string;
  readonly sendAt: Date;
  /** The pending uploads the reply sends (ADR-0049); the use case links them in the same unit of work. */
  readonly attachmentIds?: readonly string[];
  /** ADR-0058 §3: «Esperar respuesta del cliente»; whether the ticket is escalated is the use case's to check. */
  readonly awaitCustomerReply?: boolean;
  /** ADR-0076 §5: written held by a common reply, due at `until` unless released before. */
  readonly heldBy?: ReplyHold;
  /** ADR-0141 §3: the copy changes the reply carries, already normalized and checked by the use case (the contact, the support mailboxes and the cap are its to refuse). */
  readonly copyChange?: ReplyCopyChange;
  /** ADR-0153 §2: the MCP client (an OAuth client id) whose assistant wrote the reply for the agent. Kept with the reply; never leaves to the customer. */
  readonly viaMcpClient?: McpOAuthClientId;
  /** ADR-0141 §5: «Incluir la conversación». */
  readonly includeConversation?: boolean;
  /** ADR-0145 §8: «Pedir al cliente»: its e-mail carries the link to complete the missing fields. */
  readonly requestMissingFields?: boolean;
}

/**
 * What importing a comment takes (ADR-0078 §2-§4, §7): its ticket, visibility, author (a matched contact or agent, or the name of one that matched nobody),
 * text, files and the instant it was written; and, when known, its id in the source help desk and the `Message-ID`s it was e-mailed with. The text is `PLAIN`
 * unless it shows its images in place (ADR-0105 §4, `MARKDOWN`).
 */
export interface ImportMessageInput {
  readonly ticketId: string;
  readonly visibility: string;
  readonly author: MessageAuthor;
  readonly body: string;
  readonly bodyFormat?: MessageBodyFormat;
  readonly createdAt: Date;
  readonly attachmentIds?: readonly string[];
  readonly externalId?: string;
  readonly knownMessageIds?: readonly string[];
  readonly id?: string;
  /** ADR-0108 §5: the link marks of a PLAIN body; a MARKDOWN one writes its links in the markdown and keeps none. */
  readonly links?: readonly LinkMark[];
}

export const CUSTOMER_MESSAGE_ADDED = 'ticketing.customer-message-added';
export const INTERNAL_NOTE_ADDED = 'ticketing.internal-note-added';
export const REPLY_SCHEDULED = 'ticketing.reply-scheduled';
export const REPLY_CANCELLED = 'ticketing.reply-cancelled';
export const REPLY_DELIVERED = 'ticketing.reply-delivered';
export const REPLY_FAILED = 'ticketing.reply-failed';
export const REPLY_RESENT = 'ticketing.reply-resent';
export const REPLY_BOUNCED = 'ticketing.reply-bounced';

/** Generous for an e-mail, small enough that a request cannot be used to fill the store. A limit of the model, not of a channel. */
export const MAX_MESSAGE_BODY = 20_000;
/** ADR-0095 §4 «Motivo»: the reason of a move, 1 to 2000 characters. */
export const MAX_MOVE_REASON = 2000;

const invalid = (field: ConstructorParameters<typeof InvalidMessageDataError>[0]): Result<never, InvalidMessageDataError> => Err(new InvalidMessageDataError(field));

/** The body is kept exactly as it was sent (an e-mail quotes, a person indents). Only an empty one and a NUL are refused. */
export const isAcceptableMessageBody = (body: string, limit: number = MAX_MESSAGE_BODY): boolean => body.trim() !== '' && body.length <= limit && !body.includes('\u0000');

/** ADR-0049 §7 (modifies ADR-0034 §4): a message that carries at least one file may have no text; the other rules of the body stay. */
export const isAcceptableBodyWithFiles = (body: string, limit: number = MAX_MESSAGE_BODY): boolean => body.length <= limit && !body.includes('\u0000');

/**
 * A message of a ticket (docs/03): `PUBLIC` is what the customer sees, `INTERNAL` is a note that never leaves through a
 * customer channel (golden rule 2). Its own aggregate in its own collection; its body is never edited, but for a file that
 * expired (`forgetFiles`) and the re-sync of an imported comment (`reimportBody`). Three kinds: the
 * customer's own message (always public), an agent's internal note, and an agent's reply to the customer (`scheduleReply`,
 * built by `ReplyToCustomer` only, golden rule 1), the one message with a delivery state (ADR-0008, ADR-0048 §9).
 *
 * The body is personal data. The events it records carry ids, the visibility and closed sets, never a character of it.
 */
export class Message extends AggregateRoot<string> {
  /** The form `searchText` answers once derived, or the one the store brought: only `forgetFiles` and `reimportBody` change a body, and they clear this. Not state: derived from it. */
  private searchForm: string | undefined;

  private constructor(private readonly state: MessageSnapshot) {
    super(state.id, state.version);
  }

  /** A customer writes in a ticket that exists: by the widget or the API, or by e-mail with its `email` details and the files it brought (ADR-0048). */
  static customerMessage(
    input: { ticketId: string; productId: string | null; contactId: string; body: string; email?: EmailDetailsInput; attachmentIds?: readonly string[]; id?: string; writtenByAgentId?: string },
    ctx: DomainContext,
  ): Result<Message, InvalidMessageDataError> {
    if (input.id !== undefined && !isCanonicalUuid(input.id)) return invalid('messageId');
    if (input.writtenByAgentId !== undefined && !isCanonicalUuid(input.writtenByAgentId)) return invalid('writtenByAgentId');
    // `productId` is null only for an e-mail on a ticket that is still in triage (ADR-0018): the event says so.
    const message = Message.create(
      MessageVisibility.PUBLIC,
      { ticketId: input.ticketId, ...(input.productId === null ? {} : { productId: input.productId }), body: input.body, author: { type: 'CONTACT', id: input.contactId }, attachmentIds: input.attachmentIds ?? [], email: input.email },
      input.id ?? ctx.nextId(),
      ctx,
    );
    if (message.isErr()) return message;
    const created = message.unwrap();
    // ADR-0110 §5: a requester message an agent wrote is still the requester's (the same event, so SLA and rules react as to a customer), signed by the agent's id.
    const signed = input.writtenByAgentId === undefined ? {} : { writtenByAgentId: input.writtenByAgentId };
    if (input.writtenByAgentId !== undefined) created.state.writtenByAgentId = input.writtenByAgentId;
    created.record(
      eventOf(CUSTOMER_MESSAGE_ADDED, { type: 'Message', id: created.id, productId: input.productId }, { ticketId: input.ticketId, productId: input.productId, messageId: created.id, visibility: MessageVisibility.PUBLIC, ...signed }, ctx),
    );
    return Ok(created);
  }

  /**
   * The request that opens a ticket is its first message. The ticket's own event names it (`ticket-opened`), so it announces
   * nothing by itself, and its id is given because that event is recorded before it is built.
   */
  static openingMessage(
    input: { id: string; ticketId: string; contactId: string; body: string; email?: EmailDetailsInput; attachmentIds?: readonly string[]; writtenByAgentId?: string },
    ctx: DomainContext,
  ): Result<Message, InvalidMessageDataError> {
    if (!isCanonicalUuid(input.id)) return invalid('messageId');
    if (input.writtenByAgentId !== undefined && !isCanonicalUuid(input.writtenByAgentId)) return invalid('writtenByAgentId');
    const message = Message.create(MessageVisibility.PUBLIC, { ticketId: input.ticketId, body: input.body, author: { type: 'CONTACT', id: input.contactId }, attachmentIds: input.attachmentIds ?? [], email: input.email }, input.id, ctx);
    if (message.isOk() && input.writtenByAgentId !== undefined) message.unwrap().state.writtenByAgentId = input.writtenByAgentId; // ADR-0110 §2: the description of an internal request
    return message;
  }

  /**
   * An e-mail of the customer threaded to a DISCARDED ticket (ADR-0035 §3, ADR-0048 §4): stored, so it is there if somebody restores the ticket, but it
   * announces nothing (no notification, outside the metrics) and the ticket does not move.
   */
  static receivedOnDiscarded(input: { ticketId: string; contactId: string; body: string; email: EmailDetailsInput; attachmentIds?: readonly string[]; id?: string }, ctx: DomainContext): Result<Message, InvalidMessageDataError> {
    if (input.id !== undefined && !isCanonicalUuid(input.id)) return invalid('messageId');
    return Message.create(MessageVisibility.PUBLIC, { ticketId: input.ticketId, body: input.body, author: { type: 'CONTACT', id: input.contactId }, attachmentIds: input.attachmentIds ?? [], email: input.email }, input.id ?? ctx.nextId(), ctx);
  }

  /** An agent leaves a note. Whether this agent may see the ticket is the use case's to decide: the policy needs the ticket. */
  static internalNote(
    input: { ticketId: string; productId: string | null; agentId: string; body: string; bodyFormat?: MessageBodyFormat; attachmentIds?: readonly string[]; email?: EmailDetailsInput; viaMcpClient?: McpOAuthClientId },
    ctx: DomainContext,
  ): Result<Message, InvalidMessageDataError | InvalidMessageMarkdownError> {
    if (input.productId !== null && !isCanonicalUuid(input.productId)) return invalid('productId'); // null: a note on a ticket in triage, without a product (ADR-0018)
    const markdown = markdownCheckOf(input.body, input.bodyFormat ?? 'PLAIN', input.attachmentIds ?? []);
    if (markdown.isErr()) return markdown;
    const message = Message.create(
      MessageVisibility.INTERNAL,
      { ticketId: input.ticketId, body: input.body, bodyFormat: input.bodyFormat ?? 'PLAIN', author: { type: 'AGENT', id: input.agentId }, attachmentIds: input.attachmentIds ?? [], email: input.email },
      ctx.nextId(),
      ctx,
    );
    if (message.isErr()) return message;
    const created = message.unwrap();
    if (input.viaMcpClient !== undefined) created.state.viaMcpClient = input.viaMcpClient; // ADR-0156 §11
    created.record(eventOf(INTERNAL_NOTE_ADDED, { type: 'Message', id: created.id, productId: input.productId }, { ticketId: input.ticketId, productId: input.productId, messageId: created.id, visibility: MessageVisibility.INTERNAL }, ctx));
    return Ok(created);
  }

  /**
   * ADR-0085 §3: a rule of the ticket's product leaves an internal note, authored by the rule, with the id its run derived (`id`). Whether it may is the use
   * case's; it carries no files, so a MARKDOWN body (a quick reply's, ADR-0087 §6) references none. `PLAIN` by default: the text a rule's author typed.
   */
  static automationNote(
    input: { ticketId: string; productId: string; ruleId: string; body: string; bodyFormat?: MessageBodyFormat; id?: string },
    ctx: DomainContext,
  ): Result<Message, InvalidMessageDataError | InvalidMessageMarkdownError> {
    if (!isCanonicalUuid(input.productId)) return invalid('productId');
    if (input.id !== undefined && !isCanonicalUuid(input.id)) return invalid('messageId');
    const markdown = markdownCheckOf(input.body, input.bodyFormat ?? 'PLAIN', []);
    if (markdown.isErr()) return markdown;
    const message = Message.create(
      MessageVisibility.INTERNAL,
      { ticketId: input.ticketId, body: input.body, bodyFormat: input.bodyFormat ?? 'PLAIN', author: { type: 'AUTOMATION', id: input.ruleId }, attachmentIds: [] },
      input.id ?? ctx.nextId(),
      ctx,
    );
    if (message.isErr()) return message;
    const created = message.unwrap();
    created.record(eventOf(INTERNAL_NOTE_ADDED, { type: 'Message', id: created.id, productId: input.productId }, { ticketId: input.ticketId, productId: input.productId, messageId: created.id, visibility: MessageVisibility.INTERNAL }, ctx));
    return Ok(created);
  }

  /**
   * ADR-0126 §2: an integration (Linear) leaves on a ticket of its product the fixed note that explains a change it could not apply, authored by its connection,
   * with the id derived from what it explains (`id`). Whether it may is the use case's; it carries no files. `PLAIN` by default.
   */
  static integrationNote(
    input: { ticketId: string; productId: string; connectionId: string; body: string; bodyFormat?: MessageBodyFormat; id: string },
    ctx: DomainContext,
  ): Result<Message, InvalidMessageDataError | InvalidMessageMarkdownError> {
    if (!isCanonicalUuid(input.productId)) return invalid('productId');
    if (!isCanonicalUuid(input.id)) return invalid('messageId');
    const markdown = markdownCheckOf(input.body, input.bodyFormat ?? 'PLAIN', []);
    if (markdown.isErr()) return markdown;
    const message = Message.create(
      MessageVisibility.INTERNAL,
      { ticketId: input.ticketId, body: input.body, bodyFormat: input.bodyFormat ?? 'PLAIN', author: { type: 'INTEGRATION', id: input.connectionId }, attachmentIds: [] },
      input.id,
      ctx,
    );
    if (message.isErr()) return message;
    const created = message.unwrap();
    created.record(eventOf(INTERNAL_NOTE_ADDED, { type: 'Message', id: created.id, productId: input.productId }, { ticketId: input.ticketId, productId: input.productId, messageId: created.id, visibility: MessageVisibility.INTERNAL }, ctx));
    return Ok(created);
  }

  /**
   * An agent's reply to the customer, created `SCHEDULED` until `sendAt` (ADR-0008: the undo window). Whether this agent may reply on the ticket, the
   * window and the resolved signature are the use case's (`ReplyToCustomer`, golden rule 1); nothing else builds one.
   */
  static scheduleReply(input: ScheduleReplyInput, ctx: DomainContext): Result<Message, InvalidMessageDataError | InvalidMessageMarkdownError> {
    if (!(input.sendAt instanceof Date) || Number.isNaN(input.sendAt.getTime())) return invalid('sendAt');
    const markdown = markdownCheckOf(input.body, input.bodyFormat ?? 'PLAIN', input.attachmentIds ?? []);
    if (markdown.isErr()) return markdown;
    const message = Message.create(
      MessageVisibility.PUBLIC,
      { ticketId: input.ticketId, productId: input.productId, body: input.body, bodyFormat: input.bodyFormat ?? 'PLAIN', author: { type: 'AGENT', id: input.agentId }, attachmentIds: input.attachmentIds ?? [] },
      ctx.nextId(),
      ctx,
    );
    if (message.isErr()) return message;
    const created = message.unwrap();
    created.state.reply = { productId: input.productId, status: DeliveryStatus.SCHEDULED, sendAt: new Date(input.sendAt), sentAt: null, failureReason: null, effectsAppliedAt: null, channelWaitSince: null, channelWarnedAt: null, signature: input.signature, senderName: input.senderName, awaitCustomerReply: input.awaitCustomerReply === true, sendNumber: 1, deliveryDelayedAt: null, bounceCode: null, ...holdOf(input.heldBy), ...copyOf(input.copyChange, input.includeConversation), ...(input.requestMissingFields === true ? { fieldRequestId: ctx.nextId() } : {}), ...(input.viaMcpClient === undefined ? {} : { viaMcpClient: input.viaMcpClient }) };
    created.recordReply(REPLY_SCHEDULED, input.productId, { visibility: MessageVisibility.PUBLIC }, ctx);
    return Ok(created);
  }

  /**
   * ADR-0150 §2: the e-mail an active agent sent from their own mailbox, to the customer or to somebody already in the ticket's e-mail conversation, stored as a
   * PUBLIC reply of that agent that is already `SENT` (no undo window; Tasuke sends nothing, golden rule 1) and has no delivery to schedule. It records `ReplyDelivered`,
   * the one event every effect of a reply follows (golden rule 4), exactly as `markDelivered` does. `deliveredCc` is the e-mail's recipients other than the ticket's
   * contact, so that the effects add to the ticket's copy exactly the addresses it went to. Whether it is one is the use case's (`RecordAgentEmail`), never the panel's rules.
   */
  static agentEmailReply(
    input: { ticketId: string; productId: string; agentId: string; body: string; email: EmailDetailsInput; attachmentIds?: readonly string[]; senderName: string; deliveredCc: readonly string[] },
    ctx: DomainContext,
  ): Result<Message, InvalidMessageDataError> {
    if (!isCanonicalUuid(input.productId)) return invalid('productId');
    const message = Message.create(
      MessageVisibility.PUBLIC,
      { ticketId: input.ticketId, productId: input.productId, body: input.body, bodyFormat: 'PLAIN', author: { type: 'AGENT', id: input.agentId }, attachmentIds: input.attachmentIds ?? [], email: input.email },
      ctx.nextId(),
      ctx,
    );
    if (message.isErr()) return message;
    const created = message.unwrap();
    created.state.reply = {
      productId: input.productId,
      status: DeliveryStatus.SENT,
      sendAt: new Date(ctx.now),
      sentAt: new Date(ctx.now),
      failureReason: null,
      effectsAppliedAt: null,
      channelWaitSince: null,
      channelWarnedAt: null,
      signature: null,
      senderName: input.senderName,
      awaitCustomerReply: false,
      sendNumber: 1,
      deliveryDelayedAt: null,
      bounceCode: null,
      deliveredCc: [...input.deliveredCc],
      fromAgentEmail: true,
    };
    created.recordReply(REPLY_DELIVERED, undefined, { authorId: input.agentId }, ctx);
    return Ok(created);
  }

  /**
   * A comment brought from another help desk with its ticket (ADR-0078): written at its own instant, PUBLIC or INTERNAL as it was there (golden rule 2), by a
   * matched contact or agent or by an `IMPORTED` author. It records no event, so no handler of a new message reacts, and it is never a reply: nothing is
   * scheduled or delivered (golden rules 1 and 4). Only the import use case builds one. A MARKDOWN body is checked as any body being written (ADR-0087 §2).
   */
  static import(input: ImportMessageInput, ctx: DomainContext): Result<Message, InvalidMessageDataError | InvalidMessageMarkdownError> {
    if (input.id !== undefined && !isCanonicalUuid(input.id)) return invalid('messageId');
    if (!isMessageVisibility(input.visibility)) return invalid('visibility');
    let author: MessageAuthor;
    if (input.author.type === 'IMPORTED') {
      const displayName = typeof input.author.displayName === 'string' ? input.author.displayName.trim() : '';
      if (displayName === '' || displayName.length > MAX_AUTHOR_NAME || CONTROL_OR_SEPARATOR.test(displayName)) return invalid('author');
      author = { type: 'IMPORTED', displayName };
    } else {
      author = { type: input.author.type, id: input.author.id };
    }
    if (!(input.createdAt instanceof Date) || Number.isNaN(input.createdAt.getTime()) || input.createdAt > ctx.now) return invalid('createdAt');
    let externalId: string | undefined;
    if (input.externalId !== undefined) {
      externalId = cleanExternalId(input.externalId);
      if (externalId === undefined) return invalid('externalId');
    }
    const knownMessageIds = [...new Set(input.knownMessageIds ?? [])];
    if (knownMessageIds.length > MAX_KNOWN_MESSAGE_IDS || !knownMessageIds.every(isEmailMessageId)) return invalid('knownMessageIds');
    const bodyFormat = input.bodyFormat ?? 'PLAIN';
    const markdown = markdownCheckOf(input.body, bodyFormat, input.attachmentIds ?? []);
    if (markdown.isErr()) return markdown;
    const message = Message.create(input.visibility, { ticketId: input.ticketId, body: input.body, bodyFormat, author, attachmentIds: input.attachmentIds ?? [], createdAt: input.createdAt, links: input.links }, input.id ?? ctx.nextId(), ctx);
    if (message.isErr()) return message;
    const created = message.unwrap();
    if (externalId !== undefined) created.state.externalId = externalId;
    if (knownMessageIds.length > 0) created.state.knownMessageIds = knownMessageIds;
    created.state.importVersion = IMPORTER_VERSION;
    return Ok(created);
  }

  /**
   * ADR-0095 §4: a copy of `source`, a message of the ticket a move discarded, in the ticket it opened. It keeps the author, the visibility (an internal note
   * stays INTERNAL: golden rule 2), the format and the instant it was written, and says what it copies (`copiedFrom`). It is no new message and no delivery,
   * like an imported one: it records no event (no handler of a new message reacts, nothing reaches an integration) and a copied reply has no delivery of its
   * own (nothing is scheduled or sent, no first response is met: golden rules 1 and 4), so only a reply that was SENT is copied. It leaves out the e-mail facts
   * of the source, whose `Message-ID` names one message only; the participants of the conversation are the ticket's (`EmailConversation`), not the message's.
   * Its files are `attachmentIds`, the copies of the source's, which a MARKDOWN body then references instead. Which messages a move copies is the use case's.
   */
  static copyOf(source: Message, input: CopyMessageInput, ctx: DomainContext): Result<Message, InvalidMessageDataError> {
    if (input.id !== undefined && !isCanonicalUuid(input.id)) return invalid('messageId');
    if (!isCanonicalUuid(input.ticketId) || input.ticketId === source.state.ticketId) return invalid('ticketId');
    if (source.state.reply !== null && source.state.reply.status !== DeliveryStatus.SENT) return invalid('copiedFrom'); // the customer never received it
    const attachmentIds = [...(input.attachmentIds ?? [])];
    if (attachmentIds.length !== source.state.attachmentIds.length) return invalid('attachmentIds');
    if (attachmentIds.some((attachmentId) => source.state.attachmentIds.includes(attachmentId))) return invalid('attachmentIds'); // each copy is a file of its own
    const copyOf = new Map(source.state.attachmentIds.map((attachmentId, index) => [attachmentId, attachmentIds[index] as string]));
    const body =
      source.state.bodyFormat === 'MARKDOWN' && attachmentIds.length > 0
        ? toMessageMarkdown(mapAttachmentReferences(documentOf(source.state.body), (attachmentId) => copyOf.get(attachmentId) ?? attachmentId)) // a stored body names only its files
        : source.state.body;
    const message = Message.create(
      source.state.visibility,
      { ticketId: input.ticketId, body, bodyFormat: source.state.bodyFormat, author: { ...source.state.author }, attachmentIds, createdAt: source.state.createdAt },
      input.id ?? ctx.nextId(),
      ctx,
    );
    if (message.isErr()) return message;
    const copied = message.unwrap();
    if (source.state.writtenByAgentId !== undefined) copied.state.writtenByAgentId = source.state.writtenByAgentId;
    copied.state.copiedFrom = { ticketId: source.state.ticketId, messageId: source.id };
    return Ok(copied);
  }

  /**
   * ADR-0095 §4 «Motivo», §8: the reason an agent gave for moving a ticket to another product, kept as an INTERNAL plain note of theirs (golden rule 2) in the
   * origin and in the new ticket, with the ids the use case chose. It records no event: `ticket-moved-to-product` names both notes, and no handler of a new note
   * reacts to a move. Text a person typed: never in an event, a log line or the audit trail (golden rule 7).
   */
  static moveReasonNote(input: { readonly id: string; readonly ticketId: string; readonly agentId: string; readonly body: string }, ctx: DomainContext): Result<Message, InvalidMessageDataError> {
    if (!isCanonicalUuid(input.id)) return invalid('messageId');
    if (input.body.trim() === '' || characterCount(input.body) > MAX_MOVE_REASON) return invalid('body');
    return Message.create(MessageVisibility.INTERNAL, { ticketId: input.ticketId, body: input.body, author: { type: 'AGENT', id: input.agentId } }, input.id, ctx);
  }

  /**
   * A stored message, or one stored before ADR-0087, which has no `bodyFormat` and reads as `PLAIN`. `stored.searchText` is its search form when the store holds
   * one (ADR-0087 §9), so that saving a transition does not parse a body that cannot have changed.
   */
  static fromSnapshot(snapshot: StoredMessageSnapshot, stored: { readonly searchText?: string } = {}): Message {
    const message = new Message(copy(snapshot));
    message.searchForm = stored.searchText;
    return message;
  }

  get ticketId(): string {
    return this.state.ticketId;
  }

  get visibility(): MessageVisibility {
    return this.state.visibility;
  }

  /** Whether the customer wrote this message at or after `instant` (P18: an answer to a reply delivered then). Only a PUBLIC message of a contact is the customer's. */
  writtenByCustomerSince(instant: Date): boolean {
    return this.state.author.type === 'CONTACT' && this.state.visibility === MessageVisibility.PUBLIC && this.state.createdAt >= instant;
  }

  /**
   * ADR-0143 §8: whether the customer wrote this message, in public: a PUBLIC message of a contact that no agent wrote for them (ADR-0110 §5). The files an
   * agent may give a `FILE` field are the ones of such messages: never an internal note's nor an agent's reply.
   */
  get isWrittenByCustomerInPublic(): boolean {
    return this.state.author.type === 'CONTACT' && this.state.visibility === MessageVisibility.PUBLIC && this.state.writtenByAgentId === undefined;
  }

  /** ADR-0078 §2: the id of the comment an imported message was in its source help desk; `undefined` for a message written here. */
  get externalId(): string | undefined {
    return this.state.externalId;
  }

  /** ADR-0106 §4: the version of the importer that wrote the body: the stored one, or the first for an imported message stored before it; `undefined` for one written here. */
  get importVersion(): number | undefined {
    return this.state.importVersion ?? (this.state.externalId === undefined ? undefined : 1);
  }

  /** ADR-0095 §4: the message of another ticket this one copies, as a copy; `undefined` for a message written here. */
  get copiedFrom(): MessageCopiedFrom | undefined {
    const from = this.state.copiedFrom;
    return from === undefined ? undefined : { ...from };
  }

  /** ADR-0110 §5: the agent who wrote this requester message of an internal request; `undefined` for every other message. */
  get writtenByAgentId(): string | undefined {
    return this.state.writtenByAgentId;
  }

  /** The contact or agent who wrote it; `undefined` for an `IMPORTED` author, who is nobody here (ADR-0078 §4). */
  get authorId(): string | undefined {
    return this.state.author.id;
  }

  /** The `Message-ID` the message has in an e-mail conversation (ADR-0048 §4), or `undefined`. */
  get emailMessageId(): string | undefined {
    return this.state.email?.messageId;
  }

  /** ADR-0078 §7: the `Message-ID`s of the e-mails the source help desk sent with an imported message, oldest first; empty for a message written here. */
  get knownMessageIds(): readonly string[] {
    return this.state.knownMessageIds ?? [];
  }

  /**
   * ADR-0073 §2: the text the customer wrote, without the signature: the body cut where the detected signature starts (the quote after it goes too), with the
   * blanks before the cut. The whole body, as it is, when no signature was detected (a message of another channel never has one). ADR-0167 §4: without the
   * history of a reply whose messages were told apart either, and what a forward brings stays.
   */
  textWithoutSignature(): string {
    const { signatureStart = null, quotedMessages, forwardsQuoted } = this.state.email ?? {};
    // Where the messages start, not `quoteStart`: an answer written between the lines of a quote above them is what the customer wrote.
    const history = forwardsQuoted === true ? null : (quotedMessages?.[0]?.start ?? null);
    return this.forwardWithoutSignature(null) ?? bodyBeforeCuts(this.state.body, [signatureStart, history], 'SLICE');
  }

  /**
   * ADR-0167 §4: a forward without the signature of who forwards it, up to `end` (`null`: all of it): what it brings is after the signature, and it is what the
   * e-mail says. `undefined` for anything else, a position that cannot be trusted included: the usual cuts decide.
   */
  private forwardWithoutSignature(end: number | null): string | undefined {
    const { body, email } = this.state;
    const start = email?.quotedMessages?.[0]?.start;
    if (email?.forwardsQuoted !== true || start === undefined || email.signatureStart === null || (end !== null && end <= start)) return undefined;
    const { signatureStart } = email;
    if (!Number.isSafeInteger(signatureStart) || signatureStart < 0 || signatureStart >= start) return undefined;
    return `${body.slice(0, signatureStart).trimEnd()}\n\n${body.slice(start, end ?? body.length)}`.trim();
  }

  /**
   * ADR-0104 §4 (1), ADR-0073 §2: only what the customer wrote: the body cut at the first of the detected signature and the quoted history, with the blanks
   * before the cut. The whole body when neither was detected (a message of another channel never has them). ADR-0167 §4: what a forward brings is not quoted
   * history. PERSONAL DATA, like the body.
   */
  textWithoutQuoteOrSignature(): string {
    const quoteStart = this.state.email?.quoteStart ?? null;
    return this.forwardWithoutSignature(quoteStart) ?? bodyBeforeCuts(this.state.body, [this.state.email?.signatureStart ?? null, quoteStart], 'FAIL_CLOSED');
  }

  /** The files of the message (ADR-0049), in the order they were given. */
  get attachmentIds(): readonly string[] {
    return this.state.attachmentIds;
  }

  /** ADR-0087 §1: `MARKDOWN` for what an agent wrote in the subset, `PLAIN` for the rest. */
  get bodyFormat(): MessageBodyFormat {
    return this.state.bodyFormat;
  }

  /**
   * ADR-0087 §7, §8: the plain text of the body: a PLAIN body as it is, a MARKDOWN one derived (links as `text <address>`, no emphasis marks, images by
   * their label). PERSONAL DATA, like the body.
   */
  plainText(image?: (alt: string) => string): string {
    return plainTextOf(this.state.body, this.state.bodyFormat, image === undefined ? {} : { image });
  }

  /**
   * ADR-0150 §5: what the customer reads of a message: its plain text, but an agent's own e-mail (`fromAgentEmail`) without the quoted history it carries (the
   * customer wrote it and has it already), the signature kept. A damaged position cuts the whole text (fail closed), as every cut of a quote does.
   */
  plainTextForCustomer(image?: (alt: string) => string): string {
    if (!this.fromAgentEmail) return this.plainText(image);
    return plainTextOf(bodyBeforeCuts(this.state.body, [this.state.email?.quoteStart ?? null], 'FAIL_CLOSED'), this.state.bodyFormat, image === undefined ? {} : { image });
  }

  /** ADR-0191 §3: only what its author wrote, in plain text: without the history it quotes, wherever it is, nor the messages it forwards, and the signature kept. Fails closed, as the one above. */
  plainTextOfAuthor(): string {
    const { quoteStart = null, quotedMessages } = this.state.email ?? {};
    return plainTextOf(withoutQuotedLines(bodyBeforeCuts(this.state.body, [quoteStart, quotedMessages?.[0]?.start ?? null], 'FAIL_CLOSED')), this.state.bodyFormat);
  }

  /** ADR-0087 §9: what the text search indexes: the body without marks, with the text of its images and the names of its files. PERSONAL DATA. */
  searchText(): string {
    this.searchForm ??= searchTextOf(this.state.body, this.state.bodyFormat);
    return this.searchForm;
  }

  /** ADR-0087 §2: the files the body shows inline (images) and names inline (files); none for a PLAIN body. */
  inlineReferences(): InlineReferences {
    return inlineReferencesOf(this.state.body, this.state.bodyFormat);
  }

  /**
   * ADR-0072 §8 (decision D1): the body stops naming these files, whose retention ran out, and its search form follows. A MARKDOWN body loses its references; a
   * PLAIN one its `[image: X]` markers (ADR-0073 §1), with the fold's offsets moved, and any other marker that reads as one of `names`. Nothing else changes: not the
   * visibility, nor the delivery state, nor `attachmentIds` (the file stays listed, as expired), and no event. `UNREADABLE`: a stored markdown that does not
   * parse, a broken store whose body stays as it is.
   */
  forgetFiles(attachmentIds: ReadonlySet<string>, names: ReadonlySet<string> = new Set()): 'CHANGED' | 'UNCHANGED' | 'UNREADABLE' {
    if (this.state.bodyFormat === 'PLAIN') return this.forgetMarkers(attachmentIds, names);
    const body = withoutAttachmentReferences(this.state.body, attachmentIds);
    if (body === null) return 'UNREADABLE';
    if (body === this.state.body) return 'UNCHANGED';
    this.state.body = body;
    this.searchForm = undefined;
    return 'CHANGED';
  }

  /**
   * ADR-0106 §3-§4, §6: the body of an imported comment, written again as a new import computes it now (ADR-0105 §1-§4): its body and format, and the files
   * added (its inline images), after the ones it has and each once. The body is checked as any body being written (the limit of its format, the subset of a
   * MARKDOWN one, which references only files of the message). Nothing else changes: not the visibility, the author, the instant, the Message-IDs or the
   * files it had; and no event, so nothing reacts. Either way the message takes the current `IMPORTER_VERSION`, so a re-sync takes it once: `UNCHANGED`
   * still has to be saved. Only an imported comment (its source id, never a reply nor an e-mail) is written again: anything else is the use case's bug.
   */
  reimportBody(input: ReimportBodyInput): Result<'CHANGED' | 'UNCHANGED', InvalidMessageDataError | InvalidMessageMarkdownError> {
    if (this.state.externalId === undefined || this.state.reply !== null || this.state.email !== undefined) return invalid('externalId');
    if (input.addedAttachmentIds.some((attachmentId) => !isCanonicalUuid(attachmentId))) return invalid('attachmentIds');
    const attachmentIds = [...new Set([...this.state.attachmentIds, ...input.addedAttachmentIds])];
    const limit = input.bodyFormat === 'MARKDOWN' ? MAX_MARKDOWN_BODY : MAX_MESSAGE_BODY;
    if (!(attachmentIds.length > 0 ? isAcceptableBodyWithFiles(input.body, limit) : isAcceptableMessageBody(input.body, limit))) return invalid('body');
    const markdown = markdownCheckOf(input.body, input.bodyFormat, attachmentIds);
    if (markdown.isErr()) return markdown;
    const links = linksOf(input.links, input.body, input.bodyFormat, []);
    const changed = input.body !== this.state.body || input.bodyFormat !== this.state.bodyFormat || attachmentIds.length !== this.state.attachmentIds.length || JSON.stringify(links) !== JSON.stringify(this.state.links ?? []);
    this.state.importVersion = IMPORTER_VERSION;
    if (!changed) return Ok('UNCHANGED');
    this.state.body = input.body;
    this.state.bodyFormat = input.bodyFormat;
    this.state.attachmentIds = attachmentIds;
    if (links.length === 0) delete this.state.links;
    else this.state.links = links;
    this.searchForm = undefined;
    return Ok('CHANGED');
  }

  private forgetMarkers(attachmentIds: ReadonlySet<string>, names: ReadonlySet<string>): 'CHANGED' | 'UNCHANGED' {
    const { body, email, links, tables } = this.state;
    const markers = email?.inlineImages ?? [];
    const out = withoutImageMarkers({ body, quoteStart: email?.quoteStart ?? null, signatureStart: email?.signatureStart ?? null, markers, links: links ?? [], tables: tables ?? [], quoted: email?.quotedMessages ?? [] }, (marker) => attachmentIds.has(marker.attachmentId), names);
    if (out.body === body && out.markers.length === markers.length) return 'UNCHANGED';
    this.state.body = out.body;
    if (out.links === undefined || out.links.length === 0) delete this.state.links;
    else this.state.links = [...out.links];
    if (out.tables === undefined || out.tables.length === 0) delete this.state.tables;
    else this.state.tables = [...out.tables];
    if (email !== undefined) {
      const details = { ...email };
      delete details.quotedMessages;
      delete details.forwardsQuoted;
      this.state.email = { ...details, quoteStart: out.quoteStart, signatureStart: out.signatureStart, inlineImages: [...out.markers], ...quotedMessagesField(quotedMessagesOf(out.quoted, out.body), email.forwardsQuoted) };
    }
    this.searchForm = undefined;
    return 'CHANGED';
  }

  /**
   * ADR-0035 §5, decision D1: the body as a copy on another ticket says it, as plain text. The copy carries no file, and no expiry reaches it, so it says no
   * marker of a file: neither its own nor one reading as `labels`. Any other marker stays, because its text may say something (ADR-0073 §1). A MARKDOWN body
   * (an imported comment that shows its images, ADR-0105 §4) is copied as its plain text without its images and files. PERSONAL DATA, like the body.
   */
  bodyForCopy(labels: ReadonlySet<string>): string {
    const { body, bodyFormat, email } = this.state;
    const layout = bodyFormat === 'PLAIN' ? { body, markers: email?.inlineImages ?? [] } : { body: plainTextWithoutReferencesOf(body), markers: [] };
    return withoutImageMarkers({ ...layout, quoteStart: null, signatureStart: null }, () => true, labels).body;
  }

  /** ADR-0073 §1: the X of the markers registered to these files. It may be a file's name, or the alt its sender gave it. PERSONAL DATA, like the body. */
  fileMarkerLabels(attachmentIds: ReadonlySet<string>): string[] {
    const { body, email } = this.state;
    return (email?.inlineImages ?? []).flatMap((marker) => {
      const label = attachmentIds.has(marker.attachmentId) ? imageMarkerLabelOf(body, marker) : undefined;
      return label === undefined ? [] : [label];
    });
  }

  /** The delivery state of a reply; `undefined` for a message that is not one. */
  get deliveryStatus(): DeliveryStatus | undefined {
    return this.state.reply?.status;
  }

  /** Which send of a reply this is (ADR-0061 §3): 1 on the first, one more on every resend; `undefined` for a message that is not a reply. */
  get sendNumber(): number | undefined {
    return this.state.reply?.sendNumber;
  }

  /** The common reply that holds this reply (ADR-0076 §5); `undefined` for any other message. */
  get heldBy(): ReplyHold | undefined {
    const hold = this.state.reply?.heldBy;
    return hold === undefined ? undefined : { commonReplyId: hold.commonReplyId, until: new Date(hold.until) };
  }

  /** ADR-0141 §3: what this reply adds to and removes from its ticket's copy once delivered; nothing for any other reply and for one stored before. PERSONAL DATA. */
  get copyChange(): ReplyCopyChange {
    const change = this.state.reply?.copyChange;
    return { add: [...(change?.add ?? [])], remove: [...(change?.remove ?? [])] };
  }

  /**
   * ADR-0141 §3: the copy the e-mail of this reply left with (who got it besides the contact); `undefined` for a reply not delivered by e-mail and for one delivered
   * before it was recorded. PERSONAL DATA.
   */
  get deliveredCopy(): readonly string[] | undefined {
    const cc = this.state.reply?.deliveredCc;
    return cc === undefined ? undefined : [...cc];
  }

  /** ADR-0150 §2: whether this reply is the e-mail of an agent, stored as already delivered (Tasuke never sent it); `false` for any other message. */
  get fromAgentEmail(): boolean {
    return this.state.reply?.fromAgentEmail === true;
  }

  /**
   * ADR-0153 §2, ADR-0156 §11: the MCP client whose assistant wrote this message for the agent: the reply's mark for a reply, the note's for a note; `undefined` for any
   * other message. Not "is an assistant's reply": ask `reply` for that. For agents' views only.
   */
  get viaMcpClient(): McpOAuthClientId | undefined {
    return this.state.reply?.viaMcpClient ?? this.state.viaMcpClient;
  }

  /** ADR-0141 §5: whether this reply carries the ticket's public conversation under it; `false` for any other message. */
  get includesConversation(): boolean {
    return this.state.reply?.includeConversation === true;
  }

  /** ADR-0145 §8: the request for the missing fields that the e-mail of this reply makes, or made; `undefined` for a reply that does not ask and for any other message. */
  get fieldRequestId(): string | undefined {
    return this.state.reply?.fieldRequestId;
  }

  /** Whether this reply was marked «Esperar respuesta del cliente» (ADR-0058 §3); `false` for any other message. */
  get awaitsCustomerReply(): boolean {
    return this.state.reply?.awaitCustomerReply === true;
  }

  /**
   * The undo: only the author, only while `SCHEDULED` (ADR-0008). The text stays on the message, for the author to write again; its files do not: they go back to
   * the author (ADR-0087), who may send them with another message, so the caller reads `attachmentIds` before this. A reply a common reply holds is undone with
   * the others, never alone (ADR-0076 §5).
   */
  cancelDelivery(agentId: string, ctx: DomainContext): Result<void, ReplyCancelNotAllowedError | ReplyInCommonReplyError | ReplyDeliveryStateError> {
    const reply = this.replyIn(DeliveryStatus.SCHEDULED);
    if (reply.isErr()) return reply;
    if (this.state.author.id !== agentId) return Err(new ReplyCancelNotAllowedError());
    if (reply.unwrap().heldBy !== undefined) return Err(new ReplyInCommonReplyError());
    this.state.attachmentIds = [];
    this.moveTo({ ...reply.unwrap(), status: DeliveryStatus.CANCELLED });
    this.recordReply(REPLY_CANCELLED, undefined, {}, ctx);
    return Ok(undefined);
  }

  /**
   * "Enviar ahora" (ADR-0008): the author ends the undo window, so the reply is due now; never later than it already was. No event: the delivery that follows
   * is the fact (golden rule 4), and the scheduler's claim still races the undo on the same conditional update. A reply a common reply holds leaves with the
   * others (owner decision of 2026-10-21): it is taken and nothing moves, its time stays the joint send's.
   */
  sendNow(agentId: string, ctx: DomainContext): Result<void, ReplySendNowNotAllowedError | ReplyDeliveryStateError> {
    const reply = this.replyIn(DeliveryStatus.SCHEDULED);
    if (reply.isErr()) return reply;
    if (this.state.author.id !== agentId) return Err(new ReplySendNowNotAllowedError());
    const details = reply.unwrap();
    if (details.heldBy !== undefined) return Ok(undefined);
    if (details.sendAt.getTime() > ctx.now.getTime()) this.moveTo({ ...details, sendAt: new Date(ctx.now) });
    return Ok(undefined);
  }

  /**
   * ADR-0076 §5 (decision of 2026-10-21): a reply of a common reply is written held, and released with the others to leave at `at`, the end of the one undo
   * window; never later than it already was due. No event, as for "Enviar ahora": the delivery is the fact (golden rule 4), and the scheduler's claim still
   * races the undo on the same conditional update. Who may release it is the common reply's.
   */
  releaseAt(at: Date): Result<void, ReplyDeliveryStateError> {
    const reply = this.replyIn(DeliveryStatus.SCHEDULED);
    if (reply.isErr()) return reply;
    const details = reply.unwrap();
    if (details.sendAt.getTime() > at.getTime()) this.moveTo({ ...details, sendAt: new Date(at) });
    return Ok(undefined);
  }

  /**
   * ADR-0076 §5 (decision of 2026-10-21): the system withdraws a held reply of a common reply that was undone, or whose hold expired before its release, so
   * that no customer receives a reply outside the joint send. CANCELLED, with `ReplyCancelled`, as an undo; only a held reply, only while SCHEDULED.
   */
  withdrawHeld(ctx: DomainContext): Result<void, ReplyCancelNotAllowedError | ReplyDeliveryStateError> {
    const reply = this.replyIn(DeliveryStatus.SCHEDULED);
    if (reply.isErr()) return reply;
    if (reply.unwrap().heldBy === undefined) return Err(new ReplyCancelNotAllowedError());
    this.moveTo({ ...reply.unwrap(), status: DeliveryStatus.CANCELLED });
    this.recordReply(REPLY_CANCELLED, undefined, {}, ctx);
    return Ok(undefined);
  }

  /** The scheduler claims the reply (`SCHEDULED → SENDING`), before it hands it to the channel; no fact yet, so no event. */
  startSending(): Result<void, ReplyDeliveryStateError> {
    const reply = this.replyIn(DeliveryStatus.SCHEDULED);
    if (reply.isErr()) return reply;
    this.moveTo({ ...reply.unwrap(), status: DeliveryStatus.SENDING });
    return Ok(undefined);
  }

  /**
   * The channel took the reply: `SENT`, and `ReplyDelivered`, the one event every side effect of a reply follows (golden rule 4). An e-mail channel says the
   * `Message-ID` the reply left with (ADR-0048 §8: ours, or the one the provider put instead), which the customer's answer refers to. `withoutFieldRequest`: it asked for
   * the missing fields and its e-mail left without the link (ADR-0145 §8), so it stops saying that it has one.
   */
  markDelivered(ctx: DomainContext, delivered: { readonly emailMessageId?: string; readonly cc?: readonly string[]; readonly withoutFieldRequest?: boolean } = {}): Result<void, ReplyDeliveryStateError> {
    const reply = this.replyIn(DeliveryStatus.SENDING);
    if (reply.isErr()) return reply;
    const emailMessageId = delivered.emailMessageId;
    const sent = emailMessageId === undefined ? undefined : cleanEmailDetails({ messageId: emailMessageId, senderAuthenticated: true, quoteStart: null, truncated: false, rejectedAttachments: [] }, this.state.body, this.state.attachmentIds);
    if (sent !== undefined) this.state.email = sent;
    const details: ReplyDetails = { ...reply.unwrap() };
    delete details.deliveredCc; // the copy of an earlier delivery (one that bounced, then was resent) never stands for this one
    if (delivered.withoutFieldRequest === true) delete details.fieldRequestId;
    this.moveTo({ ...details, status: DeliveryStatus.SENT, sentAt: ctx.now, channelWaitSince: null, channelWarnedAt: null, ...(delivered.cc === undefined ? {} : { deliveredCc: [...delivered.cc] }) });
    this.recordReply(REPLY_DELIVERED, undefined, { authorId: this.replyAuthorId() }, ctx);
    return Ok(undefined);
  }

  /** The reply could not be delivered for good (ADR-0048 §9): `FAILED`, with no side effect (there was no `ReplyDelivered`). */
  markFailed(reason: ReplyFailureReason, ctx: DomainContext): Result<void, ReplyDeliveryStateError> {
    const reply = this.replyIn(DeliveryStatus.SENDING);
    if (reply.isErr()) return reply;
    this.moveTo({ ...reply.unwrap(), status: DeliveryStatus.FAILED, failureReason: reason, channelWaitSince: null, channelWarnedAt: null });
    this.recordReply(REPLY_FAILED, undefined, { reason }, ctx);
    return Ok(undefined);
  }

  /**
   * The channel cannot take the reply now (ADR-0048 §9): it keeps waiting, SENDING. Answers whether an operator should be warned now: the first time it waits,
   * then once every `warnEveryMs`; `undefined` when nothing changed (no save needed) or the message is not a reply being sent.
   */
  waitForChannel(ctx: DomainContext, warnEveryMs: number): { readonly warn: boolean; readonly since: Date } | undefined {
    const reply = this.state.reply;
    if (reply === null || reply.status !== DeliveryStatus.SENDING) return undefined;
    if (reply.channelWaitSince === null) {
      this.moveTo({ ...reply, channelWaitSince: ctx.now, channelWarnedAt: ctx.now });
      return { warn: true, since: ctx.now };
    }
    if (reply.channelWarnedAt !== null && ctx.now.getTime() - reply.channelWarnedAt.getTime() < warnEveryMs) return undefined;
    this.moveTo({ ...reply, channelWarnedAt: ctx.now });
    return { warn: true, since: reply.channelWaitSince };
  }

  /**
   * Marks the effects of the delivery as applied to the ticket, once: `true` the first time for a SENT reply, `false` when they were applied already or the
   * message is not a delivered reply. No event: it is bookkeeping of the consumer of `ReplyDelivered`, saved with the ticket it changed.
   */
  takeDeliveryEffects(ctx: DomainContext): boolean {
    const reply = this.state.reply;
    if (reply === null || reply.status !== DeliveryStatus.SENT || reply.effectsAppliedAt !== null) return false;
    this.moveTo({ ...reply, effectsAppliedAt: ctx.now });
    return true;
  }

  /**
   * ADR-0061 §4: the delivery report of the current send says the SENT reply bounced: `SENT → FAILED` with the reason `BOUNCED` and the code, and
   * `ReplyBounced` (with the ticket's contact, for its mark and the notices). `effectsAppliedAt` stays (§5: the effects of the delivery are never undone).
   * A report of an earlier send, the same report again or a reply that is not SENT change nothing: an idempotent no-op, never an error.
   */
  bounce(report: { readonly code: BounceCode; readonly sendNumber: number; readonly contactId: string }, ctx: DomainContext): DeliveryReportResult {
    const skipped = this.reportSkip(report.sendNumber);
    if (skipped !== undefined) return { applied: false, skipped };
    this.moveTo({ ...(this.state.reply as ReplyDetails), status: DeliveryStatus.FAILED, failureReason: ReplyFailureReason.BOUNCED, bounceCode: report.code });
    this.recordReply(REPLY_BOUNCED, undefined, { authorId: this.replyAuthorId(), contactId: report.contactId, reason: report.code }, ctx);
    return { applied: true };
  }

  /** ADR-0061 §4: a report says the current send of the SENT reply is delayed: it stays SENT and keeps when the last such report arrived. No event. */
  noteDeliveryDelayed(at: Date, sendNumber: number): DeliveryReportResult {
    const skipped = this.reportSkip(sendNumber);
    if (skipped !== undefined) return { applied: false, skipped };
    this.moveTo({ ...(this.state.reply as ReplyDetails), deliveryDelayedAt: new Date(at) });
    return { applied: true };
  }

  /** `FAILED → SCHEDULED` at once (ADR-0048 §9: no window, the text was already reviewed), as the next send (ADR-0061 §3). Who may resend is the use case's. */
  resend(ctx: DomainContext): Result<void, ReplyDeliveryStateError> {
    const reply = this.replyIn(DeliveryStatus.FAILED);
    if (reply.isErr()) return reply;
    const failed: ReplyDetails = { ...reply.unwrap() };
    delete failed.heldBy; // a resend is the agent's own send on the ticket: no common reply holds it any more
    // `effectsAppliedAt` stays (ADR-0061 §5): the ReplyDelivered of the next send never applies the effects again.
    this.moveTo({ ...failed, status: DeliveryStatus.SCHEDULED, sendAt: ctx.now, failureReason: null, bounceCode: null, deliveryDelayedAt: null, sendNumber: failed.sendNumber + 1, ...(failed.fieldRequestId === undefined ? {} : { fieldRequestId: ctx.nextId() }) });
    this.recordReply(REPLY_RESENT, undefined, {}, ctx);
    return Ok(undefined);
  }

  toSnapshot(): MessageSnapshot {
    return copy({ ...this.state, version: this.version });
  }

  /** Why a delivery report of the send `sendNumber` changes nothing (ADR-0061 §3), or `undefined` when it applies: a SENT reply on that very send. */
  private reportSkip(sendNumber: number): DeliveryReportSkip | undefined {
    const reply = this.state.reply;
    if (reply === null || reply.fromAgentEmail === true) return DeliveryReportSkip.NOT_A_REPLY; // ADR-0150 §2: the bounce of an agent's e-mail goes to the agent
    if (reply.sendNumber !== sendNumber) return DeliveryReportSkip.STALE_SEND;
    if (reply.status === DeliveryStatus.FAILED) return DeliveryReportSkip.ALREADY_FAILED;
    if (reply.status !== DeliveryStatus.SENT) return DeliveryReportSkip.NOT_SENT;
    return undefined;
  }

  private replyIn(expected: DeliveryStatus): Result<ReplyDetails, ReplyDeliveryStateError> {
    const reply = this.state.reply;
    if (reply === null || reply.status !== expected) return Err(new ReplyDeliveryStateError(reply?.status));
    return Ok(reply);
  }

  private moveTo(reply: ReplyDetails): void {
    this.state.reply = reply;
  }

  /** The agent who wrote a reply: only `scheduleReply` builds one, always with an agent, so any other author is a bug. */
  private replyAuthorId(): string {
    const { author } = this.state;
    if (author.type === 'IMPORTED') throw new Error(`The reply ${this.id} has no agent author`);
    return author.id;
  }

  /** Called on a reply only: its details name the product. */
  private recordReply(type: string, productId: string | undefined, extra: Record<string, string>, ctx: DomainContext): void {
    const product = productId ?? (this.state.reply as ReplyDetails).productId;
    this.record(eventOf(type, { type: 'Message', id: this.id, productId: product }, { ticketId: this.state.ticketId, productId: product, messageId: this.id, ...extra }, ctx));
  }

  private static create(
    visibility: MessageVisibility,
    input: { ticketId: string; body: string; author: MessageAuthor; productId?: string; attachmentIds?: readonly string[]; email?: EmailDetailsInput | undefined; createdAt?: Date; bodyFormat?: MessageBodyFormat; links?: readonly LinkMark[] | undefined },
    id: string,
    ctx: DomainContext,
  ): Result<Message, InvalidMessageDataError> {
    const attachmentIds = [...(input.attachmentIds ?? [])];
    if (!isCanonicalUuid(input.ticketId)) return invalid('ticketId');
    if (input.productId !== undefined && !isCanonicalUuid(input.productId)) return invalid('productId');
    if (input.author.type !== 'IMPORTED' && !isCanonicalUuid(input.author.id)) return invalid('authorId');
    if (attachmentIds.some((attachmentId) => !isCanonicalUuid(attachmentId)) || new Set(attachmentIds).size !== attachmentIds.length) return invalid('attachmentIds');
    const bodyFormat = input.bodyFormat ?? 'PLAIN';
    const limit = bodyFormat === 'MARKDOWN' ? MAX_MARKDOWN_BODY : MAX_MESSAGE_BODY;
    if (!(attachmentIds.length > 0 ? isAcceptableBodyWithFiles(input.body, limit) : isAcceptableMessageBody(input.body, limit))) return invalid('body');
    const email = input.email === undefined ? null : cleanEmailDetails(input.email, input.body, attachmentIds);
    if (email === undefined) return invalid('email');
    const tables = tablesOf(input.email?.tables, input.body, bodyFormat, [email?.quoteStart ?? null, email?.signatureStart ?? null]);
    const links = linksOf(input.links ?? input.email?.links, input.body, bodyFormat, email?.inlineImages ?? [], tables);
    return Ok(
      new Message({ id, version: 0, ticketId: input.ticketId, visibility, author: input.author, body: input.body, bodyFormat, createdAt: new Date(input.createdAt ?? ctx.now), reply: null, attachmentIds, ...(email === null ? {} : { email }), ...linksField(links), ...tablesField(tables) }),
    );
  }
}

/** ADR-0087 §2: a MARKDOWN body is of the subset and references only files of the message; a PLAIN body is not read. */
function markdownCheckOf(body: string, format: MessageBodyFormat, attachmentIds: readonly string[]): Result<void, InvalidMessageMarkdownError> {
  if (format === 'PLAIN') return Ok(undefined);
  const checked = checkMarkdownBody(body, attachmentIds);
  return checked.isErr() ? Err(new InvalidMessageMarkdownError(checked.unwrapErr())) : Ok(undefined);
}

function copy(snapshot: StoredMessageSnapshot): MessageSnapshot {
  const reply = snapshot.reply ?? null;
  return {
    ...snapshot,
    attachmentIds: [...(snapshot.attachmentIds ?? [])], // a message stored before ADR-0049 has none
    bodyFormat: snapshot.bodyFormat ?? 'PLAIN', // ADR-0087 §1: a message stored before the format is plain text, never migrated
    ...(snapshot.email === undefined || snapshot.email === null
      ? {} // none before ADR-0048
      : {
          email: {
            ...snapshot.email,
            rejectedAttachments: snapshot.email.rejectedAttachments.map((file) => ({ ...file })),
            signatureStart: snapshot.email.signatureStart ?? null, // none before ADR-0073
            inlineImages: (snapshot.email.inlineImages ?? []).map((marker) => ({ ...marker })),
            ...(snapshot.email.quotedMessages === undefined ? {} : { quotedMessages: copyQuotedMessages(snapshot.email.quotedMessages) }), // none before ADR-0167
          },
        }),
    author: { ...snapshot.author },
    ...(snapshot.knownMessageIds === undefined ? {} : { knownMessageIds: [...snapshot.knownMessageIds] }),
    ...(snapshot.copiedFrom === undefined ? {} : { copiedFrom: { ...snapshot.copiedFrom } }),
    ...(snapshot.links === undefined || snapshot.links.length === 0 ? {} : { links: snapshot.links.map((link) => ({ ...link })) }), // none before ADR-0108
    ...(snapshot.tables === undefined || snapshot.tables.length === 0 ? {} : { tables: snapshot.tables.map((table) => ({ ...table })) }), // none before ADR-0137
    createdAt: new Date(snapshot.createdAt),
    reply:
      reply === null
        ? null
        : {
            ...reply,
            sendAt: new Date(reply.sendAt),
            sentAt: reply.sentAt === null ? null : new Date(reply.sentAt),
            effectsAppliedAt: reply.effectsAppliedAt === null || reply.effectsAppliedAt === undefined ? null : new Date(reply.effectsAppliedAt),
            channelWaitSince: reply.channelWaitSince === null || reply.channelWaitSince === undefined ? null : new Date(reply.channelWaitSince),
            channelWarnedAt: reply.channelWarnedAt === null || reply.channelWarnedAt === undefined ? null : new Date(reply.channelWarnedAt),
            awaitCustomerReply: reply.awaitCustomerReply === true, // a reply stored before ADR-0058 has none
            sendNumber: reply.sendNumber ?? 1, // a reply stored before ADR-0061 is on its first send
            deliveryDelayedAt: reply.deliveryDelayedAt === null || reply.deliveryDelayedAt === undefined ? null : new Date(reply.deliveryDelayedAt),
            bounceCode: reply.bounceCode ?? null, // neither before ADR-0061
            ...holdOf(reply.heldBy),
            ...copyOf(reply.copyChange, reply.includeConversation), // none before ADR-0141
            ...(reply.deliveredCc === undefined ? {} : { deliveredCc: [...reply.deliveredCc] }), // none before it was recorded
            ...(reply.fromAgentEmail === true ? { fromAgentEmail: true as const } : {}), // none before ADR-0150
            ...(reply.viaMcpClient === undefined ? {} : { viaMcpClient: reply.viaMcpClient }), // none before ADR-0153
          },
  };
}

/** The copy changes and the conversation mark of a reply, copied, as fields to spread: none for a reply that asks for neither. */
function copyOf(change: ReplyCopyChange | undefined, includeConversation: boolean | undefined): { copyChange?: ReplyCopyChange; includeConversation?: boolean } {
  const hasChange = change !== undefined && (change.add.length > 0 || change.remove.length > 0);
  return { ...(hasChange ? { copyChange: { add: [...change.add], remove: [...change.remove] } } : {}), ...(includeConversation === true ? { includeConversation: true } : {}) };
}

/** The hold of a reply, copied, as a field to spread: none for a reply no common reply holds. */
function holdOf(hold: ReplyHold | undefined): { heldBy?: ReplyHold } {
  return hold === undefined ? {} : { heldBy: { commonReplyId: hold.commonReplyId, until: new Date(hold.until) } };
}
