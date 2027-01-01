import { z } from 'zod';
import { zendeskImportRunFailureReasonSchema } from './zendesk-import.js';

const id = z.uuid();
/** The fixed priorities (ADR-0020): not configurable per product, because SLA targets are set per priority (ADR-0019). */
const priority = z.enum(['LOW', 'NORMAL', 'HIGH', 'URGENT']);
/** Where a ticket came from (docs/03; `INTERNAL`: an internal request opened from another ticket, ADR-0110 §2). Slack is not an intake source: ADR-0033 is only a proposal. */
const source = z.enum(['WEB', 'EMAIL', 'API', 'INTERNAL']);

/** The categories of status (ADR-0002, golden rule 5): what an event says of a status, never its name. */
const statusCategory = z.enum(['NEW', 'OPEN', 'WAITING_CUSTOMER', 'ON_HOLD', 'SOLVED', 'CLOSED']);
/** Why a ticket was discarded (ADR-0024): a closed set, so that the audit trail can keep it. */
/** ADR-0024, and MOVED (ADR-0095 §3): the origin of a move to another product. The domain owns the set (a test fails when they diverge). */
const discardReason = z.enum(['SPAM', 'AUTOMATED', 'NOT_SUPPORT', 'MOVED']);
const workflowVersion = z.number().int().min(1);
/** Why a reply to the customer failed for good (ADR-0048 §9): a closed set, never an address or a provider message. */
const replyFailureReason = z.enum(['RECIPIENT_REJECTED', 'MESSAGE_REJECTED', 'RETRIES_EXHAUSTED', 'ATTACHMENTS_NOT_CLEARED', 'ATTACHMENTS_EXPIRED', 'MAILBOX_READ_ONLY', 'DATA_FROZEN']);
/**
 * Why a SENT reply bounced (ADR-0061 §6), derived from the class and subject of the report's `Status` (RFC 3463): a closed set. Never the free text of the
 * report (its `Diagnostic-Code` may carry the customer's address).
 */
export const bounceCodeSchema = z.enum(['UNKNOWN_RECIPIENT', 'MAILBOX_FULL', 'MAILBOX_UNAVAILABLE', 'REJECTED', 'OTHER']);
const bounceCode = bounceCodeSchema;
/** The two tickets of a dependency (ADR-0110 §3) and their products, by id only. */
const ticketDependency = z.strictObject({ originTicketId: id, originProductId: id, dependentTicketId: id, dependentProductId: id });
/** ADR-0154 §1: how the origin ticket of an internal request ended: it entered SOLVED, entered CLOSED, or was discarded. A closed set. */
export const originTicketEndStateSchema = z.enum(['SOLVED', 'CLOSED', 'DISCARDED']);
/** How a ticket was born from another one (ADR-0035): a closed set, so that the audit trail can keep it. */
/** ADR-0035, MOVE (ADR-0095 §4): a ticket opened by moving another one to this product, and INACTIVE_PRODUCT_REPLY (ADR-0115 §4): a triage ticket opened by
 * an e-mail answering a ticket of an inactive product. */
const originKind = z.enum(['FOLLOW_UP', 'SPLIT', 'MOVE', 'INACTIVE_PRODUCT_REPLY']);
/** ADR-0118 §3: a custom field value as a ticket keeps it: a TEXT (one line, up to 500 characters), a NUMBER, a DATE (`YYYY-MM-DD`), a CHECKBOX or a SELECT's option value. */
export const ticketCustomFieldScalarSchema = z.union([z.string().min(1).max(500), z.number(), z.boolean()]);
/**
 * ADR-0118 §2, Q8: any value a ticket keeps: a scalar, or for a MULTI_SELECT the chosen option values (a HOST option value is up to 100 characters, and a product
 * sends at most 200 options for a field).
 */
export const ticketCustomFieldDataSchema = z.union([ticketCustomFieldScalarSchema, z.array(z.string().min(1).max(100)).min(1).max(200)]);
/** The label snapshot of a SELECT option (an admin's text up to 60, a HOST option's up to 120), or one per chosen option of a MULTI_SELECT. */
export const ticketCustomFieldLabelSchema = z.union([z.string().min(1).max(120), z.array(z.string().min(1).max(120)).min(1).max(200)]);
/** A value with the label of its option(s) when it was saved. */
const customFieldSnapshotValue = z.strictObject({ value: ticketCustomFieldDataSchema, label: ticketCustomFieldLabelSchema.optional() });
/** ADR-0145 §7: the one place a change of custom field values is told to come from, the link of a request sent by e-mail. Absent for every other change. */
export const customFieldsChangeOriginSchema = z.literal('FIELD_REQUEST');
/** One field whose value entered, changed or left a ticket (ADR-0118 §3): by id and key, never by label. */
export const ticketCustomFieldChangeSchema = z.strictObject({ fieldId: id, key: z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,39}$/), from: customFieldSnapshotValue.nullable(), to: customFieldSnapshotValue.nullable() });
/** The two customer clocks of a ticket (ADR-0058 §1): a closed set. */
const slaClock = z.enum(['FIRST_RESPONSE', 'RESOLUTION']);
/** The target of a customer clock in business minutes, as the product set it for the ticket's priority: a whole number, never zero. */
const slaTargetMinutes = z.number().int().min(1);
/** The help desks a ticket can be imported from (ADR-0078 §1): a closed set. */
export const importSystemSchema = z.enum(['ZENDESK']);
const importSystem = importSystemSchema;
/** A Zendesk subdomain (ADR-0079 §2): one lowercase DNS label, the account at `https://<subdomain>.zendesk.com`. */
const zendeskSubdomain = z.string().regex(/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/);
/** Why a run of the Zendesk import failed (ADR-0079 §4): a closed set of codes. */
const zendeskImportRunFailureReason = zendeskImportRunFailureReasonSchema;
/** A count of a run (tickets or files): a whole number, zero or more. */
const count = z.number().int().min(0);
/**
 * The number an imported ticket had in its help desk (ADR-0078 §5: «Zendesk #12345»), as the views and the history tell it: the source's id without the namespace
 * of the stored key. A pattern, never free text.
 */
export const importedExternalNumberSchema = z.string().regex(/^[A-Za-z0-9._-]{1,192}$/);
/** A ticket number `{PREFIX}-{sequence}` (ADR-0018), as the panel shows it: a pattern, never free text. */
const ticketNumber = z.string().regex(/^[A-Z]{2,5}-[1-9][0-9]{0,14}$/);
/** The key of an imported ticket (ADR-0078 §2): the source's id, namespaced by its help desk, of letters, digits, dots, dashes and underscores only. */
const importedExternalId = z.string().regex(/^zendesk:[A-Za-z0-9._-]{1,192}$/);
/** ADR-0082 §1: the engines a ticket search runs on: MongoDB's text indexes or Atlas Search. */
const ticketSearchEngine = z.enum(['text', 'atlas']);

/**
 * Payload contract of the ticketing events (outbox, ADR-0021). Strict on purpose: a message body, a contact's name or
 * address, a ticket number and the sender's `externalId` are text somebody wrote, so a key that is not listed here makes the
 * outbox mapper refuse the event (golden rule 7). Events carry ids and the closed sets above; every key the audit trail
 * keeps (an id, `priority`, `source`, `visibility`, `from`, `to`) is bounded here, which the audit contract keys gate checks.
 */
export const ticketingEventSchemas = {
  /**
   * The first message of the ticket is `messageId`: it is not announced again as a customer message. A ticket opened in triage (ADR-0018, e-mail that names no
   * single product, ADR-0048 §3) has no product, owner team, status or workflow version yet: the four are null together.
   */
  'ticketing.ticket-opened': z.strictObject({
    ticketId: id,
    productId: id.nullable(),
    ownerTeamId: id.nullable(),
    statusId: id.nullable(),
    workflowVersion: z.number().int().min(1).nullable(),
    priority,
    source,
    contactId: id,
    topicId: id.nullable(),
    messageId: id,
    /**
     * Where the ticket came from when it was born from another one (ADR-0035), by id: a follow-up names the ticket it continues, a split that
     * ticket and the message. Flat keys, so that the audit trail keeps them (`originKind` is a closed set, the two others are ids). All null for
     * a ticket opened by a request of its own. Optional on the wire only so that an event written before ADR-0035 is still valid when it is read
     * to be dispatched: the model always writes the three.
     */
    originKind: originKind.nullable().optional(),
    originTicketId: id.nullable().optional(),
    originMessageId: id.nullable().optional(),
    /** ADR-0095 section 10: the product of the original, only for a split into ANOTHER product; absent for every other ticket. */
    originProductId: id.optional(),
    /**
     * ADR-0116 §8: the product group and the alias the ticket entered through, by id, both or neither. Never the alias label: it is text an administrator wrote.
     * Optional so that an event written before ADR-0116 is still valid; the model writes them only for a ticket that entered through a group.
     */
    groupId: id.nullable().optional(),
    aliasId: id.nullable().optional(),
  })
    .refine((event) => [event.ownerTeamId, event.statusId, event.workflowVersion].every((value) => (value === null) === (event.productId === null)), { message: 'A ticket in triage has none of product, team, status and version; any other has all four' })
    .refine((event) => ((event.groupId ?? null) === null) === ((event.aliasId ?? null) === null), { message: 'A ticket that entered through a group names the group and the alias; any other names neither' }),
  /**
   * `productId` is null for an e-mail of the customer on a ticket that is still in triage (ADR-0018, ADR-0048). `writtenByAgentId` (ADR-0110 §5): the agent who
   * wrote it as the requester of an internal request, by id; absent for every other requester message.
   */
  'ticketing.customer-message-added': z.strictObject({ ticketId: id, productId: id.nullable(), messageId: id, visibility: z.literal('PUBLIC'), writtenByAgentId: id.optional() }),
  /** `productId` is null for a note of the triage team on a ticket that has no product yet (ADR-0018). */
  'ticketing.internal-note-added': z.strictObject({ ticketId: id, productId: id.nullable(), messageId: id, visibility: z.literal('INTERNAL') }),
  /** `from` is the previous assignee, `null` when the ticket had none. Removing the assignee is `ticketing.ticket-unassigned`, so `to` is always an id. */
  'ticketing.ticket-assigned': z.strictObject({ ticketId: id, productId: id, from: id.nullable(), to: id }),
  /** ADR-0063 §3: the ticket was left without an assignee; `from` is who had it. */
  'ticketing.ticket-unassigned': z.strictObject({ ticketId: id, productId: id, from: id }),
  /**
   * A ticket moved along its workflow (docs/04, ADR-0027). The two statuses by id, and `from` and `to` are their CATEGORIES (the same
   * pair the audit trail keeps for any change of state): analytics and automations work on categories, never on names (golden rule 5).
   * `workflowVersion` is the version the ticket runs on, which does not change when it moves.
   */
  'ticketing.ticket-status-changed': z.strictObject({
    ticketId: id,
    productId: id,
    fromStatusId: id,
    toStatusId: id,
    from: statusCategory,
    to: statusCategory,
    workflowVersion,
    /** ADR-0086 §1: present only when the ticket ENTERS `SOLVED` (`from` is another category): the cycle that opened. */
    resolutionCycle: z.number().int().positive().optional(),
    /** ADR-0110 §3: present only when the move resolved the ticket (SOLVED or CLOSED) with open dependencies, after the explicit confirmation: the dependent tickets, by id. */
    openDependencyTicketIds: z.array(id).min(1).optional(),
  }),
  /** ADR-0086 §4: an agent marked the ticket to skip satisfaction surveys. */
  'ticketing.ticket-satisfaction-survey-suppressed': z.strictObject({ ticketId: id, productId: id, suppressed: z.boolean() }),
  /** The ticket left the workflow for the system state `DISCARDED` (ADR-0024): why, and the status it was in. The customer is not told. */
  /** A ticket discarded from triage by the triage team (ADR-0018) had no product and no status: both are null. */
  'ticketing.ticket-discarded': z.strictObject({ ticketId: id, productId: id.nullable(), reason: discardReason, previousStatusId: id.nullable() }),
  /**
   * ADR-0095 §8: the help desk moved a ticket to another product. The origin (`fromTicketId`, discarded as MOVED) and the ticket it became (`toTicketId`, opened
   * with the origin MOVE) with their products, and the internal notes of the reason in each (`fromNoteId`, `toNoteId`). Ids only: never the reason, a number or
   * anything of the customer. It is what the destination's rules react to (ADR-0095 §6) and what joins the two tickets in the audit trail and their histories.
   */
  'ticketing.ticket-moved-to-product': z.strictObject({ fromTicketId: id, toTicketId: id, fromProductId: id, toProductId: id, fromNoteId: id, toNoteId: id }),
  /** A discarded ticket went back to a status: the one it had, or the product's default `NEW` when that one was archived since. */
  'ticketing.ticket-restored': z.strictObject({ ticketId: id, productId: id, statusId: id, workflowVersion }),
  /**
   * ADR-0142 §6: a ticket took the version `to` of its product's workflow, which was `from` (always lower), in the pass `migrationId`. A status change the pass
   * makes is its own `ticketing.ticket-status-changed`, which carries the new version. Ids and numbers only (golden rule 7).
   */
  'ticketing.ticket-workflow-version-changed': z.strictObject({ ticketId: id, productId: id, from: workflowVersion, to: workflowVersion, migrationId: id }),
  /**
   * ADR-0142 §6: an administrator asked to pass the tickets of a product to the version `to` of its workflow. `fromStatusIds[i]` is the status a ticket leaves and
   * `toStatusIds[i]` the one it goes to (ids only, of the same length): what the audit trail keeps of the request.
   */
  'ticketing.ticket-migration-requested': z.strictObject({ migrationId: id, productId: id, to: workflowVersion, fromStatusIds: z.array(id).max(200), toStatusIds: z.array(id).max(200) }),
  /** ADR-0142 §5: the pass ended (`status`: all its tickets were read, or a newer version was published first) with how many tickets it passed. */
  'ticketing.ticket-migration-finished': z.strictObject({ migrationId: id, productId: id, to: workflowVersion, status: z.enum(['COMPLETED', 'SUPERSEDED']), count: z.number().int().min(0) }),
  /**
   * The help desk rewrote or cleared the subject of the ticket (ADR-0039). The subject is text a person typed, so the event names the ticket and its product and nothing of
   * it: not the new subject, not the old one, not even whether it was cleared.
   */
  'ticketing.ticket-subject-changed': z.strictObject({ ticketId: id, productId: id }),
  /** The help desk changed the priority of the ticket (A7). Both ends are the fixed set of ADR-0020: not personal data, so the audit trail keeps them. */
  /**
   * The company in the ticket's snapshot of its customer changed (ADR-0041): a PRODUCT_ADMIN linked or unlinked the customer from a ticket. `from` and `to` are companies by id, `null` for none.
   * Neither the name of the company nor anything of the customer travels.
   */
  /**
   * ADR-0078 §2: a ticket was brought from another help desk with its history. Its own event, never `ticket-opened`, so no handler of a new ticket reacts (no
   * acknowledgement, SLA, Slack thread or notice). The number and the namespaced source id are patterns, never text somebody wrote; no subject, name or address.
   */
  'ticketing.ticket-imported': z.strictObject({
    ticketId: id,
    number: ticketNumber,
    productId: id,
    ownerTeamId: id,
    statusId: id,
    statusCategory,
    workflowVersion,
    contactId: id,
    assigneeId: id.nullable(),
    importedFrom: importSystem,
    externalId: importedExternalId,
    /** ADR-0086 §1: present when imported in `SOLVED` (no `ticket-status-changed` is emitted). */
    resolutionCycle: z.number().int().positive().optional(),
  }),
  /** `productId` is null for a ticket in triage, which takes a company added by domain (ADR-0092 §2). */
  'ticketing.ticket-company-changed': z.strictObject({ ticketId: id, productId: id.nullable(), from: id.nullable(), to: id.nullable() }),
  'ticketing.ticket-priority-changed': z.strictObject({ ticketId: id, productId: id, from: priority, to: priority }),
  /**
   * ADR-0018: the triage team classified a ticket that had no product: the product, its level-1 team that owns the ticket from now on (ADR-0025), and the
   * default NEW status it starts in on the current version of the product's workflow. Ids only: never the number (the customer's `TRI-` reference).
   */
  'ticketing.ticket-triaged': z.strictObject({ ticketId: id, productId: id, ownerTeamId: id, statusId: id, workflowVersion }),
  /** The owner team changed the topic of the ticket (ADR-0042): any topic of the product's tree, by id; `from` is `null` for a ticket that had none, `to` is always a topic. No name of a topic travels. */
  'ticketing.ticket-topic-changed': z.strictObject({ ticketId: id, productId: id, from: id.nullable(), to: id }),
  /**
   * ADR-0173 §5: the ticket was linked to a bulletin of Shirase, by an agent or by its customer when they opened it, or no longer is: the bulletin it has now and the one it
   * had, by id. Never the title, nor for which companies the bulletin is.
   */
  'ticketing.ticket-bulletin-changed': z.strictObject({ ticketId: id, productId: id, bulletinId: id.nullable(), previousBulletinId: id.nullable() }),
  /**
   * Tags entered or left the ticket (ADR-0091 §2): the ones that entered and the ones that left, by id, each at most the 50 a ticket keeps. Never a name of a tag (§6): the
   * panel shows each with its current name. Recorded on a CLOSED or discarded ticket too: tagging is not work.
   */
  'ticketing.ticket-tags-changed': z.strictObject({ ticketId: id, productId: id, added: z.array(id).max(50), removed: z.array(id).max(50) }),
  /**
   * ADR-0118 §3: custom field values entered, changed or left the ticket, by an agent, the customer (§10) or a product backend: each field by id and key with its value
   * before and after (`null`: it had none, or has none now) and a SELECT's label snapshot. The values travel only to the ticket's history: they are text a person
   * wrote or chose, so no integration, notice or log reads them (golden rule 7), and `changes` is no key the audit trail keeps.
   */
  'ticketing.ticket-custom-fields-changed': z.strictObject({ ticketId: id, productId: id, changes: z.array(ticketCustomFieldChangeSchema).min(1).max(40), origin: customFieldsChangeOriginSchema.optional() }),
  /**
   * A customer message moved a SOLVED ticket to the OPEN category, as the system, outside the edges of its workflow (ADR-0035). The two statuses
   * by id (the target is the status that holds the REOPEN role), their categories, the workflow version the ticket runs on (which does not change)
   * and the customer message that caused it, by id: never a word of it. The actor of the event is `SYSTEM`; the message's own event has the customer.
   */
  'ticketing.ticket-reopened': z.strictObject({
    ticketId: id,
    productId: id,
    fromStatusId: id,
    toStatusId: id,
    from: z.literal('SOLVED'),
    to: z.literal('OPEN'),
    workflowVersion,
    messageId: id,
    /** ADR-0086 §1: the resolution cycle that reopen closes (for cancelling its scheduled survey). */
    resolutionCycle: z.number().int().min(0),
  }),
  /**
   * The delivery of an agent's reply to the customer (ADR-0008, ADR-0048 §9, golden rules 1 and 4), by ids. `reply-scheduled`: written, inside its undo window;
   * `reply-cancelled`: undone by its author; `reply-delivered`: it reached the customer channel, the ONE event every side effect of a reply follows (SLA first
   * response, notifications); `reply-failed`: it never will, with a reason of a closed set; `reply-resent`: a failed reply scheduled again. Never the body, the
   * signature, the sender name or an address.
   */
  'ticketing.reply-scheduled': z.strictObject({ ticketId: id, productId: id, messageId: id, visibility: z.literal('PUBLIC') }),
  'ticketing.reply-cancelled': z.strictObject({ ticketId: id, productId: id, messageId: id }),
  'ticketing.reply-delivered': z.strictObject({ ticketId: id, productId: id, messageId: id, authorId: id }),
  'ticketing.reply-failed': z.strictObject({ ticketId: id, productId: id, messageId: id, reason: replyFailureReason }),
  'ticketing.reply-resent': z.strictObject({ ticketId: id, productId: id, messageId: id }),
  /**
   * ADR-0061 §4: a reply that was SENT bounced, so it is FAILED with the reason `BOUNCED`. Its own event and not `reply-failed`, whose contract says there was
   * no `reply-delivered`: here there was, and its effects stay (§5). The author and the contact by id, for the notices and the contact's mark; `reason` is the
   * bounce code. Never the address that bounced nor a word of the report.
   */
  'ticketing.reply-bounced': z.strictObject({ ticketId: id, productId: id, messageId: id, authorId: id, contactId: id, reason: bounceCode }),
  /**
   * The three automatic notices of golden rule 1 reached the customer channel: the acknowledgement of a new e-mail ticket (ADR-0050 §5, the line of the
   * ticket's timeline), the notice to an e-mail on a ticket discarded as NOT_SUPPORT (ADR-0035 §3-4) and the notice that the ticket was escalated (ADR-0053 §5).
   * By ids: never the text, the subject, the address nor anything of the escalation (its team, reason or summary, golden rule 2).
   */
  'ticketing.acknowledgement-sent': z.strictObject({ ticketId: id, productId: id }),
  'ticketing.not-support-notice-sent': z.strictObject({ ticketId: id, productId: id }),
  'ticketing.escalation-notice-sent': z.strictObject({ ticketId: id, productId: id }),
  /** ADR-0085 §3: the notice of a rule of the product reached the customer channel, by the rule's id: never its template, its text or the address. */
  'ticketing.automation-notice-sent': z.strictObject({ ticketId: id, productId: id, ruleId: id }),
  /**
   * ADR-0058 §5: a customer clock of the ticket entered its last quarter (`sla-at-risk`) or reached its target (`sla-breached`), once per clock and kind in
   * the life of the ticket. The notices of the panel's bell follow them. Which clock, by a closed set: never the number, the subject or the customer.
   * `targetMinutes` is the target of the clock when the notice was due, in business minutes (what the ticket's history shows); absent on events recorded
   * before it travelled.
   */
  'ticketing.sla-at-risk': z.strictObject({ ticketId: id, productId: id, clock: slaClock, targetMinutes: slaTargetMinutes.optional() }),
  'ticketing.sla-breached': z.strictObject({ ticketId: id, productId: id, clock: slaClock, targetMinutes: slaTargetMinutes.optional() }),
  /**
   * ADR-0053 §4, ADR-0085 §1: the ticket went from no open escalation to at least one, recorded by the system in the unit of work of the escalation that
   * opened the window (`escalationId`). Once per window of each ticket: the event rules «una derivación se creó» run on it. Never the team, the reason or the
   * summary of the escalation (golden rule 2).
   */
  'ticketing.escalation-window-opened': z.strictObject({ ticketId: id, productId: id, escalationId: id }),
  /**
   * ADR-0072 §9: the retention of these files of the ticket ran out and their content and names were deleted, by the system. One event per ticket and run of
   * the expiry: the files by id, how many and their bytes, and the mode that ruled (`startsFrom`). Never a file name nor a SHA-256 (golden rule 7).
   */
  'ticketing.attachments-expired': z.strictObject({
    ticketId: id,
    attachmentIds: z.array(id).min(1),
    count: z.number().int().min(1),
    bytes: z.number().int().min(0),
    startsFrom: z.enum(['TICKET_RESOLVED', 'UPLOADED']),
  }),
  /**
   * ADR-0157 §6: an agent obtained a file of the ticket through an MCP client (`get_attachment`, the envelope's actor carries `viaMcpClient`): the file by id and
   * its name at that moment, as text an assistant reads (control characters already replaced). The name is text a person wrote, so it travels only to the
   * ticket's history, which only the agents read: no integration, notice or log reads it (golden rule 7), and `fileName` is no key the audit trail keeps.
   */
  'ticketing.attachment-obtained': z.strictObject({ ticketId: id, productId: id, attachmentId: id, fileName: z.string().min(1).max(255) }),
  /**
   * ADR-0141 §7: an agent changed who is in copy on an e-mail ticket (the agent is the envelope's actor): `addedCount` addresses entered the copy and `removedCount` left it
   * (a change that changes nothing records nothing, so one of the two is at least 1; at most the 50 a copy holds). HOW MANY only: the addresses never travel, because
   * the history is read by people who do not see them (ADR-0127 §3) and events go through the outbox (golden rule 7).
   */
  'ticketing.ticket-participants-changed': z
    .strictObject({ ticketId: id, productId: id, addedCount: z.number().int().min(0).max(50), removedCount: z.number().int().min(0).max(50) })
    .refine((change) => change.addedCount + change.removedCount > 0, { error: 'A change that changes nothing is not an event' }),
  /**
   * ADR-0076 §1, §7: two tickets of one product were related (or unrelated) without an escalation. `ticketId` is the ticket the action was taken from and
   * `relatedTicketId` the other one; the relation is symmetric. Ids only (golden rule 7): never a number, a subject or a customer. An unrelate by the system
   * (the owner help desk of a ticket changed) carries the SYSTEM actor in the envelope.
   */
  'ticketing.tickets-related': z.strictObject({ ticketId: id, relatedTicketId: id, productId: id }),
  'ticketing.tickets-unrelated': z.strictObject({ ticketId: id, relatedTicketId: id, productId: id }),
  /**
   * ADR-0110 §3, §7: an agent opened an internal request from the origin ticket (the agent is the envelope's actor), which opened the dependent ticket in another
   * product; then the dependent ticket was resolved (SOLVED, CLOSED or DISCARDED) or reopened, which closes or opens the dependency again. The two tickets and
   * their products by id: never a number, the subject, the description or anything of the origin ticket's customer (golden rule 7).
   */
  'ticketing.internal-request-opened': ticketDependency,
  'ticketing.ticket-dependency-resolved': ticketDependency,
  'ticketing.ticket-dependency-reopened': ticketDependency,
  /**
   * ADR-0154 §8: the origin ticket of an open internal request ended (`state`): it was solved, closed or discarded. `first` is true when the dependency remembered no
   * end before (the personal notice goes out only then, so a SOLVED then CLOSED origin notices once). `endedBy` is the actor that changed the origin ticket, by
   * kind and id (the rule history reads it; it is never notified): an automation's id is its rule's. Ids and enums only (golden rule 7).
   */
  'ticketing.origin-ticket-ended': ticketDependency.extend({
    state: originTicketEndStateSchema,
    first: z.boolean(),
    endedBy: z.strictObject({ type: z.enum(['AGENT', 'CONTACT', 'SERVICE', 'AUTOMATION', 'INTEGRATION', 'SYSTEM']), id: z.string().min(1) }),
  }),
  /** ADR-0154 §1: the origin ticket that had ended is open again (reopened or restored): the dependency forgets the end. The two tickets by id. */
  'ticketing.origin-ticket-reopened': ticketDependency,
  /**
   * ADR-0076 §4: an agent sent a common reply; its fan-out task writes one reply per ticket, and each reply records its own events. The record and the
   * product by id and how many tickets were chosen: never the text, a ticket or a customer (golden rule 7).
   */
  'ticketing.common-reply-requested': z.strictObject({ commonReplyId: id, productId: id, ticketCount: z.number().int().min(1).max(200) }),
  /**
   * ADR-0079 §8: a run of the Zendesk import was queued, from the panel (`startedBy: AGENT`, the administrator is the envelope's actor) or by the command
   * (`SYSTEM`). Whether it is a preview, whether it includes closed tickets, and whether it starts from a time or a saved cursor: never the cursor itself.
   */
  'ticketing.zendesk-import-run-started': z.strictObject({
    runId: id,
    dryRun: z.boolean(),
    includeClosed: z.boolean(),
    from: z.enum(['START_TIME', 'CURSOR']),
    startedBy: z.enum(['AGENT', 'SYSTEM']),
  }),
  /**
   * ADR-0079 §8: a run finished (`status`), with the code of why it failed (`reason`, a closed set, never a provider message) and its counters as totals.
   * Never a Zendesk id, a ticket number, a file name or anything of a customer (golden rule 7).
   */
  'ticketing.zendesk-import-run-finished': z.strictObject({
    runId: id,
    status: z.enum(['COMPLETED', 'FAILED', 'CANCELLED']),
    dryRun: z.boolean(),
    reason: zendeskImportRunFailureReason.nullable(),
    counters: z.strictObject({
      collected: count,
      imported: count,
      updated: count,
      skipped: count,
      rejected: count,
      leftOut: count,
      failed: count,
      wouldImport: count,
      wouldUpdate: count,
      attachmentsSkipped: count,
      sideConversations: count,
    }),
  }),
  /**
   * ADR-0079 §8: an administrator connected the organization's Zendesk account, or connected it again (the administrator is the envelope's actor), and it was
   * disconnected (its sealed token forgotten). The connection by id and the account's subdomain (a DNS label): never the token, the administrator's address or
   * the request budget.
   */
  'ticketing.zendesk-import-connected': z.strictObject({ connectionId: id, subdomain: zendeskSubdomain }),
  'ticketing.zendesk-import-disconnected': z.strictObject({ connectionId: id, subdomain: zendeskSubdomain }),
  /**
   * ADR-0079 §3, §8: an administrator saved the mapping of the import, in the editor or from the command's file (the administrator is the envelope's actor).
   * The setup by id and where it came from: never the mapping (it names a mailbox).
   */
  'ticketing.zendesk-import-setup-changed': z.strictObject({ setupId: id, source: z.enum(['EDITOR', 'FILE']) }),
  /** ADR-0079 §7, §8: the organization finished its migration (its token deleted, its mapping and runs read-only history). The setup by id only. */
  'ticketing.zendesk-import-finished': z.strictObject({ setupId: id }),
  /**
   * ADR-0082 §2: the organization administrator (the envelope's actor) changed the engine its agents search tickets with, from one to the other: `text`
   * (MongoDB text indexes) or `atlas` (Atlas Search). Engines only: no search, so never a text that was searched.
   */
  'ticketing.search-engine-chosen': z.strictObject({ from: ticketSearchEngine, to: ticketSearchEngine }),
} as const;
