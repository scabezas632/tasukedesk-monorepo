import type { DomainContext } from '../../shared/kernel/domain-context.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { isStatusCategory, StatusCategory } from '../../shared/kernel/status-category.js';
import { characterCount } from '../../shared/kernel/text.js';
import { isCanonicalUuid } from '../../shared/kernel/uuid.js';
import type { SystemContext } from './system-context.js';
import { copyCustomFieldValues } from './ticket-custom-fields.js';
import type { TicketCustomFieldValue } from './ticket-custom-fields.js';
import { cleanExternalId, cleanSubject, CONTROL_OR_SEPARATOR, excerptOf, importedExternalId, isPastInstant } from './ticket-fields.js';
import type { TicketNumber } from './ticket-number.js';
import { copySystemContext, isResolved, isSolved } from './ticket-snapshot.js';
import type { TicketContactSnapshot, TicketSnapshot } from './ticket-snapshot.js';
import { DEFAULT_PRIORITY, isImportSystem, isTicketPriority, isTicketSource, TicketOriginKind, TicketSource, TicketStateType } from './ticket-vocabulary.js';
import type { StatusMove, TicketOrigin, TicketState } from './ticket-vocabulary.js';
import { InvalidTicketDataError } from './ticketing.errors.js';
import type { TicketField } from './ticketing.errors.js';

/*
 * The ways a ticket is born: what each one takes, what it refuses and the ticket it starts with. `Ticket` is the only caller, and records the events.
 */

export interface OpenTicketInput {
  readonly number: TicketNumber;
  readonly productId: string;
  readonly ownerTeamId: string;
  /** The default `NEW` status of the product (ADR-0020). */
  readonly statusId: string;
  /** The version of the product's workflow in force; the ticket runs on it for good (docs/03). */
  readonly workflowVersion: number;
  readonly source: string;
  readonly priority?: string;
  readonly topicId?: string | null;
  readonly externalId?: string | null;
  readonly contactId: string;
  readonly contact: TicketContactSnapshot;
  /** The request that opens a ticket is its first message; the id is known here because the event names it. */
  readonly firstMessageId: string;
  /** The ticket this one continues or was split from (ADR-0035); none for a ticket opened by a request of its own. */
  readonly origin?: TicketOrigin | null;
  /**
   * ADR-0095 section 10: for a split into ANOTHER product, the product of the original, so that the destination's rules tell it apart from a split within one
   * product. Only in the event (`originProductId`), never kept by the ticket; left out for every other ticket.
   */
  readonly originProductId?: string;
  /** The subject the creator sent, if any (ADR-0039). */
  readonly subject?: string | null;
  /** The text of the first message: the ticket keeps an excerpt of it (`excerptOf`) and never the text itself (that is the message's). */
  readonly firstMessageBody: string;
  /**
   * ADR-0116 §8, §13: the group and the alias the ticket entered through and the alias label to keep, all three or none: a request through a group, or a split
   * of a ticket that entered through one (it inherits them). Left out, or null, for every other ticket.
   */
  readonly groupId?: string | null;
  readonly aliasId?: string | null;
  readonly aliasLabel?: string | null;
  /** ADR-0118 §8: the system context the use case kept (`cleanSystemContext`, the page from an allowed origin only); left out, or null, for none. */
  readonly systemContext?: SystemContext | null;
  /** ADR-0118 §3: the values the use case validated against the product's form (`applyCustomFieldChanges`); left out for none. Never named in the opening event. */
  readonly customFields?: readonly TicketCustomFieldValue[];
  /** ADR-0173 §4, §5: the bulletin the request is about (its customer said so, or the case came from a ticket that had it); left out, or null, for none. */
  readonly bulletinId?: string | null;
  /**
   * ADR-0125 §1: how many messages the ticket starts with when copies of another ticket's context come before its first one (the copies and the first
   * message), at least 1; left out for a ticket that starts with its first message alone.
   */
  readonly messageCount?: number;
  /** ADR-0191 §5: it repeats what a ticket of somebody frozen says; one of a frozen contact needs no telling. */
  readonly freezesAtEnd?: boolean;
}

/**
 * What the destination gives the new ticket of a move (ADR-0095 §4): its number, owner, default NEW status and workflow version, an optional ACTIVE topic of
 * the destination (the use case checks it), the id of its first message (the first copy, or the reason when nothing was copied), how many messages it starts
 * with (the copies and the note of the reason) and the notes of the reason in the origin and in it, which the move's event names.
 */
export interface MovedTicketInput {
  readonly number: TicketNumber;
  readonly productId: string;
  readonly ownerTeamId: string;
  readonly statusId: string;
  readonly workflowVersion: number;
  readonly topicId?: string | null;
  readonly firstMessageId: string;
  readonly messageCount: number;
  readonly fromNoteId: string;
  readonly toNoteId: string;
  /** ADR-0118 §11: the values of the origin the destination's catalog takes (`inheritedCustomFieldValues`); left out for none. Never named in an event. */
  readonly customFields?: readonly TicketCustomFieldValue[];
}

/** What opening a ticket in triage takes (ADR-0018): e-mail that names no single product (ADR-0048 §3). No product, owner team, status or topic yet. */
export interface OpenInTriageInput {
  readonly number: TicketNumber;
  readonly source: string;
  readonly contactId: string;
  readonly contact: TicketContactSnapshot;
  readonly firstMessageId: string;
  readonly firstMessageBody: string;
  readonly subject?: string | null;
  /** ADR-0115 §4: the ticket of an inactive product the e-mail answers, which it does not join. Only that kind: no other origin is born in triage. */
  readonly origin?: TicketOrigin | null;
}

/**
 * What importing a ticket takes (ADR-0078 §2-§5): its new number, its product and owner team, the status its source state maps to (with the category), the
 * workflow version in force, its number in the source help desk, and the history the source tells: when it was created, last changed status and last had a
 * message, and how many messages it brings. An assignee only when one was matched to an active agent (§4); no topic (not mapped in this version).
 */
export interface ImportTicketInput {
  readonly number: TicketNumber;
  readonly productId: string;
  readonly ownerTeamId: string;
  readonly status: StatusMove;
  readonly workflowVersion: number;
  readonly importedFrom: string;
  /** Its id in the source help desk, as the source gives it; the ticket keeps it namespaced (`importedExternalId`). */
  readonly externalId: string;
  readonly assigneeId?: string | null;
  readonly priority?: string;
  readonly subject?: string | null;
  readonly contactId: string;
  readonly contact: TicketContactSnapshot;
  /** The text of the first message: the ticket keeps an excerpt of it, as `open` does. */
  readonly firstMessageBody: string;
  readonly messageCount: number;
  readonly createdAt: Date;
  readonly statusChangedAt: Date;
  readonly lastMessageAt: Date;
}

const MAX_NAME = 200;
const MAX_EMAIL = 254;
const invalid = (field: TicketField): Result<never, InvalidTicketDataError> => Err(new InvalidTicketDataError(field));

/** The requester's snapshot is named and addressed, within the limits, and its company is an id or none. */
const isValidContact = ({ displayName, email, companyId }: TicketContactSnapshot): boolean =>
  displayName.trim() !== '' && displayName.length <= MAX_NAME && email.trim() !== '' && email.length <= MAX_EMAIL && (companyId === null || isCanonicalUuid(companyId));

/** The limit of an alias label, the same as the name of a topic (its default) in the products context (ADR-0116 §6). */
const MAX_ALIAS_LABEL = 100;

type TicketEntryFields = Pick<TicketSnapshot, 'groupId' | 'aliasId' | 'aliasLabel'>;
const NO_ENTRY: TicketEntryFields = { groupId: null, aliasId: null, aliasLabel: null };

/**
 * ADR-0116 §8: the group, the alias and its label a ticket keeps, all three or none. The ids are UUIDs; the label is trimmed, in NFC, 1 to 100 characters on one
 * line, as the group keeps it. The first field that breaks the rule is the one refused (`groupId` when only an alias or a label came).
 */
function entryOf(input: Pick<OpenTicketInput, 'groupId' | 'aliasId' | 'aliasLabel'>): Result<TicketEntryFields, InvalidTicketDataError> {
  const groupId = input.groupId ?? null;
  const aliasId = input.aliasId ?? null;
  const aliasLabel = input.aliasLabel ?? null;
  if (groupId === null && aliasId === null && aliasLabel === null) return Ok(NO_ENTRY);
  if (groupId === null || !isCanonicalUuid(groupId)) return invalid('groupId');
  if (aliasId === null || !isCanonicalUuid(aliasId)) return invalid('aliasId');
  const label = aliasLabel === null ? '' : aliasLabel.trim().normalize('NFC');
  if (label === '' || characterCount(label) > MAX_ALIAS_LABEL || CONTROL_OR_SEPARATOR.test(label)) return invalid('aliasLabel');
  return Ok({ groupId, aliasId, aliasLabel: label });
}

/**
 * The origin in the one form a ticket keeps it, or `undefined` when it cannot be one: a follow-up names the ticket it continues, a split names that
 * ticket and the message, both by id, and nothing else rides along (`null` is no origin). A copy: the caller's object is never kept.
 */
function cleanOrigin(raw: TicketOrigin | null): TicketOrigin | null | undefined {
  if (raw === null) return null;
  const { kind, ticketId } = raw as { kind: string; ticketId: unknown; messageId?: unknown };
  const messageId = (raw as { messageId?: unknown }).messageId;
  if (typeof ticketId !== 'string' || !isCanonicalUuid(ticketId)) return undefined;
  if (kind === TicketOriginKind.FOLLOW_UP) return messageId === undefined ? { kind: TicketOriginKind.FOLLOW_UP, ticketId } : undefined;
  if (kind === TicketOriginKind.SPLIT) return typeof messageId === 'string' && isCanonicalUuid(messageId) ? { kind: TicketOriginKind.SPLIT, ticketId, messageId } : undefined;
  if (kind === TicketOriginKind.MOVE) return messageId === undefined ? { kind: TicketOriginKind.MOVE, ticketId } : undefined; // ADR-0095 §4
  if (kind === TicketOriginKind.INACTIVE_PRODUCT_REPLY) return messageId === undefined ? { kind: TicketOriginKind.INACTIVE_PRODUCT_REPLY, ticketId } : undefined; // ADR-0115 §4
  return undefined;
}

/** Left out of every other ticket, which keeps its document as it was. */
const freezingAtEnd = (does: boolean): Pick<TicketSnapshot, 'freezesAtEnd'> => (does ? { freezesAtEnd: true } : {});

/** The form `clean` gives to what was sent, `null` when nothing was, `undefined` when it cannot be one. */
const cleanOptional = (raw: string | null | undefined, clean: (raw: string) => string | undefined): string | null | undefined => (raw === undefined || raw === null ? null : clean(raw));

/** What the ticket keeps of the contact, which is all but whether it is frozen. */
const keptContact = ({ companyId, displayName, email }: TicketContactSnapshot): TicketContactSnapshot => ({ companyId, displayName, email });

/** What each way of opening a ticket has to say, and whatever else makes it different from `newborn`. */
type Born = Pick<TicketSnapshot, 'number' | 'productId' | 'ownerTeamId' | 'state' | 'priority' | 'source' | 'contactId' | 'contact' | 'subject' | 'excerpt'> & Partial<TicketSnapshot>;

/** A ticket as it starts: created now, with one message, and nothing done on it yet. */
function newborn(born: Born, ctx: DomainContext): TicketSnapshot {
  return {
    id: ctx.nextId(),
    version: 0,
    assigneeId: null,
    topicId: null,
    externalId: null,
    createdAt: ctx.now,
    firstResponseAt: null,
    lastMessageAt: ctx.now,
    statusChangedAt: ctx.now,
    retentionStartsAt: null, // a ticket opens in a NEW status or in triage: never resolved nor discarded
    solvedAt: null,
    messageCount: 1,
    origin: null,
    originalSubject: born.subject,
    sla: null,
    resolutionCycle: 0,
    satisfactionSurveySuppressed: false,
    tagIds: [],
    bulletinId: null,
    ...NO_ENTRY, // only a widget of a product group opens a ticket with an entry (ADR-0116 §8)
    systemContext: null, // neither an e-mail nor an import has one (ADR-0118 §8)
    customFields: [], // nor custom field values: the sender of an e-mail cannot fill them (ADR-0118 §6)
    ...born,
  };
}

/** What `Ticket.open` starts with. */
export function newTicket(input: OpenTicketInput, ctx: DomainContext): Result<TicketSnapshot, InvalidTicketDataError> {
  if (input.number.isTriage()) return invalid('number'); // TRI is for tickets that have no product yet
  if (!isCanonicalUuid(input.productId)) return invalid('productId');
  if (!isCanonicalUuid(input.ownerTeamId)) return invalid('ownerTeamId');
  if (!isCanonicalUuid(input.statusId)) return invalid('statusId');
  if (!Number.isSafeInteger(input.workflowVersion) || input.workflowVersion < 1) return invalid('workflowVersion');
  if (!isCanonicalUuid(input.contactId)) return invalid('contactId');
  if (!isCanonicalUuid(input.firstMessageId)) return invalid('messageId');
  const messageCount = input.messageCount ?? 1;
  if (!Number.isSafeInteger(messageCount) || messageCount < 1) return invalid('messageCount');
  const topicId = input.topicId ?? null;
  if (topicId !== null && !isCanonicalUuid(topicId)) return invalid('topicId');
  const priority = input.priority ?? DEFAULT_PRIORITY;
  if (!isTicketPriority(priority)) return invalid('priority');
  if (!isTicketSource(input.source)) return invalid('source');
  const externalId = cleanOptional(input.externalId, cleanExternalId);
  if (externalId === undefined) return invalid('externalId');
  if (!isValidContact(input.contact)) return invalid('contact');
  const origin = cleanOrigin(input.origin ?? null);
  if (origin === undefined || origin?.kind === TicketOriginKind.INACTIVE_PRODUCT_REPLY) return invalid('origin'); // ADR-0115 §4: born in triage only
  const subject = cleanOptional(input.subject, cleanSubject);
  if (subject === undefined) return invalid('subject');
  const entry = entryOf(input);
  if (entry.isErr()) return entry;
  const bulletinId = input.bulletinId ?? null;
  if (bulletinId !== null && !isCanonicalUuid(bulletinId)) return invalid('bulletinId');

  return Ok(
    newborn(
      {
        number: input.number.toString(),
        productId: input.productId,
        ownerTeamId: input.ownerTeamId,
        // The default status of a product is a `NEW` status by the invariant of its catalog (ADR-0020, ADR-0027).
        state: { type: TicketStateType.PRODUCT, statusId: input.statusId, statusCategory: StatusCategory.NEW, workflowVersion: input.workflowVersion },
        priority,
        topicId,
        source: input.source,
        externalId,
        contactId: input.contactId,
        contact: keptContact(input.contact),
        messageCount,
        origin,
        subject,
        excerpt: excerptOf(input.firstMessageBody),
        bulletinId,
        ...entry.unwrap(),
        systemContext: copySystemContext(input.systemContext ?? null), // golden rule 7: never named in the event
        customFields: copyCustomFieldValues(input.customFields ?? []), // nor are the values (ADR-0118 §3)
        ...freezingAtEnd(input.freezesAtEnd === true || input.contact.frozen === true),
      },
      ctx,
    ),
  );
}

/** What `Ticket.openMovedFrom` opens in the destination for the case of `source`. */
export function movedTicketInput(source: TicketSnapshot, input: MovedTicketInput): Result<OpenTicketInput, InvalidTicketDataError> {
  if (source.productId === null) return invalid('origin'); // a ticket in triage is classified, never moved
  if (input.productId === source.productId) return invalid('productId');
  if (!Number.isSafeInteger(input.messageCount) || input.messageCount < 1) return invalid('messageCount');
  if (!isCanonicalUuid(input.fromNoteId) || !isCanonicalUuid(input.toNoteId) || input.fromNoteId === input.toNoteId) return invalid('messageId');
  return Ok({
    number: input.number,
    productId: input.productId,
    ownerTeamId: input.ownerTeamId,
    statusId: input.statusId,
    workflowVersion: input.workflowVersion,
    source: source.source,
    priority: source.priority,
    topicId: input.topicId ?? null,
    contactId: source.contactId,
    contact: { ...source.contact },
    firstMessageId: input.firstMessageId,
    origin: { kind: TicketOriginKind.MOVE, ticketId: source.id },
    firstMessageBody: source.excerpt,
    // ADR-0116 §13: the case keeps the way it came in, even when the alias points to another product.
    groupId: source.groupId,
    aliasId: source.aliasId,
    aliasLabel: source.aliasLabel,
    systemContext: source.systemContext, // ADR-0118 §11: where the case was opened stays with it
    customFields: input.customFields ?? [], // ADR-0118 §11: the compatible values, part of the ticket as opened
    bulletinId: source.bulletinId,
    freezesAtEnd: source.freezesAtEnd === true,
  });
}

/** What `Ticket.openInTriage` starts with. */
export function newTicketInTriage(input: OpenInTriageInput, ctx: DomainContext): Result<TicketSnapshot, InvalidTicketDataError> {
  if (!input.number.isTriage()) return invalid('number');
  if (input.source !== TicketSource.EMAIL) return invalid('source');
  if (!isCanonicalUuid(input.contactId)) return invalid('contactId');
  if (!isCanonicalUuid(input.firstMessageId)) return invalid('messageId');
  if (!isValidContact(input.contact)) return invalid('contact');
  const origin = cleanOrigin(input.origin ?? null);
  if (origin === undefined || (origin !== null && origin.kind !== TicketOriginKind.INACTIVE_PRODUCT_REPLY)) return invalid('origin');
  const subject = cleanOptional(input.subject, cleanSubject);
  if (subject === undefined) return invalid('subject');
  return Ok(
    newborn(
      {
        number: input.number.toString(),
        productId: null,
        ownerTeamId: null,
        state: { type: TicketStateType.PENDING_TRIAGE },
        priority: DEFAULT_PRIORITY,
        source: input.source,
        contactId: input.contactId,
        contact: keptContact(input.contact),
        origin,
        subject,
        excerpt: excerptOf(input.firstMessageBody),
        ...freezingAtEnd(input.contact.frozen === true),
      },
      ctx,
    ),
  );
}

/** What `Ticket.import` starts with. */
export function importedTicket(input: ImportTicketInput, ctx: DomainContext): Result<TicketSnapshot, InvalidTicketDataError> {
  if (input.number.isTriage()) return invalid('number'); // an imported ticket always has a product
  if (!isCanonicalUuid(input.productId)) return invalid('productId');
  if (!isCanonicalUuid(input.ownerTeamId)) return invalid('ownerTeamId');
  if (!isCanonicalUuid(input.status.statusId)) return invalid('statusId');
  if (!isStatusCategory(input.status.statusCategory)) return invalid('statusCategory');
  if (!Number.isSafeInteger(input.workflowVersion) || input.workflowVersion < 1) return invalid('workflowVersion');
  if (!isImportSystem(input.importedFrom)) return invalid('importedFrom');
  const externalId = importedExternalId(input.importedFrom, input.externalId);
  if (externalId === undefined) return invalid('externalId');
  const assigneeId = input.assigneeId ?? null;
  if (assigneeId !== null && !isCanonicalUuid(assigneeId)) return invalid('assigneeId');
  const priority = input.priority ?? DEFAULT_PRIORITY;
  if (!isTicketPriority(priority)) return invalid('priority');
  const subject = cleanOptional(input.subject, cleanSubject);
  if (subject === undefined) return invalid('subject');
  if (!isCanonicalUuid(input.contactId)) return invalid('contactId');
  if (!isValidContact(input.contact)) return invalid('contact');
  if (!Number.isSafeInteger(input.messageCount) || input.messageCount < 1) return invalid('messageCount');
  const { createdAt, statusChangedAt, lastMessageAt } = input;
  if (!isPastInstant(createdAt, ctx.now)) return invalid('createdAt');
  if (!isPastInstant(statusChangedAt, ctx.now) || statusChangedAt < createdAt) return invalid('statusChangedAt');
  if (!isPastInstant(lastMessageAt, ctx.now) || lastMessageAt < createdAt) return invalid('lastMessageAt');

  const { statusId, statusCategory } = input.status;
  const state: TicketState = { type: TicketStateType.PRODUCT, statusId, statusCategory, workflowVersion: input.workflowVersion };
  return Ok(
    newborn(
      {
        number: input.number.toString(),
        productId: input.productId,
        ownerTeamId: input.ownerTeamId,
        assigneeId,
        state,
        priority,
        source: TicketSource.EMAIL, // Zendesk answered by e-mail, and the source decides the channel of a reply (§2): the contact's address is required
        externalId,
        importedFrom: input.importedFrom,
        contactId: input.contactId,
        contact: keptContact(input.contact),
        createdAt: new Date(createdAt),
        lastMessageAt: new Date(lastMessageAt),
        statusChangedAt: new Date(statusChangedAt),
        retentionStartsAt: isResolved(state) ? ctx.now : null, // §8: the retention window counts from the import
        solvedAt: isSolved(state) ? new Date(statusChangedAt) : null, // the history: when the source says it entered the status
        messageCount: input.messageCount,
        subject,
        excerpt: excerptOf(input.firstMessageBody),
        resolutionCycle: statusCategory === StatusCategory.SOLVED ? 1 : 0,
        ...(input.contact.frozen !== true ? {} : isResolved(state) ? { frozenAt: ctx.now } : freezingAtEnd(true)),
      },
      ctx,
    ),
  );
}

/** What `ticketing.ticket-opened` says: ids and facts only (golden rule 7). In triage there is no product yet, nor anything of one. */
export function openedPayload(ticket: TicketSnapshot, input: Pick<OpenTicketInput, 'firstMessageId' | 'originProductId'>): Record<string, unknown> {
  const { productId, origin, groupId, aliasId } = ticket;
  const place = ticket.state.type === TicketStateType.PRODUCT ? ticket.state : null;
  const split = origin?.kind === TicketOriginKind.SPLIT ? origin : null;
  return {
    ticketId: ticket.id,
    productId,
    ownerTeamId: ticket.ownerTeamId,
    statusId: place === null ? null : place.statusId,
    workflowVersion: place === null ? null : place.workflowVersion,
    priority: ticket.priority,
    source: ticket.source,
    contactId: ticket.contactId,
    topicId: ticket.topicId,
    messageId: input.firstMessageId,
    originKind: origin === null ? null : origin.kind,
    originTicketId: origin === null ? null : origin.ticketId,
    originMessageId: split === null ? null : split.messageId,
    ...(split !== null && input.originProductId !== undefined && input.originProductId !== productId ? { originProductId: input.originProductId } : {}),
    // ADR-0116 §8: by id, and only for a ticket that entered through a group; never the label, which an administrator wrote.
    ...(groupId === null ? {} : { groupId, aliasId }),
  };
}

/** What `ticketing.ticket-imported` says: ids and facts only. */
export function importedPayload(ticket: TicketSnapshot, input: ImportTicketInput): Record<string, unknown> {
  const { statusId, statusCategory } = input.status;
  return {
    ticketId: ticket.id,
    number: ticket.number,
    productId: ticket.productId,
    ownerTeamId: ticket.ownerTeamId,
    statusId,
    statusCategory,
    workflowVersion: input.workflowVersion,
    contactId: ticket.contactId,
    assigneeId: ticket.assigneeId,
    importedFrom: input.importedFrom,
    externalId: ticket.externalId,
    ...(statusCategory === StatusCategory.SOLVED ? { resolutionCycle: ticket.resolutionCycle } : {}),
  };
}
