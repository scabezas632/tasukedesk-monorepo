import { AggregateRoot } from '../../shared/kernel/aggregate-root.js';
import { AttachmentNotFoundError, AttachmentTooLargeError, TooManyAttachmentsError } from '../../shared/kernel/attachment-file.js';
import { checkCannedResponseMarkdown, parseCannedResponseTemplate } from '../../shared/kernel/canned-response-template.js';
import { inlineReferencesOf } from '../../shared/kernel/message-body.js';
import type { InlineReferences } from '../../shared/kernel/message-body.js';
import type { DomainContext } from '../../shared/kernel/domain-context.js';
import { eventOf } from '../../shared/kernel/event-factory.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { characterCount } from '../../shared/kernel/text.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { CannedResponseArchivedError, CannedResponseNotArchivedError, InvalidCannedResponseError } from './canned-response.errors.js';

/** ADR-0080 §2: who a quick reply belongs to inside its product. */
export const CannedResponseScope = {
  PRODUCT: 'PRODUCT',
  TEAM: 'TEAM',
  PERSONAL: 'PERSONAL',
} as const;
export type CannedResponseScope = (typeof CannedResponseScope)[keyof typeof CannedResponseScope];

/** ADR-0080 §3: the composers a quick reply is offered in. `INTERNAL_ONLY` never reaches a reply to the customer (golden rule 2). */
export const CannedResponseUsage = {
  ANY: 'ANY',
  INTERNAL_ONLY: 'INTERNAL_ONLY',
} as const;
export type CannedResponseUsage = (typeof CannedResponseUsage)[keyof typeof CannedResponseUsage];

/** ADR-0080 §3, §9: the composers of the panel a quick reply is inserted in: the reply to the customer, the ticket's internal notes and the escalation's notes. */
export const CannedResponseComposer = {
  CUSTOMER_REPLY: 'CUSTOMER_REPLY',
  INTERNAL_NOTE: 'INTERNAL_NOTE',
  ESCALATION_NOTE: 'ESCALATION_NOTE',
} as const;
export type CannedResponseComposer = (typeof CannedResponseComposer)[keyof typeof CannedResponseComposer];

/** ADR-0080 §3: an `INTERNAL_ONLY` reply goes to the note composers only, never to a reply to the customer (golden rule 2). */
export const isOfferedIn = (usage: CannedResponseUsage, composer: CannedResponseComposer): boolean => usage === CannedResponseUsage.ANY || composer !== CannedResponseComposer.CUSTOMER_REPLY;

export const CannedResponseStatus = {
  ACTIVE: 'ACTIVE',
  ARCHIVED: 'ARCHIVED',
} as const;
export type CannedResponseStatus = (typeof CannedResponseStatus)[keyof typeof CannedResponseStatus];

/** ADR-0080 §2: the owner of the scope. A product reply is owned by its product; a team reply by its team; a personal reply by its agent. */
export type CannedResponseOwner =
  | { readonly scope: 'PRODUCT' }
  | { readonly scope: 'TEAM'; readonly teamId: string }
  | { readonly scope: 'PERSONAL'; readonly agentId: string };

/** ADR-0080 §6: a title of 1 to 80 characters. */
export const MAX_CANNED_RESPONSE_TITLE = 80;
/** ADR-0080 §6: a shortcut of lowercase letters, digits and hyphens, up to 30. */
export const MAX_CANNED_RESPONSE_SHORTCUT = 30;
/** Not fixed by ADR-0080: a bound so that a request cannot grow a document without limit. A topic tree has few nodes (ADR-0042). */
export const MAX_CANNED_RESPONSE_TOPICS = 20;
/** ADR-0080 §6: how many quick replies each owner keeps (archived ones count: they still hold their files). */
export const MAX_CANNED_RESPONSES = { PRODUCT: 500, TEAM: 200, PERSONAL: 100 } as const satisfies Record<CannedResponseScope, number>;

export const CANNED_RESPONSE_CREATED = 'canned-responses.canned-response-created';
export const CANNED_RESPONSE_UPDATED = 'canned-responses.canned-response-updated';
export const CANNED_RESPONSE_ARCHIVED = 'canned-responses.canned-response-archived';
export const CANNED_RESPONSE_RESTORED = 'canned-responses.canned-response-restored';
export const CANNED_RESPONSE_DELETED = 'canned-responses.canned-response-deleted';

/** One of a quick reply's own files as the reply keeps it (ADR-0080 §7): its id and its size; its name, type and scan result are its row's. */
export interface CannedResponseFileRef {
  readonly id: string;
  readonly size: number;
}

/** ADR-0080 §7: a quick reply carries at most what one reply that goes out may carry (ADR-0049 §2), so that it fits in one whole. The installation's limits. */
export interface CannedResponseFileLimits {
  readonly maxFiles: number;
  readonly maxTotalBytes: number;
}

/** What an author writes: the same shape to create and to edit. */
export interface CannedResponseContent {
  readonly usage: CannedResponseUsage;
  readonly title: string;
  /** `null`, empty or blank: none. */
  readonly shortcut: string | null;
  readonly topicIds: readonly string[];
  readonly text: string;
}

export interface CreateCannedResponseInput extends CannedResponseContent {
  readonly productId: string;
  readonly owner: CannedResponseOwner;
}

export interface CannedResponseSnapshot {
  id: string;
  version: number;
  productId: string;
  owner: CannedResponseOwner;
  usage: CannedResponseUsage;
  /** Configuration chosen by its author: never in an event, a log or the audit trail. */
  title: string;
  shortcut: string | null;
  topicIds: string[];
  /**
   * Markdown of the closed subset (ADR-0087 §6) and a template of `CANNED_RESPONSE_FIELDS` (ADR-0080 §4); empty only when the reply carries files. Its
   * `attachment:` references are its own files. Never in an event, a log or the audit trail.
   */
  text: string;
  /** Its own files (ADR-0080 §7), in the order they were added: their ids and sizes, what its limits need. Their names and bytes are elsewhere. */
  attachments: CannedResponseFileRef[];
  status: CannedResponseStatus;
  createdAt: Date;
  updatedAt: Date;
}

/** Trimmed and in one Unicode form (NFC), as it is stored. */
const cleanTitle = (title: string): string => title.trim().normalize('NFC');

/** ADR-0080 §6: what makes two titles "the same title" for one owner: letter case, surrounding blanks and the Unicode form do not count. */
export const cannedResponseTitleKey = (title: string): string => cleanTitle(title).toLowerCase();

const SHORTCUT = /^[a-z0-9-]+$/;

const invalid = (field: ConstructorParameters<typeof InvalidCannedResponseError>[0], reason: ConstructorParameters<typeof InvalidCannedResponseError>[1]): Result<never, InvalidCannedResponseError> =>
  Err(new InvalidCannedResponseError(field, reason));

function parseOwner(owner: CannedResponseOwner): Result<CannedResponseOwner, InvalidCannedResponseError> {
  switch (owner.scope) {
    case 'PRODUCT':
      return Ok({ scope: 'PRODUCT' });
    case 'TEAM': {
      const teamId = canonicalUuid(owner.teamId);
      return teamId === undefined ? invalid('teamId', 'INVALID') : Ok({ scope: 'TEAM', teamId });
    }
    case 'PERSONAL': {
      const agentId = canonicalUuid(owner.agentId);
      return agentId === undefined ? invalid('agentId', 'INVALID') : Ok({ scope: 'PERSONAL', agentId });
    }
    default:
      return invalid('scope', 'INVALID');
  }
}

function parseShortcut(raw: string | null): Result<string | null, InvalidCannedResponseError> {
  const shortcut = (raw ?? '').trim().toLowerCase();
  if (shortcut === '') return Ok(null);
  if (!SHORTCUT.test(shortcut)) return invalid('shortcut', 'INVALID');
  return shortcut.length > MAX_CANNED_RESPONSE_SHORTCUT ? invalid('shortcut', 'TOO_LONG') : Ok(shortcut);
}

function parseTopicIds(raw: readonly string[]): Result<string[], InvalidCannedResponseError> {
  const topicIds: string[] = [];
  for (const value of raw) {
    const topicId = canonicalUuid(value);
    if (topicId === undefined) return invalid('topicIds', 'INVALID');
    if (!topicIds.includes(topicId)) topicIds.push(topicId);
  }
  return topicIds.length > MAX_CANNED_RESPONSE_TOPICS ? invalid('topicIds', 'TOO_LONG') : Ok(topicIds);
}

type ParsedContent = Pick<CannedResponseSnapshot, 'usage' | 'title' | 'shortcut' | 'topicIds' | 'text'>;

/**
 * ADR-0080 §3, §4, §6: the content as it is stored, or the first rule it breaks. The text may be empty only when the reply carries files (ADR-0049 §7). It is
 * markdown of the subset (ADR-0087 §6) whose `attachment:` references are its own files (`attachmentIds`).
 */
function parseContent(content: CannedResponseContent, attachmentIds: readonly string[]): Result<ParsedContent, InvalidCannedResponseError> {
  if (!Object.values(CannedResponseUsage).includes(content.usage)) return invalid('usage', 'INVALID');
  const title = cleanTitle(content.title);
  if (title === '') return invalid('title', 'REQUIRED');
  if (characterCount(title) > MAX_CANNED_RESPONSE_TITLE) return invalid('title', 'TOO_LONG');
  const shortcut = parseShortcut(content.shortcut);
  if (shortcut.isErr()) return shortcut;
  const topicIds = parseTopicIds(content.topicIds);
  if (topicIds.isErr()) return topicIds;
  const text = parseCannedResponseTemplate(content.text);
  if (text.isErr()) return invalid('text', text.unwrapErr());
  const body = text.unwrap() ?? '';
  if (body === '' && attachmentIds.length === 0) return invalid('text', 'REQUIRED');
  const markdown = checkCannedResponseMarkdown(body, attachmentIds);
  if (markdown.isErr()) return invalid('text', markdown.unwrapErr());
  return Ok({ usage: content.usage, title, shortcut: shortcut.unwrap(), topicIds: topicIds.unwrap(), text: body });
}

const sameContent = (a: ParsedContent, b: ParsedContent): boolean =>
  a.usage === b.usage && a.title === b.title && a.shortcut === b.shortcut && a.text === b.text && a.topicIds.length === b.topicIds.length && a.topicIds.every((id, i) => b.topicIds[i] === id);

const copyOwner = (owner: CannedResponseOwner): CannedResponseOwner => ({ ...owner });
const copyFile = (file: CannedResponseFileRef): CannedResponseFileRef => ({ id: file.id, size: file.size });

/**
 * ADR-0080: a quick reply, saved text (and its own files) of ONE product that an agent inserts in a composer and edits before sending. It never sends anything
 * by itself. Its own aggregate: the rules that span replies (a title or shortcut unique per owner among the active ones, the limits per owner) are decided by
 * the use cases and backed by unique indexes. Events carry ids, the scope and the team only: never the title, the shortcut or the text (golden rule 7).
 */
export class CannedResponse extends AggregateRoot<string> {
  private deleted = false;

  private constructor(private state: CannedResponseSnapshot) {
    super(state.id, state.version);
  }

  static create(input: CreateCannedResponseInput, ctx: DomainContext): Result<CannedResponse, InvalidCannedResponseError> {
    const productId = canonicalUuid(input.productId);
    if (productId === undefined) return invalid('productId', 'INVALID');
    const owner = parseOwner(input.owner);
    if (owner.isErr()) return owner;
    const content = parseContent(input, []);
    if (content.isErr()) return content;
    const reply = new CannedResponse({
      id: ctx.nextId(),
      version: 0,
      productId,
      owner: owner.unwrap(),
      ...content.unwrap(),
      attachments: [],
      status: CannedResponseStatus.ACTIVE,
      createdAt: ctx.now,
      updatedAt: ctx.now,
    });
    reply.emit(CANNED_RESPONSE_CREATED, ctx);
    return Ok(reply);
  }

  static fromSnapshot(snapshot: CannedResponseSnapshot): CannedResponse {
    return new CannedResponse({ ...snapshot, owner: copyOwner(snapshot.owner), topicIds: [...snapshot.topicIds], attachments: snapshot.attachments.map(copyFile) });
  }

  get productId(): string {
    return this.state.productId;
  }

  get owner(): CannedResponseOwner {
    return copyOwner(this.state.owner);
  }

  get scope(): CannedResponseScope {
    return this.state.owner.scope;
  }

  /** The owner of the scope, the key of its uniqueness and its limit (ADR-0080 §6): the product, the team or the agent. */
  get ownerId(): string {
    const owner = this.state.owner;
    switch (owner.scope) {
      case 'PRODUCT':
        return this.state.productId;
      case 'TEAM':
        return owner.teamId;
      case 'PERSONAL':
        return owner.agentId;
    }
  }

  get titleKey(): string {
    return cannedResponseTitleKey(this.state.title);
  }

  get shortcut(): string | null {
    return this.state.shortcut;
  }

  get isArchived(): boolean {
    return this.state.status === CannedResponseStatus.ARCHIVED;
  }

  /** Set by `delete`: the repository removes the record (and writes its event) instead of saving it. */
  get isDeleted(): boolean {
    return this.deleted;
  }

  /** ADR-0080 §6, §8: replaces the whole content. An archived reply is restored first. Changes nothing, and records nothing, when the content is the same. */
  update(content: CannedResponseContent, ctx: DomainContext): Result<void, InvalidCannedResponseError | CannedResponseArchivedError> {
    if (this.isArchived) return Err(new CannedResponseArchivedError());
    const parsed = parseContent(content, this.attachmentIds);
    if (parsed.isErr()) return parsed;
    const next = parsed.unwrap();
    if (sameContent(next, this.state)) return Ok(undefined);
    this.state = { ...this.state, ...next, updatedAt: ctx.now };
    this.emit(CANNED_RESPONSE_UPDATED, ctx);
    return Ok(undefined);
  }

  /** The ids of its own files, in the order they were added. */
  get attachmentIds(): string[] {
    return this.state.attachments.map((file) => file.id);
  }

  /** ADR-0087 §6: the files its text shows inline (images) and names inline, each once, in text order: all of them its own. */
  inlineReferences(): InlineReferences {
    return inlineReferencesOf(this.state.text, 'MARKDOWN');
  }

  /**
   * ADR-0080 §7: one more of its own files, already stored and scanned. Together they keep within what one reply that goes out may carry (ADR-0049 §2): at most
   * `maxFiles` files and `maxTotalBytes` bytes. An archived reply is restored first. Records the updated event: editing its files is editing it (ADR-0080 §10).
   */
  attach(file: CannedResponseFileRef, limits: CannedResponseFileLimits, ctx: DomainContext): Result<void, CannedResponseArchivedError | TooManyAttachmentsError | AttachmentTooLargeError> {
    if (this.isArchived) return Err(new CannedResponseArchivedError());
    const files = this.state.attachments;
    if (files.length >= limits.maxFiles) return Err(new TooManyAttachmentsError());
    if (files.reduce((total, current) => total + current.size, 0) + file.size > limits.maxTotalBytes) return Err(new AttachmentTooLargeError('MESSAGE'));
    this.state = { ...this.state, attachments: [...files, copyFile(file)], updatedAt: ctx.now };
    this.emit(CANNED_RESPONSE_UPDATED, ctx);
    return Ok(undefined);
  }

  /**
   * ADR-0080 §7: removes one of its own files (any letter case of its id). The last file of a reply without text stays: the reply would be empty. A file its
   * text shows or names inline stays too (ADR-0087 §2): the text is edited first.
   */
  detach(fileId: string, ctx: DomainContext): Result<void, CannedResponseArchivedError | AttachmentNotFoundError | InvalidCannedResponseError> {
    if (this.isArchived) return Err(new CannedResponseArchivedError());
    const id = canonicalUuid(fileId);
    const files = this.state.attachments;
    if (id === undefined || !files.some((file) => file.id === id)) return Err(new AttachmentNotFoundError());
    if (files.length === 1 && this.state.text === '') return invalid('text', 'REQUIRED');
    const { images, files: named } = this.inlineReferences();
    if ([...images, ...named].includes(id)) return invalid('text', 'ATTACHMENT_IN_TEXT');
    this.state = { ...this.state, attachments: files.filter((file) => file.id !== id), updatedAt: ctx.now };
    this.emit(CANNED_RESPONSE_UPDATED, ctx);
    return Ok(undefined);
  }

  /** The topics it is offered for (ADR-0080 §5), canonical ids in the order they were set. */
  get topicIds(): string[] {
    return [...this.state.topicIds];
  }

  /**
   * ADR-0114 §2: a deleted topic leaves the reply (its canonical id), archived replies included, which would otherwise come back naming it. Records the update
   * only when it named the topic.
   */
  forgetTopic(topicId: string, ctx: DomainContext): void {
    if (!this.state.topicIds.includes(topicId)) return;
    this.state = { ...this.state, topicIds: this.state.topicIds.filter((id) => id !== topicId), updatedAt: ctx.now };
    this.emit(CANNED_RESPONSE_UPDATED, ctx);
  }

  /** ADR-0080 §8: an archived reply is not offered. Idempotent. */
  archive(ctx: DomainContext): Result<void, never> {
    if (this.isArchived) return Ok(undefined);
    this.state = { ...this.state, status: CannedResponseStatus.ARCHIVED, updatedAt: ctx.now };
    this.emit(CANNED_RESPONSE_ARCHIVED, ctx);
    return Ok(undefined);
  }

  /** ADR-0080 §8: offered again. Idempotent. Whether its title and shortcut are still free among the active ones is the use case's (and the index's) call. */
  restore(ctx: DomainContext): Result<void, never> {
    if (!this.isArchived) return Ok(undefined);
    this.state = { ...this.state, status: CannedResponseStatus.ACTIVE, updatedAt: ctx.now };
    this.emit(CANNED_RESPONSE_RESTORED, ctx);
    return Ok(undefined);
  }

  /** ADR-0080 §8: a product or team reply is deleted only once archived; a personal one directly. Idempotent once deleted. */
  delete(ctx: DomainContext): Result<void, CannedResponseNotArchivedError> {
    if (this.deleted) return Ok(undefined);
    if (this.scope !== CannedResponseScope.PERSONAL && !this.isArchived) return Err(new CannedResponseNotArchivedError());
    this.deleted = true;
    this.emit(CANNED_RESPONSE_DELETED, ctx);
    return Ok(undefined);
  }

  toSnapshot(): CannedResponseSnapshot {
    return { ...this.state, version: this.version, owner: copyOwner(this.state.owner), topicIds: [...this.state.topicIds], attachments: this.state.attachments.map(copyFile) };
  }

  private emit(type: string, ctx: DomainContext): void {
    const { productId, owner } = this.state;
    const teamId = owner.scope === 'TEAM' ? owner.teamId : null;
    this.record(eventOf(type, { type: 'CannedResponse', id: this.id, productId }, { cannedResponseId: this.id, productId, scope: owner.scope, teamId }, ctx));
  }
}
