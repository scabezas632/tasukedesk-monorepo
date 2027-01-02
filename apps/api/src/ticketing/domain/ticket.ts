import { AggregateRoot } from '../../shared/kernel/aggregate-root.js';
import type { DomainContext } from '../../shared/kernel/domain-context.js';
import { eventOf } from '../../shared/kernel/event-factory.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { isStatusCategory, StatusCategory } from '../../shared/kernel/status-category.js';
import { characterCount } from '../../shared/kernel/text.js';
import { isCanonicalUuid } from '../../shared/kernel/uuid.js';
import { capClock, meetClock, rebaseClock, retargetStoppedClock, SlaStanding, standingOf, startedClock, steerClock } from './sla-clock.js';
import type { ClockCalendar, SlaClockGoal, SlaClockSnapshot, SlaClockState } from './sla-clock.js';
import type { SystemContext } from './system-context.js';
import { copyCustomFieldValues, customFieldChangesBetween } from './ticket-custom-fields.js';
import type { CustomFieldChange, TicketCustomFieldValue } from './ticket-custom-fields.js';
import type { TicketNumber } from './ticket-number.js';
import { clockCalendarOf, copyTicketSla, rearmedNotices, lastCalendarChangeOf, liveSlaClockOf, newAndOpenMinutes, slaGoalOf, SlaNoticeKind, slaNoticeInstantOf, slaNoticeKeyOf } from './ticket-sla.js';
import type { SlaNotice, SlaStatusHistory, TicketSlaSnapshot, TicketSlaTerms } from './ticket-sla.js';
import { DEFAULT_PRIORITY, DiscardReason, isDiscardRequestReason, isImportSystem, isTicketPriority, isTicketSource, TicketOriginKind, TicketSource, TicketStateType } from './ticket-vocabulary.js';
import type { ImportSystem, ProductPlace, TicketOrigin, TicketPriority, TicketState } from './ticket-vocabulary.js';
import { TicketNotInTriageError } from './triage.errors.js';
import { InvalidTicketDataError, TicketNotDiscardableError, TicketNotModifiableError, TicketNotMovableError, TicketNotReopenableError, TicketNotRestorableError, TicketTagLimitReachedError } from './ticketing.errors.js';
import type { TicketField } from './ticketing.errors.js';

/**
 * What the ticket remembers of the requester when it is opened (docs/03), so that history does not change when the contact
 * does. PERSONAL DATA: `displayName` and `email` never leave the ticket by an event, a log line or a span (golden rule 7) and a
 * stored ticket keeps them apart under `pii`, where an erasure clears them (ADR-0191 §4). The company
 * is an id and stays.
 */
export interface TicketContactSnapshot {
  companyId: string | null;
  displayName: string;
  email: string;
  /** ADR-0191 §5: the data of this contact are frozen now. Only said by who reads the contact to open a ticket: no ticket keeps it. */
  frozen?: true;
}

export interface TicketSnapshot {
  id: string;
  version: number;
  /** `{PREFIX}-{sequence}`, immutable (ADR-0018). */
  number: string;
  /** Empty only while the ticket is in triage (ADR-0018). */
  productId: string | null;
  /**
   * The level-1 team that owns the customer relationship (ADR-0025); empty only in triage. It never changes. A future change of owner must call
   * `UnrelateAllOf` in its unit of work (ADR-0076 §1): a relation always joins two tickets of one help desk.
   */
  ownerTeamId: string | null;
  assigneeId: string | null;
  state: TicketState;
  priority: TicketPriority;
  topicId: string | null;
  source: TicketSource;
  /**
   * The sender's own id for the request (an API id, a widget submission id), unique per product and source: the key of idempotent intake. For an imported
   * ticket, its number in the help desk it came from, namespaced by that help desk (`zendesk:12345`, `importedExternalId`): the key of an idempotent import.
   */
  externalId: string | null;
  /** The help desk an imported ticket came from (ADR-0078 §2), so that it can say «Zendesk #12345»; absent for every other ticket. */
  importedFrom?: ImportSystem;
  contactId: string;
  contact: TicketContactSnapshot;
  createdAt: Date;
  /** Set when the first public agent reply is delivered (`replyDelivered`, golden rule 4): the first response of the SLA. */
  firstResponseAt: Date | null;
  lastMessageAt: Date;
  /**
   * When the ticket last entered the state it is in: its opening, then every change of status (by an agent or by the system), its classification, discard
   * and restore. The late effects of a delivered reply compare it with the delivery (P18): a status chosen after the reply left is newer, and stays.
   */
  statusChangedAt: Date;
  /**
   * When the retention of the ticket's attachments started (ADR-0072 §6, mode `TICKET_RESOLVED`): the instant it last entered a SOLVED or CLOSED status or was
   * discarded, coming from outside those three. A move among them keeps it; leaving them (a reopening, a move back to work, a restore) clears it. `null` while
   * the ticket is not in one of them.
   */
  retentionStartsAt: Date | null;
  /**
   * When the ticket last entered a SOLVED-category status (ADR-0107 §15: the customer reads «Resuelta el 24 oct»). A move within SOLVED keeps it; leaving SOLVED (a
   * reopening, a move back to work, a close, a discard) clears it, and solving it again sets a new instant. `null` while the ticket is not SOLVED.
   */
  solvedAt: Date | null;
  /** Messages of both visibilities. A customer never sees this number: it would tell them how many internal notes there are. */
  messageCount: number;
  /** Set when the ticket was born from another one (a follow-up of a CLOSED ticket, a message split out of a thread: ADR-0035); `null` for the rest. Ids only. */
  origin: TicketOrigin | null;
  /**
   * What the ticket is about, in the words of its creator and later of the help desk (ADR-0039); `null` when it has none. PERSONAL DATA: a person typed it. Never in an event, a
   * log line or a span; a stored ticket keeps it under `pii`, where an erasure clears it (ADR-0191 §4).
   */
  subject: string | null;
  /**
   * The subject the ticket was opened with (ADR-0043), immutable: a rewrite of `subject` never touches it, and it is what the customer reads (`customerSubjectOf`). `null` when
   * the creator sent none, and for a follow-up or a split, born from a message. PERSONAL DATA, like the subject, kept under the same `pii`.
   */
  originalSubject: string | null;
  /** The first characters of the first customer message (`excerptOf`), kept so that a list can say what the ticket is about. PERSONAL DATA, like the subject. */
  excerpt: string;
  /** The customer's SLA clocks (ADR-0058), or `null` when the ticket has none (`startSlaClocks`). Kept with the ticket so that they change with it, in its unit of work. */
  sla: TicketSlaSnapshot | null;
  /**
   * ADR-0086 §1: how many times the ticket entered the `SOLVED` category; the active cycle is this number while it stays solved or after close until reopen.
   * `0` before the first resolution.
   */
  resolutionCycle: number;
  /** ADR-0086 §4: when true, `SendSatisfactionSurvey` skips this ticket (`SURVEY_SUPPRESSED`). */
  satisfactionSurveySuppressed: boolean;
  /**
   * The tags of the ticket (ADR-0091 §2): ids of tags of its product's catalog, without repeats, in the order they were added, at most `MAX_TAGS_PER_TICKET`. Internal marks: never
   * in a customer view, a notice or an integration (§6). A tag archived later stays until somebody removes it.
   */
  tagIds: string[];
  /**
   * ADR-0173 §5: the bulletin of Shirase the ticket is linked to, one at most, or `null`. Never in a customer view, a notice or an integration, and it moves nothing of the
   * ticket: neither its status nor its clocks.
   */
  bulletinId: string | null;
  /**
   * ADR-0116 §8: the product group the ticket entered through. Only in its stored document: no view, widget, panel or integration shows it; it bounds moves (§13),
   * rules (§14) and reports (§15). `null` for a ticket that did not enter through a group, and for one stored before ADR-0116. A move or a split inherits it (§13).
   */
  groupId: string | null;
  /** ADR-0116 §8: the alias of the group the customer chose; `null` exactly when `groupId` is. It may later point to another product (§13): it records the way in. */
  aliasId: string | null;
  /**
   * The label of the alias when the ticket was opened, which the customer reads in «Mis consultas» and the panel shows; a rename of the alias never changes it.
   * Text an administrator wrote: never in an event, a log line or a span. `null` exactly when `aliasId` is.
   */
  aliasLabel: string | null;
  /**
   * ADR-0118 §8: the page the ticket was opened from and the customer's technical data, as the widget (or a product backend) sent them and the use case kept them
   * (cleaned, the page only from an origin the widget allows). Agents only: never in an event, an integration, a log line or a customer view (golden rule 7).
   * `null` for a ticket opened without it (e-mail, an import, the panel) and for one stored before ADR-0118. A move inherits it (§11); a split does not.
   */
  systemContext: SystemContext | null;
  /**
   * ADR-0118 §3: the custom field values of the ticket, one per field that has one (an empty field is absent), with a SELECT's label as a snapshot. They survive a
   * topic change and the archive of their field (§6). Text a person wrote or chose: never in a log line, a span or an integration (golden rule 7). Empty for a ticket
   * opened without them (e-mail, an import, a move or a split in this phase) and for one stored before ADR-0118.
   */
  customFields: TicketCustomFieldValue[];
  /**
   * ADR-0125 §2: the escalation window of the ticket as ticketing tracks it, open while any escalation of the ticket or any dependency it opened (ADR-0110 §3) is open,
   * with what the window must remember when its last item closes. Absent (or `null`) while none is tracked, and on a ticket stored before ADR-0125 (no migration: a
   * window open at the deploy is learnt at its next change). Flags only.
   */
  escalationWindow?: TicketEscalationWindow | null;
  /**
   * ADR-0191 §4: when the data of its person was erased. Its texts, its files and its contact are gone and its figures stay; it takes no change any more, whatever its
   * status. Absent (or `null`) for every other ticket, with no migration.
   */
  erasedAt?: Date | null;
  /**
   * ADR-0191 §5: since when nobody uses it, because its person asked for it or because it was kept when they were erased. Everything stays as it was, and nobody acts on it nor takes
   * anything of it out. Absent (or `null`) for every other ticket, with no migration.
   */
  frozenAt?: Date | null;
  /** ADR-0191 §5: its person is frozen and this one goes on, because they accept it or opened it later: it is frozen in the change that ends it. Absent is `false`. */
  freezesAtEnd?: boolean;
}

/** ADR-0125 §2: an open escalation window. `anyResolved`: an escalation of the window was resolved, or a dependency of it ended SOLVED or CLOSED. */
export interface TicketEscalationWindow {
  readonly anyResolved: boolean;
}

/** ADR-0116 §8: the group and the alias a ticket entered through, with the label it stored; the three always together. */
export interface TicketEntry {
  readonly groupId: string;
  readonly aliasId: string;
  readonly aliasLabel: string;
}

/** How many tags a ticket keeps (ADR-0091 §2). */
export const MAX_TAGS_PER_TICKET = 50;

/** What a change of tags asks (ADR-0091 §2): the tags to add and the tags to remove, so that two agents tagging at once never undo each other. */
export interface TicketTagsChange {
  readonly add: readonly string[];
  readonly remove: readonly string[];
}

/** What a change of tags did: the tags that entered and the ones that left, both empty when it changed nothing. */
export interface TicketTagsChanged {
  readonly added: readonly string[];
  readonly removed: readonly string[];
}

/** What the customer reads as the subject of their ticket (ADR-0043): their own words, the original subject or else the excerpt of their first message. Never the working subject. */
export const customerSubjectOf = (ticket: { readonly originalSubject: string | null; readonly excerpt: string }): string => ticket.originalSubject ?? ticket.excerpt;

/** Where a ticket goes when it moves: a status of its product and the category of that status, which the caller read (the aggregate does not know the catalog). */
export interface StatusMove {
  readonly statusId: string;
  readonly statusCategory: StatusCategory;
  /** ADR-0110 §3: the dependent tickets still open when the move resolved the ticket after the explicit confirmation; recorded in the event when not empty. */
  readonly openDependencyTicketIds?: readonly string[];
}

/** Where a ticket in triage goes when it is classified (ADR-0018): the product, its level-1 team (ADR-0025), its default NEW status and its current workflow version. */
export interface TriageTarget {
  readonly productId: string;
  readonly ownerTeamId: string;
  readonly statusId: string;
  readonly workflowVersion: number;
}

/** What a ticket remembers of being discarded (ADR-0024): why, when, and the place it was in, which restoring it needs. */
export interface DiscardInfo {
  readonly reason: DiscardReason;
  readonly discardedAt: Date;
  /** The place it had in its product, or `null` when it was discarded from triage (ADR-0018): it had none. */
  readonly previous: ProductPlace | null;
  /** ADR-0095 §3, §5: the ticket it became in another product, for a ticket discarded as `MOVED`; absent for every other discard. */
  readonly movedToTicketId?: string;
}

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

/**
 * What a new pass of the import brings for a ticket it imported before (ADR-0078 §2, §10): the status its source state maps to now, the priority and subject
 * the source has now, when the source last changed its status, and how many comments it added since (with the instant of the newest).
 */
export interface ImportRefreshInput {
  readonly status: StatusMove;
  readonly priority: string;
  readonly subject: string | null;
  readonly statusChangedAt: Date;
  readonly addedMessages: number;
  readonly lastMessageAt: Date;
}

export const TICKET_OPENED = 'ticketing.ticket-opened';
/** ADR-0078 §2: a ticket was imported with its history. Its own event, never `ticket-opened`, so that no handler of a new ticket reacts. Ids and facts only. */
export const TICKET_IMPORTED = 'ticketing.ticket-imported';
export const TICKET_ASSIGNED = 'ticketing.ticket-assigned';
/** ADR-0063 §3: the ticket was left without an assignee; its own event, so that `ticketing.ticket-assigned` keeps `to` an id. */
export const TICKET_UNASSIGNED = 'ticketing.ticket-unassigned';
export const TICKET_STATUS_CHANGED = 'ticketing.ticket-status-changed';
export const TICKET_DISCARDED = 'ticketing.ticket-discarded';
/** ADR-0095 §8: a ticket was moved to another product. Recorded by the NEW ticket, so the destination's rules react to it (§6). Ids only. */
export const TICKET_MOVED_TO_PRODUCT = 'ticketing.ticket-moved-to-product';
export const TICKET_RESTORED = 'ticketing.ticket-restored';
/** ADR-0142 §6: a ticket took the current version of its product's workflow, in a pass. Ids and numbers only. */
export const TICKET_WORKFLOW_VERSION_CHANGED = 'ticketing.ticket-workflow-version-changed';
export const TICKET_REOPENED = 'ticketing.ticket-reopened';
export const TICKET_SUBJECT_CHANGED = 'ticketing.ticket-subject-changed';
export const TICKET_PRIORITY_CHANGED = 'ticketing.ticket-priority-changed';
export const TICKET_COMPANY_CHANGED = 'ticketing.ticket-company-changed';
export const TICKET_TOPIC_CHANGED = 'ticketing.ticket-topic-changed';
/** ADR-0091 §2: tags entered or left the ticket. The tags by id, never a name (§6). */
export const TICKET_TAGS_CHANGED = 'ticketing.ticket-tags-changed';
/** ADR-0173 §5: the ticket was linked to a bulletin of Shirase, or no longer is. The bulletin it has and the one it had, by id. */
export const TICKET_BULLETIN_CHANGED = 'ticketing.ticket-bulletin-changed';
/** ADR-0118 §3: custom field values entered, changed or left the ticket: each field by id and key with the value before and after. Never to an integration. */
export const TICKET_CUSTOM_FIELDS_CHANGED = 'ticketing.ticket-custom-fields-changed';
export const TICKET_TRIAGED = 'ticketing.ticket-triaged';
/** ADR-0058 §5: a clock of the ticket entered its last quarter, or reached its target. Ids and the clock only (golden rule 7). */
/** What `Ticket.followHoldPause` did (ADR-0168): nothing, a change (with the on-hold time given back when it applies, or without it), or a wait for the history. */
export type HoldPauseOutcome = 'UNCHANGED' | 'CHANGED' | 'CHANGED_NO_REFUND' | 'HISTORY_LAGGING';

/** How long after its last change of place a ticket's history may still be on its way (the outbox projects it): past it, the history is taken as incomplete. */
const HISTORY_LAG_GRACE_MS = 5 * 60_000;

export const SLA_AT_RISK = 'ticketing.sla-at-risk';
export const SLA_BREACHED = 'ticketing.sla-breached';
/** ADR-0053 §4, ADR-0085 §1: the ticket went from no open escalation to one; `escalationId` opened that window. Ids only. */
export const TICKET_ESCALATION_WINDOW_OPENED = 'ticketing.escalation-window-opened';
/** ADR-0086 §4: an agent marked the ticket to skip satisfaction surveys. */
export const TICKET_SATISFACTION_SURVEY_SUPPRESSED = 'ticketing.ticket-satisfaction-survey-suppressed';

/**
 * What became of a notice the scheduler asked for (`noteSlaNotice`): `SENT` recorded its event; `SUPPRESSED` handled it without one (an at-risk notice of a
 * clock that already breached); `NOT_DUE` is a task that ran early (the clock moved while it ran), due at `dueAt`; `NONE` is a stale task (the clock is not
 * running, the notice was handled, or the ticket has no clocks).
 */
export type SlaNoticeOutcome = { readonly outcome: 'SENT' } | { readonly outcome: 'SUPPRESSED' } | { readonly outcome: 'NOT_DUE'; readonly dueAt: Date } | { readonly outcome: 'NONE' };

/** ADR-0024: a discarded ticket can be restored for 30 days. */
export const RESTORE_WINDOW_DAYS = 30;
const RESTORE_WINDOW_MS = RESTORE_WINDOW_DAYS * 86_400_000;

const MAX_EXTERNAL_ID = 200;
const MAX_SUBJECT = 200;
/** How much of the first customer message a list shows (ADR-0039), in UTF-16 units, the length JavaScript and the wire (`maxLength`) count. */
export const EXCERPT_LENGTH = 140;
const MAX_NAME = 200;
const MAX_EMAIL = 254;
const CONTROL_OR_SEPARATOR = /[\p{Cc}\p{Zl}\p{Zp}]/u;
/** The id of a ticket in its source help desk (ADR-0078): letters, digits, dots, dashes and underscores, never free text (the event contract bounds it). */
const SOURCE_ID = /^[A-Za-z0-9._-]+$/;

const invalid = (field: TicketField): Result<never, InvalidTicketDataError> => Err(new InvalidTicketDataError(field));

/** The requester's snapshot is named and addressed, within the limits, and its company is an id or none. */
const isValidContact = ({ displayName, email, companyId }: TicketContactSnapshot): boolean =>
  displayName.trim() !== '' && displayName.length <= MAX_NAME && email.trim() !== '' && email.length <= MAX_EMAIL && (companyId === null || isCanonicalUuid(companyId));

/**
 * The key an imported ticket keeps as its `externalId` (ADR-0078 §2): the source's id prefixed by the help desk it came from (`zendesk:12345`), so that it can
 * never meet the id of a request opened here. `undefined` when the id cannot be one (`cleanExternalId`). The import use case looks a ticket up by it.
 */
export function importedExternalId(system: ImportSystem, sourceId: string): string | undefined {
  const id = sourceId.trim();
  return SOURCE_ID.test(id) ? cleanExternalId(`${system.toLowerCase()}:${id}`) : undefined;
}

/** Where an imported ticket came from and the number it had there (ADR-0078 §5: «Zendesk #12345»), as the views and the history tell it. */
export interface ImportedSource {
  readonly importedFrom: ImportSystem;
  readonly externalNumber: string;
}

/**
 * The source of an imported ticket from what it keeps (`importedFrom` and its namespaced `externalId`), the inverse of `importedExternalId`; `undefined` for every
 * other ticket, a ticket a product opened with a key that only looks like an imported one included (it has no `importedFrom`).
 */
export function importedSourceOf(importedFrom: ImportSystem | undefined, externalId: string | null): ImportedSource | undefined {
  if (importedFrom === undefined || externalId === null) return undefined;
  const prefix = `${importedFrom.toLowerCase()}:`;
  const externalNumber = externalId.startsWith(prefix) ? externalId.slice(prefix.length) : '';
  return SOURCE_ID.test(externalNumber) ? { importedFrom, externalNumber } : undefined;
}

/** A real instant, not later than `now`: history happened before it is imported. */
const isPastInstant = (instant: Date, now: Date): boolean => instant instanceof Date && !Number.isNaN(instant.getTime()) && instant <= now;

/**
 * The sender's id for a request in the one form a ticket keeps it, or `undefined` when it cannot be an id: trimmed, not empty, at
 * most 200 characters, with no control character and no line or paragraph separator. The key of idempotent intake is looked up
 * with it before a ticket is built, so the use case and `open` agree on what the same id is.
 */
export function cleanExternalId(raw: string): string | undefined {
  const id = raw.trim();
  return id === '' || id.length > MAX_EXTERNAL_ID || CONTROL_OR_SEPARATOR.test(id) ? undefined : id;
}

/**
 * A subject in the one form a ticket keeps it, or `undefined` when it cannot be one (ADR-0039): trimmed, in NFC (so 200 characters are 200 characters however the accents
 * were typed), 1 to 200 of them, on one line (no control character and no line or paragraph separator). The same rules as a name of the configuration, plus the single line.
 */
export function cleanSubject(raw: string): string | undefined {
  const subject = raw.trim().normalize('NFC');
  return subject === '' || characterCount(subject) > MAX_SUBJECT || CONTROL_OR_SEPARATOR.test(subject) ? undefined : subject;
}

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

const BLANKS = /[\s\p{Cc}]+/gu;
const graphemes = new Intl.Segmenter('en', { granularity: 'grapheme' });

/**
 * What a list shows of the first customer message (ADR-0039): its first 140 characters with every run of blanks and control characters collapsed to one space. The cut is at
 * a grapheme boundary, so it never splits a surrogate pair, a letter from its accent or an emoji sequence: what does not fit whole is left out. Personal data, like the message.
 */
export function excerptOf(body: string): string {
  const text = body.replace(BLANKS, ' ').trim();
  if (text.length <= EXCERPT_LENGTH) return text;
  let kept = '';
  for (const { segment } of graphemes.segment(text)) {
    if (kept.length + segment.length > EXCERPT_LENGTH) break;
    kept += segment;
  }
  return kept.trimEnd();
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

/**
 * The customer-facing case (docs/03). The help desk owns it (`ownerTeamId`, ADR-0025), it runs on one version of its product's
 * workflow, and its status (with its category), assignee and counters are all it keeps: messages are their own aggregate in their own
 * collection, and the ticket only counts them. It is opened, counts messages, is assigned, moves between statuses (the use case
 * evaluates the conditions and validators of the workflow), is discarded and restored (ADR-0024). A ticket in triage (`PENDING_TRIAGE`, ADR-0018) takes
 * internal notes, is discarded by the triage team or classified into a product (`triage`).
 *
 * Rules that span aggregates are the use cases' (the assignee belongs to the owner team; the topic belongs to the product).
 * The ticket does not know status categories: the caller reads the category of its status and hands it in where it matters.
 */
export class Ticket extends AggregateRoot<string> {
  private constructor(private state: TicketSnapshot) {
    super(state.id, state.version);
  }

  static open(input: OpenTicketInput, ctx: DomainContext): Result<Ticket, InvalidTicketDataError> {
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
    let externalId: string | null = null;
    if (input.externalId !== undefined && input.externalId !== null) {
      const cleaned = cleanExternalId(input.externalId);
      if (cleaned === undefined) return invalid('externalId');
      externalId = cleaned;
    }
    if (!isValidContact(input.contact)) return invalid('contact');
    const { displayName, email, companyId } = input.contact;
    const origin = cleanOrigin(input.origin ?? null);
    if (origin === undefined || origin?.kind === TicketOriginKind.INACTIVE_PRODUCT_REPLY) return invalid('origin'); // ADR-0115 §4: born in triage only
    let subject: string | null = null;
    if (input.subject !== undefined && input.subject !== null) {
      const cleaned = cleanSubject(input.subject);
      if (cleaned === undefined) return invalid('subject');
      subject = cleaned;
    }
    const entry = entryOf(input);
    if (entry.isErr()) return entry;
    const { groupId, aliasId, aliasLabel } = entry.unwrap();
    const bulletinId = input.bulletinId ?? null;
    if (bulletinId !== null && !isCanonicalUuid(bulletinId)) return invalid('bulletinId');

    const ticket = new Ticket({
      id: ctx.nextId(),
      version: 0,
      number: input.number.toString(),
      productId: input.productId,
      ownerTeamId: input.ownerTeamId,
      assigneeId: null,
      // The default status of a product is a `NEW` status by the invariant of its catalog (ADR-0020, ADR-0027).
      state: { type: TicketStateType.PRODUCT, statusId: input.statusId, statusCategory: StatusCategory.NEW, workflowVersion: input.workflowVersion },
      priority,
      topicId,
      source: input.source,
      externalId,
      contactId: input.contactId,
      contact: { companyId, displayName, email },
      createdAt: ctx.now,
      firstResponseAt: null,
      lastMessageAt: ctx.now,
      statusChangedAt: ctx.now,
      retentionStartsAt: null, // a ticket opens in a NEW status or in triage: never resolved nor discarded
      solvedAt: null,
      messageCount,
      origin,
      subject,
      originalSubject: subject,
      excerpt: excerptOf(input.firstMessageBody),
      sla: null,
      resolutionCycle: 0,
      satisfactionSurveySuppressed: false,
      tagIds: [],
      bulletinId,
      groupId,
      aliasId,
      aliasLabel,
      systemContext: copySystemContext(input.systemContext ?? null), // golden rule 7: never named in the event below
      customFields: copyCustomFieldValues(input.customFields ?? []), // nor are the values (ADR-0118 §3)
      ...freezingAtEnd(input.freezesAtEnd === true || input.contact.frozen === true),
    });
    ticket.record(
      eventOf(
        TICKET_OPENED,
        { type: 'Ticket', id: ticket.id, productId: input.productId },
        {
          ticketId: ticket.id,
          productId: input.productId,
          ownerTeamId: input.ownerTeamId,
          statusId: input.statusId,
          workflowVersion: input.workflowVersion,
          priority,
          source: input.source,
          contactId: input.contactId,
          topicId,
          messageId: input.firstMessageId,
          originKind: origin === null ? null : origin.kind,
          originTicketId: origin === null ? null : origin.ticketId,
          originMessageId: origin?.kind === TicketOriginKind.SPLIT ? origin.messageId : null,
          ...(origin?.kind === TicketOriginKind.SPLIT && input.originProductId !== undefined && input.originProductId !== input.productId ? { originProductId: input.originProductId } : {}),
          // ADR-0116 §8: by id, and only for a ticket that entered through a group; never the label, which an administrator wrote.
          ...(groupId === null ? {} : { groupId, aliasId }),
        },
        ctx,
      ),
    );
    if (bulletinId !== null) ticket.recordBulletinChange(input.productId, null, ctx); // every link is told by its own event, the one a ticket is born with too
    return Ok(ticket);
  }

  /**
   * ADR-0095 §4, §8: the ticket a move opens in the destination for the case of `from`. Like a split's, it is a new ticket of the destination (its number, owner,
   * default NEW status, current workflow version, no assignee, no tags), with the origin `MOVE`; unlike a split's, it carries the case over: the same contact,
   * company and customer snapshot, the same source (an e-mail ticket is still answered by e-mail), the priority (fixed, not the product's), the subject the
   * help desk works with and the one it was opened with, the excerpt, and the group, alias and label it entered through (ADR-0116 §13). Never the topic of the origin (another product's catalog) nor its external id (the key
   * of intake stays the origin's). It stays linked to the bulletin of the origin, which may bring tickets of several products (ADR-0173 §5). It starts with
   * `messageCount` messages, created now, and no first response: a copied reply is no delivery (golden rule 4).
   * It records `ticket-opened`, `ticket-bulletin-changed` when the origin was linked to one, and then `ticket-moved-to-product`. Whether `from` may move, and the
   * copies themselves, are the use case's.
   */
  static openMovedFrom(from: Ticket, input: MovedTicketInput, ctx: DomainContext): Result<Ticket, InvalidTicketDataError> {
    const source = from.state;
    if (source.productId === null) return invalid('origin'); // a ticket in triage is classified, never moved
    if (input.productId === source.productId) return invalid('productId');
    if (!Number.isSafeInteger(input.messageCount) || input.messageCount < 1) return invalid('messageCount');
    if (!isCanonicalUuid(input.fromNoteId) || !isCanonicalUuid(input.toNoteId) || input.fromNoteId === input.toNoteId) return invalid('messageId');
    const opened = Ticket.open(
      {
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
        origin: { kind: TicketOriginKind.MOVE, ticketId: from.id },
        firstMessageBody: source.excerpt,
        // ADR-0116 §13: the case keeps the way it came in, even when the alias points to another product.
        groupId: source.groupId,
        aliasId: source.aliasId,
        aliasLabel: source.aliasLabel,
        systemContext: source.systemContext, // ADR-0118 §11: where the case was opened stays with it
        customFields: input.customFields ?? [], // ADR-0118 §11: the compatible values, part of the ticket as opened
        bulletinId: source.bulletinId,
        freezesAtEnd: source.freezesAtEnd === true,
      },
      ctx,
    );
    if (opened.isErr()) return opened;
    const ticket = opened.unwrap();
    ticket.state = { ...ticket.state, subject: source.subject, originalSubject: source.originalSubject, excerpt: source.excerpt, messageCount: input.messageCount };
    const payload = { fromTicketId: from.id, toTicketId: ticket.id, fromProductId: source.productId, toProductId: input.productId, fromNoteId: input.fromNoteId, toNoteId: input.toNoteId };
    ticket.record(eventOf(TICKET_MOVED_TO_PRODUCT, { type: 'Ticket', id: ticket.id, productId: input.productId }, payload, ctx));
    return Ok(ticket);
  }

  /**
   * A ticket in triage (ADR-0018): only e-mail lands here (ADR-0048 §3: the default mailbox, or recipients of several products); widget and API requests without
   * a product are refused, never triaged. It has the reserved `TRI` number for good, no product, no owner team and the system state `PENDING_TRIAGE`. Its only
   * possible origin is the ticket of an inactive product the e-mail answers (ADR-0115 §4), which it keeps once it is classified.
   */
  static openInTriage(input: OpenInTriageInput, ctx: DomainContext): Result<Ticket, InvalidTicketDataError> {
    if (!input.number.isTriage()) return invalid('number');
    if (input.source !== TicketSource.EMAIL) return invalid('source');
    if (!isCanonicalUuid(input.contactId)) return invalid('contactId');
    if (!isCanonicalUuid(input.firstMessageId)) return invalid('messageId');
    if (!isValidContact(input.contact)) return invalid('contact');
    const origin = cleanOrigin(input.origin ?? null);
    if (origin === undefined || (origin !== null && origin.kind !== TicketOriginKind.INACTIVE_PRODUCT_REPLY)) return invalid('origin');
    const { displayName, email, companyId } = input.contact;
    let subject: string | null = null;
    if (input.subject !== undefined && input.subject !== null) {
      const cleaned = cleanSubject(input.subject);
      if (cleaned === undefined) return invalid('subject');
      subject = cleaned;
    }
    const ticket = new Ticket({
      id: ctx.nextId(),
      version: 0,
      number: input.number.toString(),
      productId: null,
      ownerTeamId: null,
      assigneeId: null,
      state: { type: TicketStateType.PENDING_TRIAGE },
      priority: DEFAULT_PRIORITY,
      topicId: null,
      source: input.source,
      externalId: null,
      contactId: input.contactId,
      contact: { companyId, displayName, email },
      createdAt: ctx.now,
      firstResponseAt: null,
      lastMessageAt: ctx.now,
      statusChangedAt: ctx.now,
      retentionStartsAt: null, // a ticket opens in a NEW status or in triage: never resolved nor discarded
      solvedAt: null,
      messageCount: 1,
      origin,
      subject,
      originalSubject: subject,
      excerpt: excerptOf(input.firstMessageBody),
      sla: null,
      resolutionCycle: 0,
      satisfactionSurveySuppressed: false,
      tagIds: [],
      bulletinId: null,
      ...NO_ENTRY, // only a widget of a product group opens a ticket with an entry (ADR-0116 §8)
      systemContext: null, // e-mail has no system context (ADR-0118 §8)
      customFields: [], // nor custom field values: the sender cannot fill them (ADR-0118 §6)
      ...freezingAtEnd(input.contact.frozen === true),
    });
    ticket.record(
      eventOf(
        TICKET_OPENED,
        { type: 'Ticket', id: ticket.id, productId: null },
        { ticketId: ticket.id, productId: null, ownerTeamId: null, statusId: null, workflowVersion: null, priority: DEFAULT_PRIORITY, source: input.source, contactId: input.contactId, topicId: null, messageId: input.firstMessageId, originKind: origin === null ? null : origin.kind, originTicketId: origin === null ? null : origin.ticketId, originMessageId: null },
        ctx,
      ),
    );
    return Ok(ticket);
  }

  /**
   * A ticket brought from another help desk with its history (ADR-0078 §2): created at its own instant, in the status its source state maps to (by category,
   * golden rule 5), on the workflow version in force, with source `EMAIL` (its replies leave by e-mail), `importedFrom` and its namespaced source number as
   * `externalId`. It records `ticketing.ticket-imported` and
   * never `ticket-opened`, so nothing that reacts to a new ticket runs: no acknowledgement, no SLA clocks (§6: they are not retroactive), no Slack thread and no
   * notice. A ticket imported SOLVED or CLOSED starts the retention of its attachments at the import (§8), not at its historic date. It brings no escalation
   * (golden rule 6). Whether the product, team, status and assignee exist and fit is the use case's to check.
   */
  static import(input: ImportTicketInput, ctx: DomainContext): Result<Ticket, InvalidTicketDataError> {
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
    let subject: string | null = null;
    if (input.subject !== undefined && input.subject !== null) {
      const cleaned = cleanSubject(input.subject);
      if (cleaned === undefined) return invalid('subject');
      subject = cleaned;
    }
    if (!isCanonicalUuid(input.contactId)) return invalid('contactId');
    if (!isValidContact(input.contact)) return invalid('contact');
    if (!Number.isSafeInteger(input.messageCount) || input.messageCount < 1) return invalid('messageCount');
    const { createdAt, statusChangedAt, lastMessageAt } = input;
    if (!isPastInstant(createdAt, ctx.now)) return invalid('createdAt');
    if (!isPastInstant(statusChangedAt, ctx.now) || statusChangedAt < createdAt) return invalid('statusChangedAt');
    if (!isPastInstant(lastMessageAt, ctx.now) || lastMessageAt < createdAt) return invalid('lastMessageAt');

    const { statusId, statusCategory } = input.status;
    const state: TicketState = { type: TicketStateType.PRODUCT, statusId, statusCategory, workflowVersion: input.workflowVersion };
    const resolutionCycle = statusCategory === StatusCategory.SOLVED ? 1 : 0;
    const { displayName, email, companyId } = input.contact;
    const ticket = new Ticket({
      id: ctx.nextId(),
      version: 0,
      number: input.number.toString(),
      productId: input.productId,
      ownerTeamId: input.ownerTeamId,
      assigneeId,
      state,
      priority,
      topicId: null,
      source: TicketSource.EMAIL, // Zendesk answered by e-mail, and the source decides the channel of a reply (§2): the contact's address is required
      externalId,
      importedFrom: input.importedFrom,
      contactId: input.contactId,
      contact: { companyId, displayName, email },
      createdAt: new Date(createdAt),
      firstResponseAt: null,
      lastMessageAt: new Date(lastMessageAt),
      statusChangedAt: new Date(statusChangedAt),
      retentionStartsAt: isResolved(state) ? ctx.now : null, // §8: the retention window counts from the import
      solvedAt: isSolved(state) ? new Date(statusChangedAt) : null, // the history: when the source says it entered the status
      messageCount: input.messageCount,
      origin: null,
      subject,
      originalSubject: subject,
      excerpt: excerptOf(input.firstMessageBody),
      sla: null,
      resolutionCycle,
      satisfactionSurveySuppressed: false,
      tagIds: [],
      bulletinId: null,
      ...NO_ENTRY, // only a widget of a product group opens a ticket with an entry (ADR-0116 §8)
      systemContext: null, // an import has no system context (ADR-0118 §8)
      customFields: [], // nor custom field values (ADR-0118 §6)
      ...(input.contact.frozen !== true ? {} : isResolved(state) ? { frozenAt: ctx.now } : freezingAtEnd(true)),
    });
    ticket.record(
      eventOf(
        TICKET_IMPORTED,
        { type: 'Ticket', id: ticket.id, productId: input.productId },
        {
          ticketId: ticket.id,
          number: ticket.number,
          productId: input.productId,
          ownerTeamId: input.ownerTeamId,
          statusId,
          statusCategory,
          workflowVersion: input.workflowVersion,
          contactId: input.contactId,
          assigneeId,
          importedFrom: input.importedFrom,
          externalId,
          ...(statusCategory === StatusCategory.SOLVED ? { resolutionCycle } : {}),
        },
        ctx,
      ),
    );
    return Ok(ticket);
  }

  static fromSnapshot(snapshot: TicketSnapshot): Ticket {
    return new Ticket(copy(snapshot));
  }

  /** ADR-0191 §4: the data of its person was erased, so only its figures are left. */
  get erased(): boolean {
    return this.state.erasedAt instanceof Date;
  }

  /** ADR-0191 §5: nobody uses it while it is. */
  get frozen(): boolean {
    return this.state.frozenAt instanceof Date;
  }

  /** ADR-0191 §5: what is opened from it repeats what it says, and is frozen when it ends too. */
  get freezesAtEnd(): boolean {
    return this.state.freezesAtEnd === true;
  }

  /** ADR-0116 §8: the group and the alias the ticket entered through, with the label it stored; `null` for a ticket that did not enter through a group. */
  get entry(): TicketEntry | null {
    const { groupId, aliasId, aliasLabel } = this.state;
    return groupId === null || aliasId === null || aliasLabel === null ? null : { groupId, aliasId, aliasLabel };
  }

  /** ADR-0118 §8: the page the ticket was opened from and the customer's technical data; `null` for a ticket without them. Agents only. */
  get systemContext(): SystemContext | null {
    return copySystemContext(this.state.systemContext);
  }

  /** ADR-0118 §3: the custom field values of the ticket, as a copy. */
  get customFields(): TicketCustomFieldValue[] {
    return copyCustomFieldValues(this.state.customFields);
  }

  /** ADR-0173 §5: the bulletin of Shirase the ticket is linked to, or `null`. */
  get bulletinId(): string | null {
    return this.state.bulletinId;
  }

  /** The help desk an imported ticket came from (ADR-0078 §2); `undefined` for every other ticket. */
  get importedFrom(): ImportSystem | undefined {
    return this.state.importedFrom;
  }

  /** Where the ticket came from (docs/03); `INTERNAL` for an internal request opened from another ticket (ADR-0110 §2). */
  get source(): TicketSource {
    return this.state.source;
  }

  /** `{PREFIX}-{sequence}`: for people, never a reference between aggregates. */
  get number(): string {
    return this.state.number;
  }

  get productId(): string | null {
    return this.state.productId;
  }

  get ownerTeamId(): string | null {
    return this.state.ownerTeamId;
  }

  get contactId(): string {
    return this.state.contactId;
  }

  /** The company in the snapshot of the customer (ADR-0041: it follows a link made from the ticket); `null` without one. Its SLA policy depends on it (ADR-0060). */
  get companyId(): string | null {
    return this.state.contact.companyId;
  }

  get assigneeId(): string | null {
    return this.state.assigneeId;
  }

  get ticketState(): TicketState {
    return { ...this.state.state };
  }

  /** The ticket this one continues or was split from (ADR-0035), as a copy; `null` for a ticket opened by a request of its own. */
  get origin(): TicketOrigin | null {
    return this.state.origin === null ? null : { ...this.state.origin };
  }

  /**
   * A new pass of the import over a ticket it brought before (ADR-0078 §2): the source's status (with its date of change), priority and subject, and the
   * comments it added since. The ticket stays on the workflow version it was pinned to. It records no event: the source changed, nobody here did, so nothing
   * that reacts to a change of status, priority or subject runs (no notice, no SLA, no Slack). The retention of its attachments follows the status as in any
   * move (§8). `false` when nothing changed. A CLOSED ticket is immutable and a discarded one takes nothing. Whether the ticket was answered here since (then
   * it is not refreshed at all) and whether the status is the product's are the use case's to check.
   */
  refreshImport(input: ImportRefreshInput, ctx: DomainContext): Result<boolean, InvalidTicketDataError | TicketNotModifiableError> {
    if (this.state.importedFrom === undefined) return invalid('importedFrom');
    const sealed = this.sealed;
    if (sealed !== undefined) return Err(new TicketNotModifiableError(sealed));
    const current = this.state.state;
    if (current.type === TicketStateType.DISCARDED) return Err(new TicketNotModifiableError('DISCARDED'));
    if (current.type !== TicketStateType.PRODUCT) return Err(new TicketNotModifiableError('PENDING_TRIAGE'));
    if (current.statusCategory === StatusCategory.CLOSED) return Err(new TicketNotModifiableError('CLOSED'));
    if (!isCanonicalUuid(input.status.statusId)) return invalid('statusId');
    if (!isStatusCategory(input.status.statusCategory)) return invalid('statusCategory');
    if (!isTicketPriority(input.priority)) return invalid('priority');
    let subject: string | null = null;
    if (input.subject !== null) {
      const cleaned = cleanSubject(input.subject);
      if (cleaned === undefined) return invalid('subject');
      subject = cleaned;
    }
    if (!Number.isSafeInteger(input.addedMessages) || input.addedMessages < 0) return invalid('messageCount');
    const { createdAt } = this.state;
    if (!isPastInstant(input.statusChangedAt, ctx.now) || input.statusChangedAt < createdAt) return invalid('statusChangedAt');
    if (!isPastInstant(input.lastMessageAt, ctx.now) || input.lastMessageAt < createdAt) return invalid('lastMessageAt');

    const moved = current.statusId !== input.status.statusId;
    if (!moved && input.priority === this.state.priority && subject === this.state.subject && input.addedMessages === 0) return Ok(false);
    let { state, statusChangedAt, retentionStartsAt, solvedAt, lastMessageAt } = this.state;
    if (moved) {
      state = { type: TicketStateType.PRODUCT, statusId: input.status.statusId, statusCategory: input.status.statusCategory, workflowVersion: current.workflowVersion };
      statusChangedAt = new Date(input.statusChangedAt);
      retentionStartsAt = isResolved(state) ? (isResolved(current) ? (retentionStartsAt ?? ctx.now) : ctx.now) : null;
      solvedAt = isSolved(state) ? (isSolved(current) ? (solvedAt ?? statusChangedAt) : statusChangedAt) : null;
    }
    if (input.lastMessageAt > lastMessageAt) lastMessageAt = new Date(input.lastMessageAt);
    this.state = { ...this.state, state, statusChangedAt, retentionStartsAt, solvedAt, lastMessageAt, priority: input.priority, subject, messageCount: this.state.messageCount + input.addedMessages };
    this.freezeIfEnded(ctx);
    return Ok(true);
  }

  /**
   * ADR-0072 §8 (decision D1): a stored body was rewritten because a file it named expired. The excerpt follows it when it came from that body, whichever message
   * that was; true when it changed. The search and `customerSubjectOf` read it, so the name must leave it too. No event: no fact of the ticket changed.
   */
  excerptFollows(before: string, after: string): boolean {
    const excerpt = excerptOf(after);
    if (this.state.excerpt !== excerptOf(before) || this.state.excerpt === excerpt) return false;
    this.state = { ...this.state, excerpt };
    return true;
  }

  /**
   * One more message, of either visibility, arrives (docs/03: `messageCount`, `lastMessageAt`). A CLOSED ticket is immutable
   * and a DISCARDED one takes nothing (ADR-0024). A SOLVED ticket does take it and stays SOLVED: moving it back to work is a
   * transition, which comes with the workflow evaluation of the next slice.
   *
   * `category` is the category of the ticket's status, read by the caller; a product ticket is always in a status, so asking
   * without one is a bug of the caller, not an outcome.
   */
  acceptMessage(category: StatusCategory | undefined, ctx: DomainContext): Result<void, TicketNotModifiableError> {
    const blocked = this.blockedBy(category);
    if (blocked !== undefined) return Err(new TicketNotModifiableError(blocked));
    this.state = { ...this.state, messageCount: this.state.messageCount + 1, lastMessageAt: ctx.now };
    return Ok(undefined);
  }

  /**
   * Whether the help desk may write to the customer now (ADR-0008): not on a CLOSED ticket (immutable), a DISCARDED one (ADR-0024) or one in triage, which
   * has no owner team yet (ADR-0018). It changes nothing: a reply that is only scheduled is no activity of the ticket; its effects come with `ReplyDelivered`.
   */
  ensureRepliable(category: StatusCategory | undefined): Result<void, TicketNotModifiableError> {
    if (this.state.state.type === TicketStateType.PENDING_TRIAGE) return Err(new TicketNotModifiableError('PENDING_TRIAGE'));
    const blocked = this.blockedBy(category);
    return blocked === undefined ? Ok(undefined) : Err(new TicketNotModifiableError(blocked));
  }

  /**
   * The effects of a reply that reached the customer (golden rule 4, run by the consumer of `ReplyDelivered`): the first response of the SLA, kept once
   * (ADR-0008: measured at the real delivery), one more message and the last activity, which never moves backwards. A CLOSED or DISCARDED ticket is not
   * touched (`false`): it is immutable, and the reply that left before it closed already says it all. No event: the reply announced its delivery.
   */
  replyDelivered(deliveredAt: Date, category: StatusCategory | undefined): boolean {
    if (this.state.state.type === TicketStateType.PENDING_TRIAGE || this.erased || this.endedBy(category) !== undefined) return false; // one that is frozen counts it: the customer has it
    const lastMessageAt = deliveredAt > this.state.lastMessageAt ? new Date(deliveredAt) : this.state.lastMessageAt;
    this.state = { ...this.state, firstResponseAt: this.state.firstResponseAt ?? new Date(deliveredAt), lastMessageAt, messageCount: this.state.messageCount + 1 };
    return true;
  }

  /**
   * Puts the agent on the ticket. Idempotent: the assignee it already has changes nothing and records nothing. Whether the agent is an active agent of the
   * ticket's product (ADR-0063 §3) is the use case's to check: agents live in another context.
   */
  assign(agentId: string, category: StatusCategory | undefined, ctx: DomainContext): Result<void, InvalidTicketDataError | TicketNotModifiableError> {
    if (!isCanonicalUuid(agentId)) return invalid('assigneeId');
    const blocked = this.blockedBy(category);
    if (blocked !== undefined) return Err(new TicketNotModifiableError(blocked));
    if (this.state.ownerTeamId === null || this.state.productId === null) return Err(new TicketNotModifiableError('PENDING_TRIAGE')); // nobody to be assigned from
    const from = this.state.assigneeId;
    if (from === agentId) return Ok(undefined);
    this.state = { ...this.state, assigneeId: agentId };
    this.record(
      eventOf(TICKET_ASSIGNED, { type: 'Ticket', id: this.id, productId: this.state.productId }, { ticketId: this.id, productId: this.state.productId, from, to: agentId }, ctx),
    );
    return Ok(undefined);
  }

  /**
   * Leaves the ticket without an assignee (ADR-0063 §3). The rules of `assign`: a CLOSED ticket is immutable and a DISCARDED one takes nothing. Idempotent: a
   * ticket without an assignee changes nothing and records nothing. The event names who had it, by id.
   * The system takes it from who left the organization even while it is frozen (ADR-0191 §5): it would come back with somebody who is not there.
   */
  unassign(category: StatusCategory | undefined, ctx: DomainContext): Result<void, TicketNotModifiableError> {
    const blocked = ctx.actor.type === 'SYSTEM' && !this.erased ? this.endedBy(category) : this.blockedBy(category);
    if (blocked !== undefined) return Err(new TicketNotModifiableError(blocked));
    const from = this.state.assigneeId;
    if (from === null || this.state.productId === null) return Ok(undefined); // a ticket in triage has no assignee
    this.state = { ...this.state, assigneeId: null };
    this.record(eventOf(TICKET_UNASSIGNED, { type: 'Ticket', id: this.id, productId: this.state.productId }, { ticketId: this.id, productId: this.state.productId, from }, ctx));
    return Ok(undefined);
  }

  /**
   * The help desk rewrites what the ticket is about, or clears it with `null` (ADR-0039). The new subject follows the rules of the one the creator sends (`cleanSubject`). A CLOSED
   * ticket is immutable and a DISCARDED one takes nothing, as for a message. Idempotent: the subject it already has changes nothing and records nothing. The event carries the
   * ticket and its product, never a word of the subject. Who may rewrite it is the use case's to decide.
   */
  changeSubject(raw: string | null, category: StatusCategory | undefined, ctx: DomainContext): Result<void, InvalidTicketDataError | TicketNotModifiableError> {
    let subject: string | null = null;
    if (raw !== null) {
      const cleaned = cleanSubject(raw);
      if (cleaned === undefined) return invalid('subject');
      subject = cleaned;
    }
    const blocked = this.blockedBy(category);
    if (blocked !== undefined) return Err(new TicketNotModifiableError(blocked));
    if (this.state.productId === null) return Err(new TicketNotModifiableError('PENDING_TRIAGE')); // nobody to tell it to
    if (this.state.subject === subject) return Ok(undefined);
    this.state = { ...this.state, subject };
    this.record(eventOf(TICKET_SUBJECT_CHANGED, { type: 'Ticket', id: this.id, productId: this.state.productId }, { ticketId: this.id, productId: this.state.productId }, ctx));
    return Ok(undefined);
  }

  /**
   * The help desk sets how urgent the ticket is (A7): one of the fixed priorities of ADR-0020. A CLOSED ticket is immutable and a DISCARDED one takes nothing, as for a subject, and a
   * ticket in triage has no product to tell. Idempotent: the priority it already has changes nothing and records nothing. The event carries both priorities (a closed set, not personal
   * data). The `priorityRank` the list sorts by is derived from the priority when the ticket is stored, so it cannot drift. Who may change it is the use case's to decide.
   */
  changePriority(raw: string, category: StatusCategory | undefined, ctx: DomainContext): Result<void, InvalidTicketDataError | TicketNotModifiableError> {
    if (!isTicketPriority(raw)) return invalid('priority');
    const blocked = this.blockedBy(category);
    if (blocked !== undefined) return Err(new TicketNotModifiableError(blocked));
    if (this.state.productId === null) return Err(new TicketNotModifiableError('PENDING_TRIAGE')); // nobody to tell it to
    const from = this.state.priority;
    if (from === raw) return Ok(undefined);
    this.state = { ...this.state, priority: raw };
    this.record(eventOf(TICKET_PRIORITY_CHANGED, { type: 'Ticket', id: this.id, productId: this.state.productId }, { ticketId: this.id, productId: this.state.productId, from, to: raw }, ctx));
    return Ok(undefined);
  }

  /**
   * The topic of the ticket (ADR-0042, docs/04 `ChangeTicketTopic`): any topic of the product's tree, a root or a subtopic. A ticket may open without a topic, but a change never takes
   * it out (product decision, 2026-10-09): anything that is not an id, `null` included, is invalid data. A CLOSED ticket is immutable and a
   * DISCARDED one takes nothing, as for the priority; a ticket in triage has no product to have topics. Idempotent: the topic it already has changes nothing and records nothing. The
   * event carries the two topics by id, never a name (golden rule 7). Whether the topic is an active one of the product, and who may change it, are the use case's.
   */
  changeTopic(topicId: string, category: StatusCategory | undefined, ctx: DomainContext): Result<void, InvalidTicketDataError | TicketNotModifiableError> {
    if (typeof topicId !== 'string' || !isCanonicalUuid(topicId)) return invalid('topicId');
    const blocked = this.blockedBy(category);
    if (blocked !== undefined) return Err(new TicketNotModifiableError(blocked));
    if (this.state.productId === null) return Err(new TicketNotModifiableError('PENDING_TRIAGE')); // no product, so no topics
    const from = this.state.topicId;
    if (from === topicId) return Ok(undefined);
    this.state = { ...this.state, topicId };
    this.record(eventOf(TICKET_TOPIC_CHANGED, { type: 'Ticket', id: this.id, productId: this.state.productId }, { ticketId: this.id, productId: this.state.productId, from, to: topicId }, ctx));
    return Ok(undefined);
  }

  /**
   * ADR-0118 §10, §6: whether the ticket takes a change of its custom field values. A CLOSED ticket is immutable and a DISCARDED one takes nothing, as for its topic;
   * a ticket in triage has no product, so no catalog. A SOLVED one does: resolving never asks for the fields, and an agent may still complete them.
   */
  mayChangeCustomFields(category: StatusCategory | undefined): Result<void, TicketNotModifiableError> {
    const blocked = this.blockedBy(category);
    if (blocked !== undefined) return Err(new TicketNotModifiableError(blocked));
    if (this.state.productId === null) return Err(new TicketNotModifiableError('PENDING_TRIAGE'));
    return Ok(undefined);
  }

  /**
   * ADR-0118 §3: the ticket keeps `values` (what `applyCustomFieldChanges` answered for the request) and records `ticket-custom-fields-changed` with every field whose
   * value entered, changed or left, by id and key with the value before and after; nothing for the values it already has. Answers the changes. The use case decides
   * who may and validates the values; it never changes the status, the clocks or the conversation (§10). `origin`: the customer answered through the link of a
   * request (ADR-0145 §7), which the event says because whoever has the e-mail may have used it.
   */
  changeCustomFields(values: readonly TicketCustomFieldValue[], category: StatusCategory | undefined, ctx: DomainContext, origin?: 'FIELD_REQUEST'): Result<CustomFieldChange[], TicketNotModifiableError> {
    const allowed = this.mayChangeCustomFields(category);
    if (allowed.isErr()) return allowed;
    const changes = customFieldChangesBetween(this.state.customFields, values);
    if (changes.length === 0) return Ok([]);
    const productId = this.state.productId as string; // checked by mayChangeCustomFields
    this.state = { ...this.state, customFields: copyCustomFieldValues(values) };
    this.record(eventOf(TICKET_CUSTOM_FIELDS_CHANGED, { type: 'Ticket', id: this.id, productId }, { ticketId: this.id, productId, changes: changes.map((c) => ({ ...c })), ...(origin === undefined ? {} : { origin }) }, ctx));
    return Ok(changes);
  }

  /**
   * The tags of the ticket (ADR-0091 §2): the ones to add enter after the ones it has, the ones to remove leave, so that two agents tagging at once never undo each other.
   * Tagging is not work: a CLOSED or discarded ticket takes it too, and it never reopens the ticket, moves its status or touches its clocks (product decision, 2026-10-29). A ticket
   * in triage has no product, so no catalog. Ids in their canonical form only, and a tag both added and removed is invalid data. Idempotent: a tag it has, one it does not have to
   * remove and repeated ids change nothing; a change that changes nothing records nothing. More than `MAX_TAGS_PER_TICKET` is refused whole. The event carries the tags by id
   * (golden rule 7). Whether an added tag is an active one of the product, and who may tag, are the use case's.
   */
  changeTags(change: TicketTagsChange, ctx: DomainContext): Result<TicketTagsChanged, InvalidTicketDataError | TicketNotModifiableError | TicketTagLimitReachedError> {
    const isIds = (ids: unknown): ids is readonly string[] => Array.isArray(ids) && ids.every((id) => typeof id === 'string' && isCanonicalUuid(id));
    if (!isIds(change.add) || !isIds(change.remove)) return invalid('tagIds');
    const [add, remove] = [new Set(change.add), new Set(change.remove)];
    if ([...add].some((id) => remove.has(id))) return invalid('tagIds');
    const sealed = this.sealed;
    if (sealed !== undefined) return Err(new TicketNotModifiableError(sealed));
    const productId = this.state.productId;
    if (productId === null) return Err(new TicketNotModifiableError('PENDING_TRIAGE')); // no product, so no catalog
    const current = this.state.tagIds;
    const removed = current.filter((id) => remove.has(id));
    const added = [...add].filter((id) => !current.includes(id));
    if (added.length === 0 && removed.length === 0) return Ok({ added: [], removed: [] });
    const tagIds = [...current.filter((id) => !remove.has(id)), ...added];
    if (tagIds.length > MAX_TAGS_PER_TICKET) return Err(new TicketTagLimitReachedError(MAX_TAGS_PER_TICKET));
    this.state = { ...this.state, tagIds };
    this.record(eventOf(TICKET_TAGS_CHANGED, { type: 'Ticket', id: this.id, productId }, { ticketId: this.id, productId, added, removed }, ctx));
    return Ok({ added: [...added], removed: [...removed] });
  }

  /**
   * ADR-0173 §5: links the ticket to a bulletin of Shirase, in place of the one it had, or to none with `null`. A SOLVED ticket takes it (an incident is often written after its
   * first tickets), a CLOSED or DISCARDED one does not, and one in triage has no help desk to say so; a link is taken away from any of them. It moves no status, clock nor message:
   * a bulletin never answers, closes or changes a ticket. Idempotent: the link it already has changes nothing and records nothing. Whether the bulletin is published, and who may
   * link, are the use case's.
   */
  changeBulletin(bulletinId: string | null, category: StatusCategory | undefined, ctx: DomainContext): Result<void, InvalidTicketDataError | TicketNotModifiableError> {
    if (bulletinId !== null && (typeof bulletinId !== 'string' || !isCanonicalUuid(bulletinId))) return invalid('bulletinId');
    const previous = this.state.bulletinId;
    const productId = this.state.productId;
    if (bulletinId !== null) {
      const blocked = this.blockedBy(category);
      if (blocked !== undefined) return Err(new TicketNotModifiableError(blocked));
      if (productId === null) return Err(new TicketNotModifiableError('PENDING_TRIAGE'));
    }
    if (previous === bulletinId || productId === null) return Ok(undefined); // a ticket in triage has no link to take away
    this.state = { ...this.state, bulletinId };
    this.recordBulletinChange(productId, previous, ctx);
    return Ok(undefined);
  }

  private recordBulletinChange(productId: string, previousBulletinId: string | null, ctx: DomainContext): void {
    this.record(eventOf(TICKET_BULLETIN_CHANGED, { type: 'Ticket', id: this.id, productId }, { ticketId: this.id, productId, bulletinId: this.state.bulletinId, previousBulletinId }, ctx));
  }

  /**
   * The company in the ticket's snapshot of its customer follows a link made from a ticket (ADR-0041, which amends the snapshot rule of ADR-0034 for this one field): an admin linked the
   * customer to a company, or unlinked them with `null`. The name and the address in the snapshot stay as they were when the ticket was opened. A CLOSED ticket is immutable and a DISCARDED
   * one takes nothing, as for a message; a SOLVED one takes it (the admin acts from it and it can be reopened). A ticket in triage takes it too (ADR-0092 §2: a company
   * added by domain; its event has a null product), so the clocks it starts once triaged follow the company. Idempotent: the company it already has changes nothing and
   * records nothing. The event carries the two companies by id, never a name. Whether the actor may link, and the contact itself, are the use case's.
   */
  changeContactCompany(companyId: string | null, category: StatusCategory | undefined, ctx: DomainContext): Result<void, InvalidTicketDataError | TicketNotModifiableError> {
    if (companyId !== null && !isCanonicalUuid(companyId)) return invalid('companyId');
    const blocked = this.blockedBy(category);
    if (blocked !== undefined) return Err(new TicketNotModifiableError(blocked));
    const from = this.state.contact.companyId;
    if (from === companyId) return Ok(undefined);
    this.state = { ...this.state, contact: { ...this.state.contact, companyId } };
    this.record(eventOf(TICKET_COMPANY_CHANGED, { type: 'Ticket', id: this.id, productId: this.state.productId }, { ticketId: this.id, productId: this.state.productId, from, to: companyId }, ctx));
    return Ok(undefined);
  }

  /**
   * Moves the ticket to another status of its workflow (docs/03, docs/04). Whether it MAY move (the transition is in the version it
   * runs on, its conditions hold for the actor, its validators pass, the target is not archived) is the use case's to decide: the
   * workflow belongs to another context and the validators ask about other aggregates. What the ticket keeps is what must stay true
   * of itself: a CLOSED ticket is immutable (docs/03), a DISCARDED one or one in triage is in no workflow, the status is an id and
   * its category one of the fixed set. The version of the workflow it runs on does not change when it moves. Idempotent: the status
   * it is in changes nothing and records nothing.
   */
  transitionTo(move: StatusMove, ctx: DomainContext): Result<void, InvalidTicketDataError | TicketNotModifiableError> {
    return this.frozen && !this.erased ? Err(new TicketNotModifiableError('FROZEN')) : this.moveTo(move, ctx);
  }

  /** What the system moves follows its escalations and its workflow even while it is frozen: it says nothing of the person, and the ticket is right once it is not. */
  private moveTo(move: StatusMove, ctx: DomainContext): Result<void, InvalidTicketDataError | TicketNotModifiableError> {
    const placed = this.place();
    if (placed.isErr()) return placed;
    const current = placed.unwrap();
    if (!isCanonicalUuid(move.statusId)) return invalid('statusId');
    if (!isStatusCategory(move.statusCategory)) return invalid('statusCategory');
    if (current.statusId === move.statusId) return Ok(undefined);
    const productId = this.state.productId as string; // a product ticket always has one
    // ADR-0086 §1: only ENTERING SOLVED opens a resolution cycle (`enter` increments it, so it is at least 1); a move within SOLVED names none.
    const entersSolved = move.statusCategory === StatusCategory.SOLVED && current.statusCategory !== StatusCategory.SOLVED;
    this.enter({ type: TicketStateType.PRODUCT, statusId: move.statusId, statusCategory: move.statusCategory, workflowVersion: current.workflowVersion }, ctx);
    this.record(
      eventOf(
        TICKET_STATUS_CHANGED,
        { type: 'Ticket', id: this.id, productId },
        {
          ticketId: this.id,
          productId,
          fromStatusId: current.statusId,
          toStatusId: move.statusId,
          from: current.statusCategory,
          to: move.statusCategory,
          workflowVersion: current.workflowVersion,
          ...(entersSolved ? { resolutionCycle: this.state.resolutionCycle } : {}),
          ...(move.openDependencyTicketIds !== undefined && move.openDependencyTicketIds.length > 0 ? { openDependencyTicketIds: [...move.openDependencyTicketIds] } : {}),
        },
        ctx,
      ),
    );
    return Ok(undefined);
  }

  /**
   * ADR-0142 §1, §4: the ticket takes the version `toVersion` of its product's workflow (the use case chose it: the current one, which the workflow context
   * knows), and moves to `move` when its status has no way out in that version. The assignee, the owner team, the priority and the escalations stay. Only to a
   * HIGHER version: a ticket that already has `toVersion` or more answers `{ versionChanged: false }` and records nothing, so a pass can run again. A CLOSED ticket is
   * immutable, and a discarded one or one in triage is in no workflow (`TicketNotModifiableError`).
   *
   * The move is a transition of the SYSTEM (no edge, condition or validator of the workflow, like the reopening of ADR-0035), recorded as any other change of
   * status, and it carries the NEW version. Never into CLOSED, and into SOLVED only from SOLVED (a pass does not resolve tickets): both are the same refusal,
   * `statusCategory`. Whether a SOLVED destination may take the ticket (`NO_OPEN_ESCALATIONS`, golden rule 6) is the use case's, as for any move.
   */
  adoptWorkflowVersion(adoption: { readonly toVersion: number; readonly migrationId: string; readonly move?: StatusMove }, ctx: DomainContext): Result<{ readonly versionChanged: boolean; readonly statusChanged: boolean }, InvalidTicketDataError | TicketNotModifiableError> {
    const placed = this.place();
    if (placed.isErr()) return placed;
    const current = placed.unwrap();
    const { toVersion, migrationId, move } = adoption;
    if (!Number.isSafeInteger(toVersion) || toVersion < 1) return invalid('workflowVersion');
    if (!isCanonicalUuid(migrationId)) return invalid('migrationId');
    if (move !== undefined) {
      if (!isCanonicalUuid(move.statusId)) return invalid('statusId');
      if (!isStatusCategory(move.statusCategory) || move.statusCategory === StatusCategory.CLOSED) return invalid('statusCategory');
      if (move.statusCategory === StatusCategory.SOLVED && current.statusCategory !== StatusCategory.SOLVED) return invalid('statusCategory');
    }
    if (toVersion <= current.workflowVersion) return Ok({ versionChanged: false, statusChanged: false });
    const productId = this.state.productId as string; // a product ticket always has one
    // The version first, so that the status change below says the version the ticket has now.
    this.state = { ...this.state, state: { type: TicketStateType.PRODUCT, statusId: current.statusId, statusCategory: current.statusCategory, workflowVersion: toVersion } };
    this.record(eventOf(TICKET_WORKFLOW_VERSION_CHANGED, { type: 'Ticket', id: this.id, productId }, { ticketId: this.id, productId, from: current.workflowVersion, to: toVersion, migrationId }, ctx));
    if (move === undefined || move.statusId === current.statusId) return Ok({ versionChanged: true, statusChanged: false });
    this.moveTo(move, ctx).unwrap(); // a product ticket outside CLOSED, a valid id and category: the move cannot be refused
    return Ok({ versionChanged: true, statusChanged: true });
  }

  /** ADR-0086 §4: agents may mark a ticket so it never receives a satisfaction survey while the flag is on. */
  setSatisfactionSurveySuppressed(suppressed: boolean, category: StatusCategory | undefined, ctx: DomainContext): Result<void, InvalidTicketDataError | TicketNotModifiableError> {
    const blocked = this.blockedBy(category);
    if (blocked !== undefined) return Err(new TicketNotModifiableError(blocked));
    if (this.state.productId === null) return Err(new TicketNotModifiableError('PENDING_TRIAGE'));
    if (this.state.satisfactionSurveySuppressed === suppressed) return Ok(undefined);
    const productId = this.state.productId;
    this.state = { ...this.state, satisfactionSurveySuppressed: suppressed };
    this.record(eventOf(TICKET_SATISFACTION_SURVEY_SUPPRESSED, { type: 'Ticket', id: this.id, productId }, { ticketId: this.id, productId, suppressed }, ctx));
    return Ok(undefined);
  }

  /**
   * A customer wrote on a SOLVED ticket and it goes back to work (ADR-0035): to the OPEN category, in the status the use case chose (the one that
   * holds the REOPEN role of the product). It is a transition of the SYSTEM, so it does not follow an edge of the workflow and no condition or
   * validator applies; the use case gives it the context of that actor. The version of the workflow it runs on, the assignee and the owner team stay.
   * Only a SOLVED ticket reopens (a CLOSED one is immutable: it gets a follow-up instead, a DISCARDED one or one in triage is in no workflow), and
   * `messageId` is the customer message that caused it, which the event names and nothing of its text.
   */
  reopen(into: StatusMove, causedBy: { readonly messageId: string }, ctx: DomainContext): Result<void, InvalidTicketDataError | TicketNotModifiableError | TicketNotReopenableError> {
    const placed = this.placeInWorkflow();
    if (placed.isErr()) return placed;
    const current = placed.unwrap();
    if (current.statusCategory !== StatusCategory.SOLVED) return Err(new TicketNotReopenableError('NOT_SOLVED'));
    if (!isCanonicalUuid(into.statusId)) return invalid('statusId');
    if (into.statusCategory !== StatusCategory.OPEN) return invalid('statusCategory');
    if (!isCanonicalUuid(causedBy.messageId)) return invalid('messageId');
    const productId = this.state.productId as string; // a product ticket always has one
    this.enter({ type: TicketStateType.PRODUCT, statusId: into.statusId, statusCategory: StatusCategory.OPEN, workflowVersion: current.workflowVersion }, ctx);
    this.record(
      eventOf(
        TICKET_REOPENED,
        { type: 'Ticket', id: this.id, productId },
        {
          ticketId: this.id,
          productId,
          fromStatusId: current.statusId,
          toStatusId: into.statusId,
          from: StatusCategory.SOLVED,
          to: StatusCategory.OPEN,
          workflowVersion: current.workflowVersion,
          messageId: causedBy.messageId,
          resolutionCycle: this.state.resolutionCycle,
        },
        ctx,
      ),
    );
    return Ok(undefined);
  }

  /**
   * A reply reached the customer (P18, run on `ReplyDelivered`, golden rule 4): the ticket now waits for them, in the WAITING_CUSTOMER status the use
   * case chose. Only a ticket the help desk was working (NEW or OPEN) moves; one the agent parked elsewhere (ON_HOLD), already waiting, SOLVED, CLOSED,
   * DISCARDED or in triage stays where it is (`false`). Like the reopening, a transition of the SYSTEM: no edge, condition or validator of the workflow,
   * and the target can never be SOLVED (golden rule 6). Recorded as any other change of status.
   *
   * The effects run after the delivery (dispatcher lag, a redelivery, a retry), so the reply must still be the last word: a ticket whose customer wrote
   * after `deliveredAt` (`customerWroteSince`, read from the messages by the use case) or whose status changed after it stays where it is (`false`).
   * A change at the very instant of the delivery came first: the reply answered it.
   */
  awaitCustomer(into: StatusMove, delivery: { readonly deliveredAt: Date; readonly customerWroteSince: boolean }, ctx: DomainContext): Result<boolean, InvalidTicketDataError> {
    const newer = delivery.customerWroteSince || this.state.statusChangedAt > delivery.deliveredAt;
    return this.moveAsSystem(into, StatusCategory.WAITING_CUSTOMER, newer ? [] : [StatusCategory.NEW, StatusCategory.OPEN], ctx);
  }

  /**
   * The customer wrote on a ticket that waited for them (P18): it goes back to work, in the OPEN status the use case chose (the one with the REOPEN
   * role). Only from WAITING_CUSTOMER: a SOLVED ticket is reopened instead (`reopen`, ADR-0035) and a ticket the agent parked in ON_HOLD stays parked
   * (`false`). A transition of the SYSTEM, recorded as any other change of status.
   */
  resumeForCustomer(into: StatusMove, ctx: DomainContext): Result<boolean, InvalidTicketDataError> {
    return this.moveAsSystem(into, StatusCategory.OPEN, [StatusCategory.WAITING_CUSTOMER], ctx);
  }

  /**
   * The escalation window of the ticket opened or closed (ADR-0055 §5): it goes to the status the use case chose by its sync role (INTERNAL_REVIEW when the
   * window opens; PENDING_COMMUNICATION or REOPEN when it closes). A transition of the SYSTEM, like the reopening of ADR-0035: no edge, condition or validator
   * of the workflow, recorded as any other change of status. It never leads to SOLVED (golden rule 6) nor CLOSED. A ticket that is SOLVED, CLOSED, discarded
   * or in triage, or already in that status, stays where it is (`false`): none of them can be in an escalation window.
   */
  moveForEscalations(into: StatusMove, ctx: DomainContext): Result<boolean, InvalidTicketDataError> {
    if (!isCanonicalUuid(into.statusId)) return invalid('statusId');
    if (!isStatusCategory(into.statusCategory) || into.statusCategory === StatusCategory.SOLVED || into.statusCategory === StatusCategory.CLOSED) return invalid('statusCategory');
    const current = this.state.state;
    if (current.type !== TicketStateType.PRODUCT || current.statusCategory === StatusCategory.SOLVED || current.statusCategory === StatusCategory.CLOSED || current.statusId === into.statusId) return Ok(false);
    this.moveTo(into, ctx).unwrap(); // a product ticket outside CLOSED, a valid id and category: the move cannot be refused
    return Ok(true);
  }

  /** ADR-0125 §2: the escalation window the ticket tracks, `null` when none is. */
  get escalationWindow(): TicketEscalationWindow | null {
    return this.state.escalationWindow ?? null;
  }

  /**
   * ADR-0125 §2: the escalation window stays (or becomes) open, remembering whether an item of it ended resolved (`resolved`: the item that just closed did). Once
   * remembered it stays until the window closes. Ticketing's memory only: no event, and the status is the use case's (`moveForEscalations`).
   */
  keepEscalationWindowOpen(resolved: boolean): void {
    this.state = { ...this.state, escalationWindow: { anyResolved: (this.state.escalationWindow?.anyResolved ?? false) || resolved } };
  }

  /** ADR-0125 §2: the last item of the escalation window closed: nothing of it is remembered. */
  closeEscalationWindow(): void {
    this.state = { ...this.state, escalationWindow: null };
  }

  /**
   * ADR-0053 §4, ADR-0085 §1 («una derivación se creó»): the ticket went from no open escalation to at least one, opened by the escalation `windowKey`. Announced
   * once per window, whether or not the ticket moved, so that the rules of that event run once per window of each ticket. A ticket without a product has none.
   */
  openEscalationWindow(windowKey: string, ctx: DomainContext): void {
    if (!isCanonicalUuid(windowKey)) throw new Error('An escalation window is opened by an escalation id'); // the escalations context gives one: a bug of ours
    if (this.state.productId === null) return;
    const { productId } = this.state;
    this.record(eventOf(TICKET_ESCALATION_WINDOW_OPENED, { type: 'Ticket', id: this.id, productId }, { ticketId: this.id, productId, escalationId: windowKey }, ctx));
  }

  /**
   * Where the ticket is in its workflow: the status, its category and the version it runs on. A ticket that is not in one (DISCARDED,
   * or in triage) or that is CLOSED (immutable, docs/03) is not modifiable and answers why. The use case that moves a ticket asks it
   * first, because the workflow it evaluates is the one of this version and from this status.
   */
  placeInWorkflow(): Result<ProductPlace, TicketNotModifiableError> {
    return this.frozen && !this.erased ? Err(new TicketNotModifiableError('FROZEN')) : this.place();
  }

  private place(): Result<ProductPlace, TicketNotModifiableError> {
    if (this.erased) return Err(new TicketNotModifiableError('ERASED'));
    const current = this.state.state;
    if (current.type === TicketStateType.DISCARDED) return Err(new TicketNotModifiableError('DISCARDED'));
    if (current.type === TicketStateType.PENDING_TRIAGE) return Err(new TicketNotModifiableError('PENDING_TRIAGE'));
    if (current.statusCategory === StatusCategory.CLOSED) return Err(new TicketNotModifiableError('CLOSED'));
    return Ok({ statusId: current.statusId, statusCategory: current.statusCategory, workflowVersion: current.workflowVersion });
  }

  /**
   * Classifies a ticket in triage (ADR-0018, `TriageTicket`): it gets its product, the product's level-1 team as its owner for good (ADR-0025), and the product's
   * default NEW status on the CURRENT version of its workflow, all chosen by the use case (the product is another context's). Its `TRI-` number stays (the customer
   * may have seen it), and so do its priority, its messages and its creation instant: the SLA of the product counts from there, the time in triage included. The
   * event carries ids only. A ticket discarded from triage is out of the queue, and one that has a product already is not in triage.
   */
  triage(target: TriageTarget, ctx: DomainContext): Result<void, InvalidTicketDataError | TicketNotModifiableError | TicketNotInTriageError> {
    const current = this.state.state;
    if (current.type === TicketStateType.DISCARDED) return Err(new TicketNotModifiableError('DISCARDED'));
    if (current.type !== TicketStateType.PENDING_TRIAGE) return Err(new TicketNotInTriageError());
    if (this.frozen) return Err(new TicketNotModifiableError('FROZEN'));
    if (!isCanonicalUuid(target.productId)) return invalid('productId');
    if (!isCanonicalUuid(target.ownerTeamId)) return invalid('ownerTeamId');
    if (!isCanonicalUuid(target.statusId)) return invalid('statusId');
    if (!Number.isSafeInteger(target.workflowVersion) || target.workflowVersion < 1) return invalid('workflowVersion');
    const { productId, ownerTeamId, statusId, workflowVersion } = target;
    this.state = { ...this.state, productId, ownerTeamId };
    this.enter({ type: TicketStateType.PRODUCT, statusId, statusCategory: StatusCategory.NEW, workflowVersion }, ctx);
    this.record(eventOf(TICKET_TRIAGED, { type: 'Ticket', id: this.id, productId }, { ticketId: this.id, productId, ownerTeamId, statusId, workflowVersion }, ctx));
    return Ok(undefined);
  }

  /**
   * Takes the ticket out of every workflow, for a reason (ADR-0024). Allowed for a product ticket whose status is of category NEW:
   * the category, never the name of the status. That nobody has answered it publicly (and who may discard it) are not the ticket's
   * to know: they come from the messages and from the roles, so the use case checks them. It is never deleted: it keeps why, when
   * and where it was, and the customer is not told. A ticket in triage is discarded by the triage team (ADR-0018): it had no place in a
   * product, so it keeps `null` as the place it came from.
   */
  discard(reason: string, ctx: DomainContext): Result<void, InvalidTicketDataError | TicketNotDiscardableError> {
    if (!isDiscardRequestReason(reason)) return invalid('reason'); // MOVED is markMovedTo's alone (ADR-0095 §3)
    const current = this.state.state;
    if (current.type === TicketStateType.DISCARDED) return Err(new TicketNotDiscardableError('ALREADY_DISCARDED'));
    if (this.frozen) return Err(new TicketNotDiscardableError('FROZEN'));
    if (current.type === TicketStateType.PRODUCT && current.statusCategory !== StatusCategory.NEW) return Err(new TicketNotDiscardableError('NOT_NEW'));
    const previous = current.type === TicketStateType.PRODUCT ? { statusId: current.statusId, statusCategory: current.statusCategory, workflowVersion: current.workflowVersion } : null;
    const { productId } = this.state; // null for a ticket in triage
    this.enter({ type: TicketStateType.DISCARDED, reason, discardedAt: ctx.now, previous }, ctx);
    this.record(eventOf(TICKET_DISCARDED, { type: 'Ticket', id: this.id, productId }, { ticketId: this.id, productId, reason, previousStatusId: previous === null ? null : previous.statusId }, ctx));
    return Ok(undefined);
  }

  /**
   * ADR-0095 §2: whether the ticket is open work that can move to another product (a status of category NEW, OPEN, WAITING_CUSTOMER or ON_HOLD). It changes
   * nothing, so the use case asks it before it spends a number; `markMovedTo` asks it again.
   */
  movable(): Result<void, TicketNotMovableError> {
    if (this.frozen) return Err(new TicketNotMovableError('FROZEN'));
    const current = this.state.state;
    if (current.type === TicketStateType.PENDING_TRIAGE) return Err(new TicketNotMovableError('PENDING_TRIAGE'));
    if (current.type === TicketStateType.DISCARDED) return Err(new TicketNotMovableError('DISCARDED'));
    if (current.statusCategory === StatusCategory.SOLVED || current.statusCategory === StatusCategory.CLOSED) return Err(new TicketNotMovableError(current.statusCategory));
    return Ok(undefined);
  }

  /**
   * ADR-0095 §2, §3: the ticket was moved to another product, where `movedToTicketId` opened for the same case. It is discarded as `MOVED` from any status of
   * open work (category NEW, OPEN, WAITING_CUSTOMER or ON_HOLD: unlike a discard, a move loses nothing, the conversation goes on in the new ticket) and
   * remembers the new ticket, the one link from it to that one. Everything else is the usual discard: the same event, the place it was in, its number,
   * messages and assignee, and clocks that pause (ADR-0059 §4) once the use case keeps them. Who may move it, and whether it can (its escalations, its
   * pending replies, the destination), are the use case's to check.
   */
  markMovedTo(movedToTicketId: string, ctx: DomainContext): Result<void, InvalidTicketDataError | TicketNotMovableError> {
    const movable = this.movable();
    if (movable.isErr()) return movable;
    const current = this.state.state;
    if (current.type !== TicketStateType.PRODUCT) return Err(new TicketNotMovableError('DISCARDED')); // `movable` refused the others; narrows the type
    if (!isCanonicalUuid(movedToTicketId) || movedToTicketId === this.id) return invalid('movedToTicketId');
    const previous = { statusId: current.statusId, statusCategory: current.statusCategory, workflowVersion: current.workflowVersion };
    const productId = this.state.productId as string; // a ticket in a status is a product ticket
    this.enter({ type: TicketStateType.DISCARDED, reason: DiscardReason.MOVED, discardedAt: ctx.now, previous, movedToTicketId }, ctx);
    this.record(eventOf(TICKET_DISCARDED, { type: 'Ticket', id: this.id, productId }, { ticketId: this.id, productId, reason: DiscardReason.MOVED, previousStatusId: previous.statusId }, ctx));
    return Ok(undefined);
  }

  /**
   * Gives a discarded ticket back to the workflow, in the place it is given, within 30 days of the discard (ADR-0024: the window is
   * measured from the discard; exactly 30 days is still inside). The place is the status it had, or the product's default NEW status
   * when that one was archived since: which one is the use case's to say, because the catalog is another context's. It must be a
   * NEW status: a restored ticket is a ticket nobody has worked on. Nothing else changes: its number, its messages and its
   * creation instant (so the SLA still counts from the creation) stay.
   */
  restore(place: ProductPlace, ctx: DomainContext): Result<void, InvalidTicketDataError | TicketNotRestorableError> {
    const restorable = this.restorable(ctx);
    if (restorable.isErr()) return restorable;
    if (!isCanonicalUuid(place.statusId)) return invalid('statusId');
    if (place.statusCategory !== StatusCategory.NEW) return invalid('statusCategory');
    if (!Number.isSafeInteger(place.workflowVersion) || place.workflowVersion < 1) return invalid('workflowVersion');
    const productId = this.state.productId as string; // a discarded ticket was a product ticket
    this.enter({ type: TicketStateType.PRODUCT, statusId: place.statusId, statusCategory: place.statusCategory, workflowVersion: place.workflowVersion }, ctx);
    this.record(eventOf(TICKET_RESTORED, { type: 'Ticket', id: this.id, productId }, { ticketId: this.id, productId, statusId: place.statusId, workflowVersion: place.workflowVersion }, ctx));
    return Ok(undefined);
  }

  /**
   * Whether the ticket may be given back to the workflow at `ctx.now`: it is discarded and the 30 days of ADR-0024 have not passed. These are
   * facts of the ticket alone, so a use case asks them BEFORE it asks the products context where the ticket would go: an expired ticket is
   * expired, whatever its old status or its product have become. Answers where it was discarded from, which is what choosing the place needs.
   */
  restorable(ctx: DomainContext): Result<DiscardInfo & { readonly previous: ProductPlace }, TicketNotRestorableError> {
    const sealed = this.sealed;
    if (sealed !== undefined) return Err(new TicketNotRestorableError(sealed));
    const info = this.discardInfo();
    if (info === undefined) return Err(new TicketNotRestorableError('NOT_DISCARDED'));
    if (info.reason === DiscardReason.MOVED) return Err(new TicketNotRestorableError('MOVED')); // ADR-0095 §3: never two live tickets for one case
    if (info.previous === null) return Err(new TicketNotRestorableError('DISCARDED_FROM_TRIAGE')); // back to triage is ADR-0024's, and not built yet
    if (ctx.now.getTime() - info.discardedAt.getTime() > RESTORE_WINDOW_MS) return Err(new TicketNotRestorableError('WINDOW_EXPIRED'));
    return Ok({ ...info, previous: info.previous });
  }

  /** Why, when and from where the ticket was discarded, as a copy; `undefined` for a ticket that is not discarded. */
  discardInfo(): DiscardInfo | undefined {
    const current = this.state.state;
    if (current.type !== TicketStateType.DISCARDED) return undefined;
    return {
      reason: current.reason,
      discardedAt: new Date(current.discardedAt),
      previous: current.previous === null ? null : { ...current.previous },
      ...(current.movedToTicketId === undefined ? {} : { movedToTicketId: current.movedToTicketId }),
    };
  }

  /** The customer's SLA clocks (ADR-0058), as a copy; `null` when the ticket has none. */
  get slaClocks(): TicketSlaSnapshot | null {
    return copyTicketSla(this.state.sla);
  }

  /**
   * The ticket entered a product whose SLA is on (ADR-0058 §8: at its creation, or when it is classified out of triage): both clocks start (only the resolution
   * one when the product does not measure the first response, ADR-0135 §2), counting from the
   * creation of the ticket (ADR-0018: the time in triage counts) with the targets of its priority, and are brought in line with where the ticket is now.
   * Whether the product's SLA is on is the caller's to know. A ticket that has clocks already, or is not in a product's workflow, gets none (`false`): a
   * ticket created before its product's SLA was turned on never gets one, because the clocks only start when a ticket enters a product.
   */
  startSlaClocks(terms: TicketSlaTerms, ctx: DomainContext): boolean {
    if (this.state.sla !== null || this.state.state.type !== TicketStateType.PRODUCT) return false;
    const targets = terms.targets[this.state.priority];
    const from = this.state.createdAt;
    const calendar = clockCalendarOf(terms);
    this.state = {
      ...this.state,
      sla: {
        policyId: terms.policyId,
        pausedForCustomerReply: false,
        firstResponse: terms.measureFirstResponse ? startedClock(from, targets.firstResponseMinutes, calendar) : null, // ADR-0135 §2: a product that does not measure it gives the ticket none, ever
        resolution: startedClock(from, targets.resolutionMinutes, calendar),
        noticesSent: [],
        suspended: false,
        firstResponseSuspended: false,
        ...(terms.pauseOnHold ? { pauseOnHoldFollowed: true } : {}), // ADR-0168: absent reads as false
      },
    };
    this.keepSlaClocks(terms, ctx);
    return true;
  }

  /**
   * Brings the clocks in line with the ticket at `ctx.now` (ADR-0058 §3, §8; ADR-0059): the first response is met by the delivery of the first public reply
   * (`firstResponseAt`, golden rule 4) and is final; otherwise both clocks run, pause or stop as the category of the status and the marked reply say
   * (`slaGoalOf`), a discarded ticket pauses them (ADR-0059 §4), and a stopped resolution is met at the instant it stopped. Each clock keeps the target it
   * started with (ADR-0059 §2): a change of the product's targets never reaches it; only `recalculateSlaTargets` does. Every use case that changes what
   * the clocks depend on calls it before it saves the ticket, so they change in the ticket's own unit of work. Nothing for a ticket without clocks.
   */
  keepSlaClocks(terms: TicketSlaTerms, ctx: DomainContext): void {
    if (this.state.sla === null) return;
    const place = this.state.state;
    if (place.type === TicketStateType.PENDING_TRIAGE) return; // never had a product: no clock
    // ADR-0168: a ticket the walk passed by (solved, discarded) while the pause was turned off stops saying it follows it, so turning it on reaches it. The
    // other way is only for the walk, which gives the time on hold back.
    if (!terms.pauseOnHold && this.state.sla.pauseOnHoldFollowed === true) this.state = { ...this.state, sla: { ...this.state.sla, pauseOnHoldFollowed: false } };
    const { sla } = this.state;
    if (sla === null) return;
    const goal = place.type === TicketStateType.DISCARDED ? 'PAUSE' : slaGoalOf(place.statusCategory, terms.pauseOnHold, sla.pausedForCustomerReply);
    const calendar = clockCalendarOf(terms);

    let firstResponse = sla.firstResponse; // ADR-0135: no clock stays none (`firstResponseAt` is recorded by the reply, not by the clock); a suspended one keeps counting
    if (firstResponse !== null && firstResponse.metAt === null) {
      const answeredAt = this.state.firstResponseAt;
      firstResponse = answeredAt === null ? steerClock(firstResponse, goal, firstResponse.targetMinutes, ctx.now, calendar) : meetClock(firstResponse, answeredAt, calendar);
    }
    const resolution =
      goal !== 'STOP'
        ? steerClock(sla.resolution, goal, sla.resolution.targetMinutes, ctx.now, calendar)
        : sla.resolution.metAt === null
          ? meetClock(sla.resolution, ctx.now, calendar)
          : sla.resolution; // SOLVED already, now CLOSED: met when it was solved
    const kept = { ...sla, firstResponse, resolution };
    const noticesSent = rearmedNotices(kept, ctx.now, calendar);
    if (firstResponse !== sla.firstResponse || resolution !== sla.resolution || noticesSent.length !== sla.noticesSent.length) this.state = { ...this.state, sla: { ...kept, noticesSent } };
  }

  /**
   * ADR-0058 §8 (product decision of 2026-10-15): the product's SLA is on or off now. Off suspends the clocks (they keep counting, but are neither shown,
   * notified, sorted nor breached); on lifts it. `false` when nothing changes or the ticket has no clocks.
   */
  followSlaSwitch(enabled: boolean): boolean {
    const sla = this.state.sla;
    if (sla === null || sla.suspended === !enabled) return false;
    this.state = { ...this.state, sla: { ...sla, suspended: !enabled } };
    return true;
  }

  /**
   * ADR-0135 §3: the product measures the first response now, or stopped. Off suspends the first-response clock of the ticket (it keeps counting, but is
   * neither shown, notified, sorted nor breached), exactly like the suspension of the whole SLA; on lifts it. Independent of that one: the clock is live only when neither
   * applies. `false` when nothing changes, or the ticket has no first-response clock (it never had one: it entered the product while it was not measured).
   */
  followFirstResponseSwitch(measured: boolean): boolean {
    const sla = this.state.sla;
    if (sla === null || sla.firstResponse === null || sla.firstResponseSuspended === !measured) return false;
    this.state = { ...this.state, sla: { ...sla, firstResponseSuspended: !measured } };
    return true;
  }

  /**
   * ADR-0168: the product's `pauseOnHold` changed and this OPEN ticket does not follow it yet. The clocks are kept as usual, so an ON_HOLD ticket pauses or runs
   * again at once. Turned on, each clock not met and not stopped also keeps at most the business time the ticket spent in NEW and OPEN (`history`): the time on
   * hold is given back once, nothing is ever added, and a history that cannot be trusted gives nothing back (`CHANGED_NO_REFUND`). Turned off, nothing is taken
   * back. `HISTORY_LAGGING` changes nothing: try again. A solved, closed or discarded ticket, or one without clocks, is never touched.
   */
  followHoldPause(terms: TicketSlaTerms, history: SlaStatusHistory, ctx: DomainContext): HoldPauseOutcome {
    const sla = this.state.sla;
    const place = this.state.state;
    if (sla === null || place.type !== TicketStateType.PRODUCT || slaGoalOf(place.statusCategory, false, false) === 'STOP') return 'UNCHANGED';
    const followed = sla.pauseOnHoldFollowed === true;
    const calendar = clockCalendarOf(terms);
    let spent: number | null = null;
    let refundMissed = false;
    if (terms.pauseOnHold && !followed) {
      const subject = { createdAt: this.state.createdAt, statusChangedAt: this.state.statusChangedAt, statusCategory: place.statusCategory };
      const read = this.state.importedFrom === undefined ? newAndOpenMinutes(history, subject, ctx.now, calendar) : 'INCOMPLETE';
      if (read === 'LAGGING' && ctx.now.getTime() - this.state.statusChangedAt.getTime() < HISTORY_LAG_GRACE_MS) return 'HISTORY_LAGGING';
      if (typeof read === 'number') spent = read;
      else refundMissed = true;
    }
    if (followed !== terms.pauseOnHold) this.state = { ...this.state, sla: { ...sla, pauseOnHoldFollowed: terms.pauseOnHold } };
    this.keepSlaClocks(terms, ctx);
    if (spent !== null) this.capSlaClocks(spent, ctx.now, calendar);
    if (this.state.sla === sla) return 'UNCHANGED';
    return refundMissed ? 'CHANGED_NO_REFUND' : 'CHANGED';
  }

  /** ADR-0168: each clock keeps at most `cap` minutes, and the notices of the ones that got time back are armed again for where they stand now. */
  private capSlaClocks(cap: number, at: Date, calendar: ClockCalendar): void {
    const sla = this.state.sla;
    if (sla === null) return;
    const firstResponse = sla.firstResponse === null ? null : capClock(sla.firstResponse, cap, at, calendar);
    const resolution = capClock(sla.resolution, cap, at, calendar);
    if (firstResponse === sla.firstResponse && resolution === sla.resolution) return;
    const capped = { ...sla, firstResponse, resolution };
    // A paused clock keeps its notices whatever it counted; one that got time back is judged as if it ran from now.
    const asRunning = (clock: SlaClockSnapshot, before: SlaClockSnapshot | null): SlaClockSnapshot => (clock === before ? clock : { ...clock, state: 'RUNNING', since: at });
    const judged = { ...capped, firstResponse: firstResponse === null ? null : asRunning(firstResponse, sla.firstResponse), resolution: asRunning(resolution, sla.resolution) };
    this.state = { ...this.state, sla: { ...capped, noticesSent: rearmedNotices(judged, at, calendar) } };
  }

  /**
   * ADR-0059 §2: the priority changed, an explicit act of an agent: both clocks take the targets in force NOW for the new priority, counted from their start
   * (the elapsed time does not change), and keep them from then on. A clock already met (a first response, the resolution of a SOLVED ticket) keeps its target.
   * `terms` are those of the policy the ticket's company has now (ADR-0060), whose id the clocks keep. Then the clocks are kept as usual.
   */
  recalculateSlaTargets(terms: TicketSlaTerms, ctx: DomainContext): void {
    this.retargetSla(terms, false, ctx);
  }

  /**
   * ADR-0060 §5: the company of the ticket changed (ADR-0041), so its clocks take `terms`, the policy of the new company (the default one without company), for
   * the current priority, counted from their start, like a priority change. Unlike it, the stopped resolution of a SOLVED ticket takes the new target too
   * (§8.9: it resumes with it if the ticket is reopened); a met first response is final and keeps its target. Then the clocks are kept as usual.
   */
  retargetSlaForCompany(terms: TicketSlaTerms, ctx: DomainContext): void {
    this.retargetSla(terms, true, ctx);
  }

  private retargetSla(terms: TicketSlaTerms, stoppedResolutionToo: boolean, ctx: DomainContext): void {
    const sla = this.state.sla;
    if (sla === null) return;
    const targets = terms.targets[this.state.priority];
    const retarget = (clock: SlaClockSnapshot, targetMinutes: number, retargetMet: boolean): SlaClockSnapshot => {
      if (clock.metAt === null) return steerClock(clock, goalOfState(clock.state), targetMinutes, ctx.now, clockCalendarOf(terms));
      return retargetMet ? retargetStoppedClock(clock, targetMinutes, ctx.now) : clock;
    };
    const firstResponse = sla.firstResponse === null ? null : retarget(sla.firstResponse, targets.firstResponseMinutes, false); // ADR-0135: no clock, no target
    const resolution = retarget(sla.resolution, targets.resolutionMinutes, stoppedResolutionToo);
    this.state = { ...this.state, sla: { ...sla, policyId: terms.policyId, firstResponse, resolution } };
    this.keepSlaClocks(terms, ctx);
  }

  /**
   * ADR-0059 §3: the product's calendar changed, so every clock that has been running since before the change counts the time still to run with the new one:
   * the minutes it counted (with the calendar it replaced, until the change) are kept and its due instant is computed again from `ctx.now`. Paused and
   * stopped clocks have no due instant (they take the calendar in force when they run again). Idempotent: a clock rebased after the change is not touched
   * again, so it answers `false` and changes nothing the second time.
   */
  rescheduleSlaClocks(terms: TicketSlaTerms, ctx: DomainContext): boolean {
    const sla = this.state.sla;
    const changedAt = lastCalendarChangeOf(terms);
    if (sla === null || changedAt === null) return false;
    const calendar = clockCalendarOf(terms);
    const rebase = (clock: SlaClockSnapshot): SlaClockSnapshot => (clock.state === 'RUNNING' && clock.since < changedAt ? rebaseClock(clock, ctx.now, calendar) : clock);
    const firstResponse = sla.firstResponse === null ? null : rebase(sla.firstResponse);
    const resolution = rebase(sla.resolution);
    if (firstResponse === sla.firstResponse && resolution === sla.resolution) return false;
    this.state = { ...this.state, sla: { ...sla, firstResponse, resolution } };
    return true;
  }

  /**
   * ADR-0058 §3 (D11): a reply marked «Esperar respuesta del cliente» reached the customer while the ticket was escalated, so its clocks pause until the
   * customer writes or the escalation window closes; its status does not change. Whether it was escalated is the caller's to know (another context). `false`
   * for a ticket without clocks. The clocks follow on the next `keepSlaClocks`.
   */
  pauseSlaUntilCustomerWrites(): boolean {
    const sla = this.state.sla;
    if (sla === null) return false;
    if (!sla.pausedForCustomerReply) this.state = { ...this.state, sla: { ...sla, pausedForCustomerReply: true } };
    return true;
  }

  /** The customer wrote, or the escalation window closed (ADR-0058 §3): the pause of a marked reply ends. `false` when there was none. */
  endCustomerReplyPause(): boolean {
    const sla = this.state.sla;
    if (sla === null || !sla.pausedForCustomerReply) return false;
    this.state = { ...this.state, sla: { ...sla, pausedForCustomerReply: false } };
    return true;
  }

  /**
   * ADR-0058 §5: the scheduler says a notice of a clock is due. It is checked again against the clock as it is now, so a task that outlived a change does
   * nothing (`NONE`) or runs early (`NOT_DUE`). A due notice is kept on the ticket, so it is never repeated, and records `ticketing.sla-at-risk` or
   * `ticketing.sla-breached`, which the notifications context turns into notices, with the target of the clock in force when it was due (what the history
   * shows). An at-risk notice of a clock that already breached is only kept: the breach notice says more. Nobody is told of a frozen ticket (ADR-0191 §5).
   */
  noteSlaNotice(notice: SlaNotice, terms: TicketSlaTerms, ctx: DomainContext): SlaNoticeOutcome {
    if (this.frozen) return { outcome: 'NONE' };
    const sla = this.state.sla;
    const productId = this.state.productId;
    const calendar = clockCalendarOf(terms);
    const dueAt = slaNoticeInstantOf(sla, notice, calendar);
    const clock = sla === null ? null : liveSlaClockOf(sla, notice.clock); // ADR-0135: none for a missing or suspended clock
    if (sla === null || productId === null || dueAt === null || clock === null) return { outcome: 'NONE' };
    if (dueAt > ctx.now) return { outcome: 'NOT_DUE', dueAt };
    this.state = { ...this.state, sla: { ...sla, noticesSent: [...sla.noticesSent, slaNoticeKeyOf(notice)] } };
    if (notice.kind === SlaNoticeKind.AT_RISK && standingOf(clock, ctx.now, calendar) === SlaStanding.BREACHED) return { outcome: 'SUPPRESSED' };
    const type = notice.kind === SlaNoticeKind.AT_RISK ? SLA_AT_RISK : SLA_BREACHED;
    this.record(eventOf(type, { type: 'Ticket', id: this.id, productId }, { ticketId: this.id, productId, clock: notice.clock, targetMinutes: clock.targetMinutes }, ctx));
    return { outcome: 'SENT' };
  }

  toSnapshot(): TicketSnapshot {
    return copy({ ...this.state, version: this.version });
  }

  /**
   * The ticket enters `next` at `ctx.now`: every change of state goes through here, so its last change (`statusChangedAt`, P18) and the start of the retention of
   * its attachments (ADR-0072 §6) move with it. The retention starts when the ticket comes into the resolved group (SOLVED, CLOSED, discarded) from outside it,
   * stays when it moves inside the group, and clears when it leaves. A ticket stored in the group without a start (before ADR-0072's migration) starts now.
   * `solvedAt` (ADR-0107 §15) follows the same rule on the SOLVED category alone.
   */
  private enter(next: TicketState, ctx: DomainContext): void {
    const retentionStartsAt = isResolved(next) ? (isResolved(this.state.state) ? (this.state.retentionStartsAt ?? ctx.now) : ctx.now) : null;
    const solvedAt = isSolved(next) ? (isSolved(this.state.state) ? (this.state.solvedAt ?? ctx.now) : ctx.now) : null;
    let resolutionCycle = this.state.resolutionCycle;
    if (next.type === TicketStateType.PRODUCT && next.statusCategory === StatusCategory.SOLVED) {
      const prev = this.state.state;
      if (prev.type === TicketStateType.PRODUCT && prev.statusCategory !== StatusCategory.SOLVED) resolutionCycle += 1;
    }
    this.state = { ...this.state, state: next, statusChangedAt: ctx.now, retentionStartsAt, solvedAt, resolutionCycle };
    this.freezeIfEnded(ctx);
  }

  /** ADR-0191 §5: in the very change that ends it, so that nothing sees it in between. Whatever gives it another state calls it. */
  private freezeIfEnded(ctx: DomainContext): void {
    if (this.freezesAtEnd && isResolved(this.state.state)) this.state = { ...this.state, frozenAt: ctx.now, freezesAtEnd: false };
  }

  /** A move of the system into a status of category `to`, only from the categories `from`; any other ticket stays where it is (`false`). */
  private moveAsSystem(into: StatusMove, to: StatusCategory, from: readonly StatusCategory[], ctx: DomainContext): Result<boolean, InvalidTicketDataError> {
    if (!isCanonicalUuid(into.statusId)) return invalid('statusId');
    if (into.statusCategory !== to) return invalid('statusCategory');
    const current = this.state.state;
    if (current.type !== TicketStateType.PRODUCT || !from.includes(current.statusCategory) || current.statusId === into.statusId) return Ok(false);
    // A product ticket outside CLOSED, a valid id and category: the move cannot be refused, and it records `ticket-status-changed` like any other.
    this.moveTo(into, ctx).unwrap();
    return Ok(true);
  }

  /** Whether nobody may change it, whatever its status: the data of its person are gone, or nobody uses them (ADR-0191 §4, §5). */
  private get sealed(): 'ERASED' | 'FROZEN' | undefined {
    return this.erased ? 'ERASED' : this.frozen ? 'FROZEN' : undefined;
  }

  private blockedBy(category: StatusCategory | undefined): 'CLOSED' | 'DISCARDED' | 'ERASED' | 'FROZEN' | undefined {
    return this.sealed ?? this.endedBy(category);
  }

  /** The state or the status that takes no change. */
  private endedBy(category: StatusCategory | undefined): 'CLOSED' | 'DISCARDED' | undefined {
    const { type } = this.state.state;
    if (type === TicketStateType.DISCARDED) return 'DISCARDED';
    if (type === TicketStateType.PENDING_TRIAGE) return undefined; // no status, so no category
    if (category === undefined) throw new Error('A product ticket needs the category of its status');
    return category === StatusCategory.CLOSED ? 'CLOSED' : undefined;
  }
}

/** The goal that keeps a clock where it is: a retarget changes its target, never whether it runs. */
const goalOfState = (state: SlaClockState): SlaClockGoal => (state === 'RUNNING' ? 'RUN' : state === 'PAUSED' ? 'PAUSE' : 'STOP');

/** Whether a state belongs to the group whose attachments age (ADR-0072 §6): a SOLVED or CLOSED status, or the discard. */
const isResolved = (state: TicketState): boolean =>
  state.type === TicketStateType.DISCARDED || (state.type === TicketStateType.PRODUCT && (state.statusCategory === StatusCategory.SOLVED || state.statusCategory === StatusCategory.CLOSED));

/** Left out of every other ticket, which keeps its document as it was. */
const freezingAtEnd = (does: boolean): Pick<TicketSnapshot, 'freezesAtEnd'> => (does ? { freezesAtEnd: true } : {});

/** Whether a state is a status of the SOLVED category (ADR-0107 §15: `solvedAt`). */
const isSolved = (state: TicketState): boolean => state.type === TicketStateType.PRODUCT && state.statusCategory === StatusCategory.SOLVED;

function copyState(state: TicketState): TicketState {
  return state.type === TicketStateType.DISCARDED ? { ...state, discardedAt: new Date(state.discardedAt), previous: state.previous === null ? null : { ...state.previous } } : { ...state };
}

const copyInstant = (instant: Date | null): Date | null => (instant === null ? null : new Date(instant));

function copy(snapshot: TicketSnapshot): TicketSnapshot {
  return {
    ...snapshot,
    state: copyState(snapshot.state),
    contact: { ...snapshot.contact },
    origin: snapshot.origin === null ? null : { ...snapshot.origin },
    createdAt: new Date(snapshot.createdAt),
    firstResponseAt: snapshot.firstResponseAt === null ? null : new Date(snapshot.firstResponseAt),
    lastMessageAt: new Date(snapshot.lastMessageAt),
    statusChangedAt: new Date(snapshot.statusChangedAt),
    // A snapshot of before ADR-0072 has no field: no start known.
    retentionStartsAt: copyInstant(snapshot.retentionStartsAt ?? null),
    ...(snapshot.erasedAt instanceof Date ? { erasedAt: new Date(snapshot.erasedAt) } : {}),
    ...(snapshot.frozenAt instanceof Date ? { frozenAt: new Date(snapshot.frozenAt) } : {}),
    solvedAt: copyInstant(snapshot.solvedAt ?? null), // a snapshot of before ADR-0107 §15 has no field: none known
    sla: copyTicketSla(snapshot.sla ?? null),
    resolutionCycle: snapshot.resolutionCycle ?? 0,
    satisfactionSurveySuppressed: snapshot.satisfactionSurveySuppressed ?? false,
    tagIds: [...(snapshot.tagIds ?? [])], // a snapshot of before ADR-0091 has no tags
    bulletinId: snapshot.bulletinId ?? null, // a snapshot of before ADR-0173 has none
    // A snapshot of before ADR-0116 §8 has none: the ticket did not enter through a group.
    groupId: snapshot.groupId ?? null,
    aliasId: snapshot.aliasId ?? null,
    aliasLabel: snapshot.aliasLabel ?? null,
    systemContext: copySystemContext(snapshot.systemContext ?? null), // a snapshot of before ADR-0118 has none
    customFields: copyCustomFieldValues(snapshot.customFields ?? []), // nor custom field values
    // ADR-0125 §2: present only while a window is tracked, so a snapshot without one reads as before (the store writes `null` to close it).
    ...(snapshot.escalationWindow === undefined || snapshot.escalationWindow === null ? {} : { escalationWindow: { ...snapshot.escalationWindow } }),
  };
}

function copySystemContext(context: SystemContext | null): SystemContext | null {
  if (context === null) return null;
  return { ...context, sourcePage: context.sourcePage === null ? null : { ...context.sourcePage }, viewport: context.viewport === null ? null : { ...context.viewport } };
}
