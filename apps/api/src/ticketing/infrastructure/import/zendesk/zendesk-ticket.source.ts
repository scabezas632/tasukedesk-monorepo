import { Err, Ok } from '../../../../shared/kernel/result.js';
import type { Result } from '../../../../shared/kernel/result.js';
import { StatusCategory } from '../../../../shared/kernel/status-category.js';
import type { ImportedBodyPart, ImportedCommentAuthor, ImportedCommentRecord, ImportedTicketRecord } from '../../../application/ports/ticket-import.source.js';
import type { CollectedZendeskTicket } from '../../../application/ports/zendesk-import-item.repository.js';
import { DEFAULT_PRIORITY, ImportSystem } from '../../../domain/ticket-vocabulary.js';
import type { ZendeskAttachmentSource } from './zendesk-attachment.source.js';
import type { ZendeskMapping, ZendeskPriority } from './zendesk-mapping.js';
import type { ExportPosition, ZendeskClient, ZendeskFailure } from './zendesk.client.js';
import { htmlAnchorsOf, htmlToText, htmlToTextWithImages, IMAGE_PLACEHOLDER, linkMarksOf } from '../../../../shared/infrastructure/text/html-to-text.js';
import type { HtmlAnchor } from '../../../../shared/infrastructure/text/html-to-text.js';
import type { ZendeskComment, ZendeskTicket, ZendeskUser } from './zendesk.schemas.js';

/** Zendesk's status → Tasuke's category (ADR-0078 §3, golden rule 5). `deleted` and anything unknown are not here: they are never imported. */
const CATEGORY_OF: Readonly<Record<string, StatusCategory>> = Object.freeze({
  new: StatusCategory.NEW,
  open: StatusCategory.OPEN,
  pending: StatusCategory.WAITING_CUSTOMER,
  hold: StatusCategory.ON_HOLD,
  solved: StatusCategory.SOLVED,
  closed: StatusCategory.CLOSED,
});
const OPEN_CATEGORIES: ReadonlySet<StatusCategory> = new Set([StatusCategory.NEW, StatusCategory.OPEN, StatusCategory.WAITING_CUSTOMER, StatusCategory.ON_HOLD]);
const DEFAULT_PAGE_SIZE = 100;

export interface ZendeskReadOptions {
  /** Solved and closed tickets too (§1: off by default). */
  readonly includeClosed: boolean;
  /**
   * Without `includeClosed`, whether an earlier pass imported a solved or closed ticket (by the product its brand maps to): only those are read, and handed
   * over `onlyIfImported` so their new status and comments reach Tasuke (§10). Absent: every solved or closed ticket is left out.
   */
  readonly wasImported?: (ticket: { readonly productId: string; readonly sourceId: string }) => Promise<boolean>;
  /** The run's created-since cutoff: a ticket created before it is left out (`created_before_start`), never imported nor refreshed. Absent: none. */
  readonly createdSince?: Date;
}

/** Why a ticket of the export was left out; the report counts these by Zendesk id, never by content. */
export type ZendeskSkipReason = 'deleted' | 'not_open' | 'unknown_status' | 'unmapped_brand' | 'created_before_start' | 'gone';

/**
 * The reasons the collection counts with no item (ADR-0079 «Actualización (2026-10-25)»): in an account of many brands, or a cutoff on years of history,
 * they are most of the export, and no later step needs them one by one. They count in the run's `leftOut` only: the items list and the report have no row.
 */
export const COUNT_ONLY_SKIP_REASONS: ReadonlySet<ZendeskSkipReason> = new Set<ZendeskSkipReason>(['unmapped_brand', 'created_before_start']);

/** What the source makes of one Zendesk ticket: a ticket ready for `ImportHistoricalTicket`, or one it left out. */
export type ZendeskTicketItem =
  | { readonly kind: 'TICKET'; readonly record: ImportedTicketRecord }
  | { readonly kind: 'SKIPPED'; readonly sourceId: string; readonly reason: ZendeskSkipReason };

/** One page of the export as light heads (ADR-0079 §4): what the collection phase stores, and the cursor after it (null when the last page has none). */
export interface ZendeskHeadPage {
  readonly tickets: readonly (CollectedZendeskTicket & { readonly leftOut?: ZendeskSkipReason })[];
  readonly afterCursor: string | null;
  readonly endOfStream: boolean;
}

/** What `classify` decided for a ticket: left out with a reason, or kept with what building its record needs. */
type Classified =
  | { readonly kind: 'SKIPPED'; readonly reason: ZendeskSkipReason }
  | { readonly kind: 'KEPT'; readonly category: StatusCategory; readonly brand: { readonly productId: string; readonly mailboxAddress: string }; readonly onlyIfImported: boolean };

export interface ZendeskTicketSourceDeps {
  readonly client: ZendeskClient;
  readonly mapping: ZendeskMapping;
  readonly attachments: ZendeskAttachmentSource;
  /** Tickets per export page (Zendesk allows up to 1000); smaller pages mean finer resume points. */
  readonly pageSize?: number;
}

const stripAngles = (messageId: string): string => messageId.trim().replace(/^<+/, '').replace(/>+$/, '').trim();

/** The named escapes Zendesk leaves in `plain_body`; any other name stays as written. */
const NAMED_ENTITIES: Readonly<Record<string, string>> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0' };

/** Turns `&amp;`, `&#169;` or `&#x263A;` into its character and nothing else: no tag is read, no whitespace moves. A malformed escape stays as written. */
function decodeEntities(text: string): string {
  return text.replace(/&(?:#(\d{1,7})|#x([\da-f]{1,6})|([a-z]+));/gi, (escape, decimal?: string, hex?: string, name?: string) => {
    if (name !== undefined) return NAMED_ENTITIES[name.toLowerCase()] ?? escape;
    const code = decimal !== undefined ? Number.parseInt(decimal, 10) : Number.parseInt(hex ?? '', 16);
    return code > 0 && code <= 0x10ffff && (code < 0xd800 || code > 0xdfff) ? String.fromCodePoint(code) : escape;
  });
}

/**
 * ADR-0105 §1: CRLF and CR become LF, every line loses its trailing whitespace (non-breaking and other Unicode spaces included, so a line of spaces is
 * empty), a run of empty lines becomes one and the empty lines at either end go. Indentation and the spaces between words stay.
 */
function normalizeWhitespace(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .replace(/[^\S\n]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/^\n+|\n+$/g, '');
}

/**
 * Tasuke stores message bodies as plain text (ADR-0048). The text comes from the first of these that has any (ADR-0105 §2): `plain_body`, text the
 * customer wrote whose tag-like words (a `<script>` or `Array<string>` they typed) are content, with only the entity escapes Zendesk leaves in it decoded;
 * `html_body`, the only one turned from HTML into text; and `body`, Zendesk's markdown-like text, entity-decoded like `plain_body` and never read as HTML.
 * Its whitespace is then normalized (ADR-0105 §1): a `plain_body` of whitespace alone counts as empty.
 */
export function zendeskCommentBody(comment: Pick<ZendeskComment, 'plain_body' | 'html_body' | 'body'>): string {
  const plain = normalizeWhitespace(decodeEntities(comment.plain_body ?? ''));
  if (plain !== '') return plain;
  const html = comment.html_body ?? '';
  if (html !== '') return normalizeWhitespace(htmlToText(html));
  return normalizeWhitespace(decodeEntities(comment.body ?? ''));
}

type ZendeskAttachment = NonNullable<ZendeskComment['attachments']>[number];

/** The `{token}` of a Zendesk attachment address (`/attachments/token/{token}/`); none for any other address. */
function attachmentTokenOf(url: string | null | undefined): string | undefined {
  return url === null || url === undefined ? undefined : /\/attachments\/token\/([^/?#]+)/.exec(url)?.[1];
}

/** The `name` query parameter of an address, relative or absolute; none when it has none or does not parse. */
function nameParameterOf(url: string): string | undefined {
  try {
    return new URL(url, 'https://zendesk.invalid/').searchParams.get('name') ?? undefined;
  } catch {
    return undefined;
  }
}

/**
 * ADR-0105 §4: the inline image of the comment an `<img>` shows, by the first rule that finds one: its `src` is the file's `content_url` or
 * `mapped_content_url`; both carry the same attachment token; or the `name` of its `src` is the file's name and no other inline image of the comment has it.
 */
function inlineImageOf(src: string, inline: readonly ZendeskAttachment[]): ZendeskAttachment | undefined {
  if (src === '') return undefined;
  const sameAddress = inline.find((file) => file.content_url === src || file.mapped_content_url === src);
  if (sameAddress !== undefined) return sameAddress;
  const token = attachmentTokenOf(src);
  const sameToken = token === undefined ? undefined : inline.find((file) => attachmentTokenOf(file.content_url) === token || attachmentTokenOf(file.mapped_content_url) === token);
  if (sameToken !== undefined) return sameToken;
  const name = nameParameterOf(src);
  const named = name === undefined || name === '' ? [] : inline.filter((file) => file.file_name === name);
  return named.length === 1 ? named[0] : undefined;
}

/** The text without the image placeholders `keep` does not keep: a gap closes to one space, and to none at the start of a line, as a removed image's does. */
function withoutPlaceholders(text: string, keep: (index: number) => boolean): string {
  const [first = '', ...rest] = text.split(IMAGE_PLACEHOLDER);
  return rest.reduce((joined, piece, index) => {
    if (keep(index)) return `${joined}${IMAGE_PLACEHOLDER}${piece}`;
    const line = joined.slice(joined.lastIndexOf('\n') + 1);
    return joined + (line.trim() === '' || /[^\S\n]$/.test(line) ? piece.replace(/^[^\S\n]+/, '') : piece);
  }, first);
}

const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim();

/**
 * ADR-0105 §4: the text of a comment from its `html_body` with each `<img>` that shows one of its inline images where it stood, as the layout of its body;
 * `undefined` when none does (no HTML, no inline image, no `<img>` that matches one), and its text then follows §1 and §2. An `<img>` that matches nothing
 * leaves nothing. The alt of an image is the `<img>`'s, else the file's name. Whitespace is normalized with the images in place (§1), so an image alone on a
 * line keeps it; `body` is the same text without the images, what the message says when it cannot show them.
 */
export function zendeskCommentLayout(comment: Pick<ZendeskComment, 'html_body' | 'attachments'>): { readonly body: string; readonly layout: readonly ImportedBodyPart[] } | undefined {
  const inline = (comment.attachments ?? []).filter((file) => file.inline === true);
  const html = comment.html_body ?? '';
  if (html === '' || inline.length === 0) return undefined;
  const { text, images } = htmlToTextWithImages(html);
  const located = images.map(({ src, alt }) => {
    const file = inlineImageOf(src, inline);
    return file === undefined ? undefined : { kind: 'IMAGE' as const, sourceId: String(file.id), alt: oneLine(alt) === '' ? oneLine(file.file_name) : oneLine(alt) };
  });
  const placed = located.flatMap((image) => (image === undefined ? [] : [image]));
  if (placed.length === 0) return undefined;
  const withImages = normalizeWhitespace(withoutPlaceholders(text, (index) => located[index] !== undefined));
  const anchors = htmlAnchorsOf(html);
  const layout = withImages.split(IMAGE_PLACEHOLDER).flatMap((piece, index): ImportedBodyPart[] => {
    const image = placed[index];
    return [...partsOf(piece, anchors), ...(image === undefined ? [] : [image])];
  });
  return { body: normalizeWhitespace(withoutPlaceholders(withImages, () => false)), layout };
}

/** ADR-0108 §5: a piece of text between images as its parts, each link the HTML confirms (`linkMarksOf`) a part of its own without its address. */
function partsOf(piece: string, anchors: readonly HtmlAnchor[]): ImportedBodyPart[] {
  const parts: ImportedBodyPart[] = [];
  let at = 0;
  for (const mark of linkMarksOf(piece, anchors)) {
    if (mark.start > at) parts.push({ kind: 'TEXT', text: piece.slice(at, mark.start) });
    parts.push({ kind: 'LINK', text: piece.slice(mark.start, mark.hiddenStart), href: mark.href });
    at = mark.hiddenStart + mark.hiddenLength;
  }
  if (at < piece.length) parts.push({ kind: 'TEXT', text: piece.slice(at) });
  return parts;
}

/**
 * ADR-0108 §5, §6: the link marks of the stored text of a comment, its `html_body`'s links where the text has each one's address right after its text: the
 * text `html_body` gives (` [url]`) and a `plain_body` that writes the address; a `plain_body` without it has nothing to hide, and no mark.
 */
function commentLinksOf(body: string, html: string | null | undefined): ImportedCommentRecord['links'] {
  const links = html === null || html === undefined || html === '' ? [] : linkMarksOf(body, htmlAnchorsOf(html));
  return links.length === 0 ? undefined : links;
}

/**
 * Reads the tickets of a Zendesk account for the import engine (ADR-0078, ADR-0079 §4): one page of the incremental cursor export at a time as light heads
 * (`page`), and one ticket by its id (`ticketById`). It keeps the open ones (or every one with `includeClosed`; without it, the solved or closed ones an
 * earlier pass imported, to refresh them) whose brand the mapping knows, and normalizes each into an `ImportedTicketRecord` with its comments, their
 * authors, the Message-IDs of the e-mails Zendesk sent with them (§7), their files (§8) and the count of side conversations. Users are asked in batches and
 * kept for the life of the source. A failure the client's retries could not overcome is handed back as it is.
 */
export class ZendeskTicketSource {
  private readonly users = new Map<number, ZendeskUser | null>();
  private sideConversationsUnavailable = false;

  constructor(private readonly deps: ZendeskTicketSourceDeps) {}

  /**
   * ADR-0079 §4: one page of the export from `position`, as the heads the collection phase stores (id, creation time, status, and why a ticket is left out),
   * asking Zendesk for nothing else. A page that says more follows but names no cursor is MALFORMED: stopping there would look like a finished export.
   */
  async page(position: ExportPosition, options: ZendeskReadOptions): Promise<Result<ZendeskHeadPage, ZendeskFailure>> {
    const page = await this.deps.client.incrementalTickets(position, this.deps.pageSize ?? DEFAULT_PAGE_SIZE);
    if (page.isErr()) return page;
    const { tickets, afterCursor, endOfStream } = page.unwrap();
    if (afterCursor === null && !endOfStream) return Err({ kind: 'MALFORMED', endpoint: 'incremental_tickets', issues: ['after_cursor: missing'] });
    const heads: Array<ZendeskHeadPage['tickets'][number]> = [];
    for (const ticket of tickets) {
      const classified = await this.classify(ticket, options);
      const category = CATEGORY_OF[ticket.status];
      const head = { zendeskId: String(ticket.id), createdAt: new Date(ticket.created_at), zendeskStatus: ticket.status, onlyIfImported: category !== undefined && !options.includeClosed && !OPEN_CATEGORIES.has(category) };
      heads.push(classified.kind === 'SKIPPED' ? { ...head, leftOut: classified.reason } : head);
    }
    return Ok({ tickets: heads, afterCursor, endOfStream });
  }

  /**
   * ADR-0079 §4: one ticket asked again by its Zendesk id, classified and normalized: a record ready for the use case, or why it is left
   * out now (`gone` when Zendesk no longer has it; its status may also have changed since it was collected).
   */
  async ticketById(zendeskId: string, options: ZendeskReadOptions): Promise<Result<ZendeskTicketItem, ZendeskFailure>> {
    const ticket = await this.deps.client.ticket(Number(zendeskId));
    if (ticket.isErr()) return ticket.unwrapErr().kind === 'NOT_FOUND' ? Ok({ kind: 'SKIPPED', sourceId: zendeskId, reason: 'gone' }) : ticket;
    return this.itemOf(ticket.unwrap(), options);
  }

  /**
   * Whether a ticket is left out (deleted, unknown status, created before the cutoff, not open, unmapped brand) or kept, by its status, creation and brand
   * alone: no other call to Zendesk. The cutoff comes before the open/imported check, so a ticket created before it is never refreshed either (and nobody
   * asks whether an earlier pass imported it).
   */
  private async classify(ticket: ZendeskTicket, options: ZendeskReadOptions): Promise<Classified> {
    const sourceId = String(ticket.id);
    const skip = (reason: ZendeskSkipReason): Classified => ({ kind: 'SKIPPED', reason });
    if (ticket.status === 'deleted') return skip('deleted');
    const category = CATEGORY_OF[ticket.status];
    if (category === undefined) return skip('unknown_status');
    if (options.createdSince !== undefined && new Date(ticket.created_at).getTime() < options.createdSince.getTime()) return skip('created_before_start');
    const brand = ticket.brand_id === null || ticket.brand_id === undefined ? undefined : this.deps.mapping.brands.get(ticket.brand_id);
    // Solved or closed without `includeClosed`: read (comments and all) only when an earlier pass imported it, to refresh it; otherwise left out as before.
    const onlyIfImported = !options.includeClosed && !OPEN_CATEGORIES.has(category);
    if (onlyIfImported && (brand === undefined || options.wasImported === undefined || !(await options.wasImported({ productId: brand.productId, sourceId })))) return skip('not_open');
    if (brand === undefined) return skip('unmapped_brand');
    return { kind: 'KEPT', category, brand, onlyIfImported };
  }

  private async itemOf(ticket: ZendeskTicket, options: ZendeskReadOptions): Promise<Result<ZendeskTicketItem, ZendeskFailure>> {
    const sourceId = String(ticket.id);
    const skip = (reason: ZendeskSkipReason) => Ok<ZendeskTicketItem>({ kind: 'SKIPPED', sourceId, reason });
    const classified = await this.classify(ticket, options);
    if (classified.kind === 'SKIPPED') return skip(classified.reason);
    const { category, brand, onlyIfImported } = classified;
    // No group, or one the mapping does not name: no team, so the import gives the ticket to the product's help desk (ADR-0025).
    const ownerTeamId = ticket.group_id === null || ticket.group_id === undefined ? undefined : this.deps.mapping.groups.get(ticket.group_id);

    const comments = await this.deps.client.comments(ticket.id);
    if (comments.isErr()) return comments.unwrapErr().kind === 'NOT_FOUND' ? skip('gone') : (comments);
    const notifications = await this.deps.client.emailNotifications(ticket.id);
    if (notifications.isErr()) return notifications;
    const sideConversationCount = await this.sideConversationCount(ticket.id);
    if (sideConversationCount.isErr()) return sideConversationCount;
    const known = await this.knowUsers([ticket.requester_id, ticket.assignee_id, ...comments.unwrap().map((comment) => comment.author_id)]);
    if (known.isErr()) return known;

    const messageIds = new Map<number, string[]>();
    for (const { commentId, messageId } of notifications.unwrap()) {
      const bare = stripAngles(messageId);
      const ids = messageIds.get(commentId) ?? [];
      if (bare !== '' && !ids.includes(bare)) ids.push(bare);
      messageIds.set(commentId, ids);
    }

    const requester = this.user(ticket.requester_id);
    const assignee = this.user(ticket.assignee_id);
    const statusId = ticket.custom_status_id === null || ticket.custom_status_id === undefined ? undefined : this.deps.mapping.customStatuses.get(ticket.custom_status_id);
    const record: ImportedTicketRecord = {
      system: ImportSystem.ZENDESK,
      sourceId,
      productId: brand.productId,
      ...(ownerTeamId === undefined ? {} : { ownerTeamId }),
      statusCategory: category,
      ...(statusId === undefined ? {} : { statusId }),
      subject: ticket.subject ?? null,
      priority: ticket.priority ? (this.deps.mapping.priorities[ticket.priority as ZendeskPriority] ?? DEFAULT_PRIORITY) : DEFAULT_PRIORITY,
      mailboxAddress: brand.mailboxAddress,
      requester: { ...(requester?.email ? { email: requester.email } : {}), name: requester?.name ?? '' },
      ...(assignee?.email ? { assigneeEmail: assignee.email } : {}),
      createdAt: new Date(ticket.created_at),
      // The export has no documented time of the last status change: the last update stands in for it (ADR-0078 «Verificación pendiente»).
      statusChangedAt: new Date(ticket.updated_at),
      comments: comments
        .unwrap()
        .map((comment) => this.commentOf(comment, comment.public ? (messageIds.get(comment.id) ?? []) : []))
        .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime()),
      sideConversationCount: sideConversationCount.unwrap(),
      ...(onlyIfImported ? { onlyIfImported: true } : {}),
    };
    return Ok({ kind: 'TICKET', record });
  }

  /**
   * Message-IDs only for public comments: they are the e-mails the customer may answer (§7). Body: the text of `html_body` with the place of its images when
   * an `<img>` shows one of the comment's inline images (ADR-0105 §4), else the plain text when Zendesk has it; its links marked where `html_body` confirms
   * them (ADR-0108 §5). Files: the ones the customer attached first and
   * the inline images after them (ADR-0105 §3), each group in Zendesk's order, so the limits of a message drop an inline image (often a signature logo) before
   * an attached file.
   */
  private commentOf(comment: ZendeskComment, notificationMessageIds: readonly string[]): ImportedCommentRecord {
    const files = comment.attachments ?? [];
    const attachments = [...files.filter((file) => file.inline !== true), ...files.filter((file) => file.inline === true)].map((attachment) => {
      const sourceId = String(attachment.id);
      this.deps.attachments.remember(sourceId, attachment.content_url);
      return { sourceId, fileName: attachment.file_name, contentType: attachment.content_type ?? 'application/octet-stream', size: attachment.size, ...(attachment.inline === true ? { inline: true } : {}) };
    });
    const placed = zendeskCommentLayout(comment);
    const body = placed?.body ?? zendeskCommentBody(comment);
    const links = commentLinksOf(body, comment.html_body);
    return {
      sourceId: String(comment.id),
      public: comment.public,
      author: this.authorOf(comment.author_id),
      body,
      ...(placed === undefined ? {} : { layout: placed.layout }),
      ...(links === undefined ? {} : { links }),
      createdAt: new Date(comment.created_at),
      notificationMessageIds,
      attachments,
    };
  }

  /** An end user or an agent (admins are agents). One Zendesk no longer has is an agent known by its id only: never mistaken for the customer. */
  private authorOf(userId: number): ImportedCommentAuthor {
    const user = this.user(userId);
    if (user === undefined) return { kind: 'AGENT', name: `Zendesk user ${userId}` };
    return { kind: user.role === 'end-user' ? 'END_USER' : 'AGENT', ...(user.email ? { email: user.email } : {}), name: user.name ?? '' };
  }

  private user(userId: number | null | undefined): ZendeskUser | undefined {
    return userId === null || userId === undefined ? undefined : (this.users.get(userId) ?? undefined);
  }

  private async knowUsers(ids: readonly (number | null | undefined)[]): Promise<Result<void, ZendeskFailure>> {
    const missing = [...new Set(ids.filter((id): id is number => typeof id === 'number' && id > 0 && !this.users.has(id)))].sort((a, b) => a - b);
    if (missing.length === 0) return Ok(undefined);
    const found = await this.deps.client.users(missing);
    if (found.isErr()) return found;
    for (const id of missing) this.users.set(id, null);
    for (const user of found.unwrap()) this.users.set(user.id, user);
    return Ok(undefined);
  }

  /** Without the Collaboration add-on Zendesk answers 403 (then it is not asked again this run) or 404: no side conversations. */
  private async sideConversationCount(ticketId: number): Promise<Result<number, ZendeskFailure>> {
    if (this.sideConversationsUnavailable) return Ok(0);
    const count = await this.deps.client.sideConversationCount(ticketId);
    if (count.isOk()) return count;
    const failure = count.unwrapErr();
    if (failure.kind === 'FORBIDDEN') this.sideConversationsUnavailable = true;
    return failure.kind === 'FORBIDDEN' || failure.kind === 'NOT_FOUND' ? Ok(0) : Err(failure);
  }
}
