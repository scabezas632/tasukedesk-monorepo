import { Schema } from 'mongoose';
import type { VersionedDoc } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';

export const TICKETS_COLLECTION = 'tickets';

/**
 * What identifies the requester is kept apart so that an erasure, asked for or by its period (ADR-0191 §4, §6), clears it in one
 * place: the `contact.pii` subdocument (name and address as they were when the ticket was opened). The company is an id and stays,
 * and so do the other ids. The `externalId` is whatever the sender chose and is NOT personal data of the contact by construction,
 * but a sender may put anything in it: it never reaches an event, a log line or a span. The subject and the excerpt of the first message (ADR-0039), the system
 * context (ADR-0118 §8) and the free text of the TEXT custom field values (ADR-0118 §3, any fill) are personal data too and live apart in the `pii` subdocument;
 * the structured values (options, numbers, dates, checkboxes) stay in `customFields`, where the filter and its index read them. Nothing personal lives anywhere
 * else in this document. A document of the layout before
 * migration 2026-11-21-001 (or one an older pod wrote) keeps the context and the texts outside `pii`: the repository reads both layouts.
 */
export interface TicketDoc extends VersionedDoc {
  /** ADR-0030: the tenant the ticket belongs to, stamped by the TenantScopedCollection. */
  tenantId: Binary;
  /** `{PREFIX}-{sequence}`: unique in its tenant (ADR-0018, ADR-0030 §5), and for people, so never a reference between aggregates. */
  number: string;
  /** Empty only while the ticket is in triage (ADR-0018). */
  productId: Binary | null;
  ownerTeamId: Binary | null;
  assigneeId: Binary | null;
  /** `PRODUCT`, `PENDING_TRIAGE` or `DISCARDED` (TicketStateType); the two ids below exist only for `PRODUCT`. */
  state: string;
  statusId: Binary | null;
  /** The category of `statusId`, kept next to it (it never changes): what listings filter by. Only for `PRODUCT`, like the two others. */
  statusCategory: string | null;
  workflowVersion: number | null;
  /**
   * Only for `DISCARDED` (ADR-0024), null otherwise: why and when it was discarded and the place it was in (what a restore needs), which is
   * where the three fields above went (`previous` null for a ticket discarded from triage, which had none). Not personal data: a reason from a closed set,
   * an instant and ids.
   */
  discard: {
    reason: string;
    discardedAt: Date;
    previous: { statusId: Binary; statusCategory: string; workflowVersion: number } | null;
    /** ADR-0095 §3, §5: the ticket a ticket discarded as MOVED became. Absent for every other discard, and on every discard stored before it. */
    movedToTicketId?: Binary | null;
  } | null;
  priority: string;
  /** `PRIORITY_RANK` of `priority` (URGENT 0 to LOW 3), kept next to it because the list sorts by it and a store cannot sort the words in that order. Derived, never chosen. */
  priorityRank: number;
  topicId: Binary | null;
  source: string;
  externalId: string | null;
  /** ADR-0078 §2: the help desk an imported ticket came from (`ZENDESK`), set once when it is imported. Absent for every other ticket. */
  importedFrom?: string;
  contactId: Binary;
  contact: {
    companyId: Binary | null;
    pii: { displayName: string; email: string };
  };
  createdAt: Date;
  firstResponseAt: Date | null;
  lastMessageAt: Date;
  /** When the ticket last entered its state (P18). Absent on a ticket stored before it existed: read as its creation. */
  statusChangedAt?: Date;
  /**
   * When the retention of the ticket's attachments started (ADR-0072 §6): null, never absent, while it is not SOLVED, CLOSED or discarded (an update that left the
   * field out would keep what the document had). Absent on a ticket stored before ADR-0072, read as none; its organization migration fills the resolved ones.
   */
  retentionStartsAt?: Date | null;
  /**
   * When the ticket last entered a SOLVED-category status (ADR-0107 §15): null, never absent, while it is not SOLVED (a reopening is an update that must clear it).
   * Absent on a ticket stored before it, read as none; its organization migration fills the SOLVED ones.
   */
  solvedAt?: Date | null;
  messageCount: number;
  /**
   * Where the ticket came from (ADR-0035): `FOLLOW_UP` (the ticket it continues) or `SPLIT` (that ticket and the message it copies; the message is
   * null for a follow-up). `null`, never absent, for a ticket opened by a request of its own. Ids and a closed word: nothing personal.
   */
  origin: { kind: string; ticketId: Binary; messageId: Binary | null } | null;
  /**
   * What the ticket is about (ADR-0039): the subject the creator sent or the help desk wrote, and an excerpt of the first customer message. PERSONAL DATA of the ticket, kept
   * apart from the rest so that an erasure clears it in one update, like `contact.pii`. `subject` is null, never absent, for a ticket without one (an update
   * that left the field out would keep what the document had). A ticket stored before ADR-0039 has no `pii` at all: that is no subject and no excerpt.
   */
  pii: {
    subject: string | null;
    originalSubject?: string | null;
    excerpt: string;
    /**
     * ADR-0118 §8: the system context, personal data (a page path or title may name a person, and the technical data narrow them down). Null for a ticket
     * without it, never absent once written by this layout: absent means a document of the layout before, whose context is the top-level `systemContext`.
     */
    systemContext?: SystemContextDoc | null;
    /** ADR-0118 §3: the text of each TEXT value (any fill), in the order of `customFields`, where its entry keeps the rest without `value` or `label`. */
    customFieldTexts?: CustomFieldTextDoc[];
  };
  /**
   * The customer's SLA clocks (ADR-0058): null, never absent, for a ticket without them; a ticket stored before ADR-0058 has no field, which is none. Business
   * minutes, instants and closed words: nothing personal. `dueAt` is null unless the clock runs, and it is what the inbox will sort and filter by (S5).
   */
  /** `noticesSent` is absent on a ticket stored before the SLA notices (ADR-0058 §5): none handled. */
  /** `policyId` (ADR-0060) is absent on a ticket stored before the SLA policies: no policy known. */
  sla?: { policyId?: Binary | null; pausedForCustomerReply: boolean; firstResponse?: SlaClockDoc | null; resolution: SlaClockDoc; noticesSent?: string[]; suspended?: boolean; firstResponseSuspended?: boolean; pauseOnHoldFollowed?: boolean } | null;
  /** ADR-0058 §4: the nearest due instant of a running clock, or `NO_SLA_DUE` (the `triage` order). Derived from `sla` on every save. */
  slaDueKey?: Date;
  /** ADR-0058 §4: when the ticket is or will be breached (`slaBreachAtOf`), `null` when no clock runs or waits (the «Vencidos» filter). Derived from `sla`. */
  slaBreachAt?: Date | null;
  /** ADR-0086 §1: resolution cycles entered; absent on older tickets → read as `0`. */
  resolutionCycle?: number;
  /** ADR-0086 §4: skip satisfaction surveys for this ticket; absent → `false`. */
  satisfactionSurveySuppressed?: boolean;
  /** ADR-0091 §2: the ids of the ticket's tags, in the order they were added; absent on a ticket stored before it → no tags. */
  tagIds?: Binary[];
  /** ADR-0173 §5: the bulletin of Shirase the ticket is linked to, or null; absent on a ticket stored before it → none. */
  bulletinId?: Binary | null;
  /**
   * ADR-0116 §8: the product group and the alias the ticket entered through, and the alias label it stored (configuration an administrator wrote, not personal
   * data, so not under `pii`). All three null for a ticket that entered otherwise; absent on a ticket stored before ADR-0116 → read as null, with no migration.
   */
  groupId?: Binary | null;
  aliasId?: Binary | null;
  aliasLabel?: string | null;
  /**
   * ADR-0118 §8: the layout before migration 2026-11-21-001 kept the system context here; it now lives in `pii.systemContext` and this is written null. Read only
   * when `pii` has no `systemContext` (a document not migrated yet, or one an older pod wrote); absent on a ticket stored before ADR-0118 → null. Never in an event.
   */
  systemContext?: SystemContextDoc | null;
  /**
   * ADR-0118 §3: the custom field values, one per field that has one: the field by id (BSON UUID) and key, the typed value and a SELECT's label snapshot. A TEXT
   * value keeps its entry here (its place, id, key, type, fill and trust) and its text under `pii.customFieldTexts`. Absent on a ticket stored before ADR-0118 →
   * read as none, with no migration. Never in an event's metadata, a log line or an integration (golden rule 7).
   */
  customFields?: CustomFieldValueDoc[];
  /** ADR-0125 §2: the escalation window ticketing tracks (flags only); absent on a ticket stored before it → read as none, with no migration. */
  escalationWindow?: { anyResolved: boolean } | null;
  /**
   * ADR-0091 §4: a READ field, outside the aggregate: the tags the ticket's company (`contact.companyId`) has in the ticket's product, for the inbox to show and filter.
   * No use case of the ticket writes it and the repository never names it (its `$set` leaves it as it is); `RefreshTicketCompanyTags` keeps it from the outbox. Absent → none.
   */
  companyTagIds?: Binary[];
  /** ADR-0091 §4: bumped by every write of `companyTagIds`, so that each one modifies the document even when the set is the same (`MongoTicketCompanyTagsStore`). */
  companyTagsRevision?: number;
  /**
   * ADR-0191 §4: when the data of its person was erased: its `pii`, its contact, its company and its fields are gone and its figures stay. Absent on every other ticket, with no
   * migration.
   */
  erasedAt?: Date | null;
  /** ADR-0191 §5: since when nobody uses it. Absent on every other ticket, with no migration. */
  frozenAt?: Date | null;
  /** ADR-0191 §5: it is frozen in the change that ends it. */
  freezesAtEnd?: boolean;
  /** The `externalId` of one that was imported and erased by its period (ADR-0191 §6): only so that the import does not bring it back. */
  erasedImport?: string;
}

/** One SLA clock of a ticket, as `SlaClockSnapshot` (ADR-0058). */
export interface SlaClockDoc {
  targetMinutes: number;
  elapsedMinutes: number;
  /** `RUNNING`, `PAUSED` or `STOPPED` (SlaClockState). */
  state: string;
  since: Date;
  dueAt: Date | null;
  breachedAt: Date | null;
  metAt: Date | null;
}

const OriginSchema = new Schema<NonNullable<TicketDoc['origin']>>(
  {
    kind: { type: String, required: true },
    ticketId: { type: Schema.Types.UUID, required: true },
    messageId: { type: Schema.Types.UUID, required: false, default: null },
  },
  { _id: false },
);

/** ADR-0118 §3: one stored custom field value of a ticket. */
export interface CustomFieldValueDoc {
  fieldId: Binary;
  key: string;
  /** ADR-0118 phase 3: the field's type and fill when the value was written, and a CONTEXT value's trust. Absent on a value stored before (see the mapper). */
  type?: string | null;
  fill?: string | null;
  trust?: string | null;
  /** Absent on a TEXT value of this layout: its text is under `pii.customFieldTexts`. */
  value?: string | number | boolean | string[];
  label?: string | string[] | null;
  /** ADR-0163 §8: the request whose link filled the value. Absent on every other one, the ones stored before it included (no migration). */
  fieldRequestId?: Binary | null;
}

/** ADR-0118 §3: the text of one TEXT value, under the ticket's `pii`, by the id of its field. */
export interface CustomFieldTextDoc {
  fieldId: Binary;
  value: string;
  label?: string | null;
}

const CustomFieldTextSchema = new Schema<CustomFieldTextDoc>(
  {
    fieldId: { type: Schema.Types.UUID, required: true },
    value: { type: String, required: true },
    label: { type: String, required: false, default: undefined },
  },
  { _id: false },
);

const CustomFieldValueSchema = new Schema<CustomFieldValueDoc>(
  {
    fieldId: { type: Schema.Types.UUID, required: true },
    key: { type: String, required: true },
    // Not required: a value stored before phase 3 has none of them (no migration).
    type: { type: String, required: false, default: undefined },
    fill: { type: String, required: false, default: undefined },
    trust: { type: String, required: false, default: undefined },
    // Mixed: a DATE is a string, a NUMBER a number, a CHECKBOX a boolean, a MULTI_SELECT a list of strings; Mongoose must not cast one into another. Absent on a
    // TEXT value, whose text is under `pii.customFieldTexts` (a TEXT value of the layout before 2026-11-21-001 still has it here).
    value: { type: Schema.Types.Mixed, required: false, default: undefined },
    // Mixed: one label for a SELECT, one per chosen option for a MULTI_SELECT.
    label: { type: Schema.Types.Mixed, required: false, default: undefined },
    fieldRequestId: { type: Schema.Types.UUID, required: false, default: undefined },
  },
  { _id: false },
);

/** ADR-0118 §8: the stored system context of a ticket. */
export interface SystemContextDoc {
  sourcePage: { url: string; title: string | null } | null;
  browser: string | null;
  os: string | null;
  viewport: { width: number; height: number } | null;
  language: string | null;
  widgetVersion: string | null;
}

const SourcePageSchema = new Schema<NonNullable<SystemContextDoc['sourcePage']>>(
  {
    url: { type: String, required: true },
    title: { type: String, required: false, default: null },
  },
  { _id: false },
);

const ViewportSchema = new Schema<NonNullable<SystemContextDoc['viewport']>>(
  {
    width: { type: Number, required: true },
    height: { type: Number, required: true },
  },
  { _id: false },
);

const SystemContextSchema = new Schema<SystemContextDoc>(
  {
    sourcePage: { type: SourcePageSchema, required: false, default: null },
    browser: { type: String, required: false, default: null },
    os: { type: String, required: false, default: null },
    viewport: { type: ViewportSchema, required: false, default: null },
    language: { type: String, required: false, default: null },
    widgetVersion: { type: String, required: false, default: null },
  },
  { _id: false },
);

const PiiSchema = new Schema<TicketDoc['contact']['pii']>(
  {
    displayName: { type: String, required: true },
    email: { type: String, required: true },
  },
  { _id: false },
);

const TicketPiiSchema = new Schema<TicketDoc['pii']>(
  {
    subject: { type: String, required: false, default: null },
    /** ADR-0043: the subject the ticket was opened with, never rewritten. Absent on a ticket stored before it: no original subject. */
    originalSubject: { type: String, required: false, default: null },
    excerpt: { type: String, required: true },
    // ADR-0118 §8, §3: not required, so that a document of the layout before (no such keys) still loads.
    systemContext: { type: SystemContextSchema, required: false, default: undefined },
    customFieldTexts: { type: [CustomFieldTextSchema], required: false, default: undefined },
  },
  { _id: false },
);
// Mongoose's own check treats '' as missing, but '' is a valid excerpt (a first message of blanks, one long grapheme, a ticket of before ADR-0039): only a non-string is missing.
(TicketPiiSchema.path('excerpt') as unknown as { checkRequired: (value: unknown) => boolean }).checkRequired = (value) => typeof value === 'string';

const DiscardSchema = new Schema<NonNullable<TicketDoc['discard']>>(
  {
    reason: { type: String, required: true },
    discardedAt: { type: Date, required: true },
    previous: {
      type: new Schema<NonNullable<TicketDoc['discard']>['previous']>(
        {
          statusId: { type: Schema.Types.UUID, required: true },
          statusCategory: { type: String, required: true },
          workflowVersion: { type: Number, required: true },
        },
        { _id: false },
      ),
      required: false, // null for a ticket discarded from triage (ADR-0018): it had no place in a product
      default: null,
    },
    movedToTicketId: { type: Schema.Types.UUID, required: false }, // ADR-0095 §3: only a MOVED discard has one; no default, so older discards stay as they are
  },
  { _id: false },
);

const SlaClockSchema = new Schema<SlaClockDoc>(
  {
    targetMinutes: { type: Number, required: true },
    elapsedMinutes: { type: Number, required: true },
    state: { type: String, required: true },
    since: { type: Date, required: true },
    dueAt: { type: Date, required: false, default: null },
    breachedAt: { type: Date, required: false, default: null },
    metAt: { type: Date, required: false, default: null },
  },
  { _id: false },
);

const SlaSchema = new Schema<NonNullable<TicketDoc['sla']>>(
  {
    policyId: { type: Schema.Types.UUID, required: false, default: null },
    pausedForCustomerReply: { type: Boolean, required: true },
    // ADR-0135 §5: `null` is a ticket without a first-response clock; a document stored before it always has one.
    firstResponse: { type: SlaClockSchema, required: false, default: null },
    resolution: { type: SlaClockSchema, required: true },
    noticesSent: { type: [String], required: false, default: undefined },
    suspended: { type: Boolean, required: false, default: false },
    firstResponseSuspended: { type: Boolean, required: false, default: false },
    pauseOnHoldFollowed: { type: Boolean, required: false, default: false },
  },
  { _id: false },
);

const ContactSchema = new Schema<TicketDoc['contact']>(
  {
    companyId: { type: Schema.Types.UUID, required: false, default: null },
    pii: { type: PiiSchema, required: true },
  },
  { _id: false },
);

export const TicketSchema = new Schema<TicketDoc>(
  {
    _id: { type: Schema.Types.UUID, required: true },
    version: { type: Number, required: true },
    tenantId: { type: Schema.Types.UUID, required: true },
    number: { type: String, required: true },
    productId: { type: Schema.Types.UUID, required: false, default: null },
    ownerTeamId: { type: Schema.Types.UUID, required: false, default: null },
    assigneeId: { type: Schema.Types.UUID, required: false, default: null },
    state: { type: String, required: true },
    statusId: { type: Schema.Types.UUID, required: false, default: null },
    statusCategory: { type: String, required: false, default: null },
    workflowVersion: { type: Number, required: false, default: null },
    discard: { type: DiscardSchema, required: false, default: null },
    priority: { type: String, required: true },
    priorityRank: { type: Number, required: true },
    topicId: { type: Schema.Types.UUID, required: false, default: null },
    source: { type: String, required: true },
    externalId: { type: String, required: false, default: null },
    importedFrom: { type: String, required: false, default: undefined },
    contactId: { type: Schema.Types.UUID, required: true },
    contact: { type: ContactSchema, required: true },
    createdAt: { type: Date, required: true },
    firstResponseAt: { type: Date, required: false, default: null },
    lastMessageAt: { type: Date, required: true },
    statusChangedAt: { type: Date, required: false },
    retentionStartsAt: { type: Date, required: false, default: null },
    solvedAt: { type: Date, required: false, default: null },
    messageCount: { type: Number, required: true },
    origin: { type: OriginSchema, required: false, default: null },
    pii: { type: TicketPiiSchema, required: false },
    sla: { type: SlaSchema, required: false, default: null },
    slaDueKey: { type: Date, required: false },
    slaBreachAt: { type: Date, required: false, default: null },
    resolutionCycle: { type: Number, required: false, default: 0 },
    satisfactionSurveySuppressed: { type: Boolean, required: false, default: false },
    tagIds: { type: [{ type: Schema.Types.UUID }], required: false, default: [] },
    bulletinId: { type: Schema.Types.UUID, required: false, default: null },
    groupId: { type: Schema.Types.UUID, required: false, default: null },
    aliasId: { type: Schema.Types.UUID, required: false, default: null },
    aliasLabel: { type: String, required: false, default: null },
    systemContext: { type: SystemContextSchema, required: false, default: null },
    customFields: { type: [CustomFieldValueSchema], required: false, default: undefined },
    escalationWindow: { type: new Schema({ anyResolved: { type: Boolean, required: true } }, { _id: false }), required: false, default: null },
    companyTagIds: { type: [{ type: Schema.Types.UUID }], required: false, default: undefined },
    companyTagsRevision: { type: Number, required: false },
    erasedAt: { type: Date, required: false },
    frozenAt: { type: Date, required: false },
    freezesAtEnd: { type: Boolean, required: false },
    erasedImport: { type: String, required: false },
  },
  { collection: TICKETS_COLLECTION, versionKey: false, timestamps: false },
);

// Every index starts with the tenant (ADR-0030): a ticket, its number and its keys belong to one tenant, and every query names it (the chokepoint adds it).
// A number is unique in its tenant for good, under concurrency too (ADR-0018, ADR-0030 §5): it comes from the tenant's counter, so a clash would be a bug and is a fault.
export const TICKET_NUMBER_INDEX_KEY = { tenantId: 1, number: 1 } as const;
TicketSchema.index(TICKET_NUMBER_INDEX_KEY, { unique: true });
// Idempotent intake: one ticket per product, source and external id (docs/04). PARTIAL, so tickets without an external id (the
// widget does not always send one) do not collide as `null` would, and the key is scoped to the product because two products'
// backends choose their ids independently. A ticket in triage has no product, and its key is (tenant, null, EMAIL, Message-ID).
export const TICKET_EXTERNAL_ID_INDEX_KEY = { tenantId: 1, productId: 1, source: 1, externalId: 1 } as const;
TicketSchema.index(TICKET_EXTERNAL_ID_INDEX_KEY, { unique: true, partialFilterExpression: { externalId: { $type: 'string' } } });
// ADR-0035: a ticket has at most one follow-up, and a message is split into at most one ticket. Two PARTIAL unique indexes, one per kind of origin, so
// that tickets without an origin (the vast majority) are not in them and a split and a follow-up of the same ticket do not collide. They are the only
// race-free check: two customer messages that open a follow-up of the same CLOSED ticket at once, or two agents that split the same message, cannot both
// succeed, and the loser reads the winner. They also serve the lookups of the chain (`findFollowUpOf`) and of a split (`findSplitOf`).
export const TICKET_FOLLOW_UP_INDEX_KEY = { tenantId: 1, 'origin.kind': 1, 'origin.ticketId': 1 } as const;
TicketSchema.index(TICKET_FOLLOW_UP_INDEX_KEY, { unique: true, partialFilterExpression: { 'origin.kind': 'FOLLOW_UP' } });
export const TICKET_SPLIT_INDEX_KEY = { tenantId: 1, 'origin.kind': 1, 'origin.ticketId': 1, 'origin.messageId': 1 } as const;
TicketSchema.index(TICKET_SPLIT_INDEX_KEY, { unique: true, partialFilterExpression: { 'origin.kind': 'SPLIT' } });
// ADR-0095 §9: a ticket is moved to another product at most once (it stays discarded as MOVED), so at most one ticket has it as its MOVE origin. Its own set of
// fields (no `origin.kind` key), so a refusal of this key is never mistaken for the follow-up's, whose fields are the same set with the kind.
export const TICKET_MOVE_INDEX_KEY = { tenantId: 1, 'origin.ticketId': 1 } as const;
TicketSchema.index(TICKET_MOVE_INDEX_KEY, { unique: true, partialFilterExpression: { 'origin.kind': 'MOVE' } });
// The list of tickets (docs/04 "Consultas"): the newest tickets of what an agent may see, in the order `(createdAt, _id)` descending, which no
// write changes. Every index starts with the tenant (the chokepoint adds it to every query, ADR-0030) and ends in that order so that the planner reads in order and stops at the limit instead of sorting what it found.
// By product (a supervisor's scope and the filter of a product), by owner team (an agent's scope, the queue of a team; ADR-0025: "los índices de
// tickets por equipo usan ownerTeamId", which also answers "does this team own tickets?" for ChangeTeamLevel), by assignee (the personal inbox and
// the queue nobody has taken) and by product and status category (the queues by category).
TicketSchema.index({ tenantId: 1, productId: 1, createdAt: -1, _id: -1 });
TicketSchema.index({ tenantId: 1, ownerTeamId: 1, createdAt: -1, _id: -1 });
TicketSchema.index({ tenantId: 1, assigneeId: 1, createdAt: -1, _id: -1 });
TicketSchema.index({ tenantId: 1, productId: 1, statusCategory: 1, createdAt: -1, _id: -1 });
// ADR-0064 §5: a column of the board is one status of one product, in each sort of the table: newest and oldest first (the same index read both ways), by priority and by
// triage. The product and the status lead as two equalities, then the order of the sort, so the planner reads the column in order and stops at the limit.
TicketSchema.index({ tenantId: 1, productId: 1, statusId: 1, createdAt: -1, _id: -1 });
TicketSchema.index({ tenantId: 1, productId: 1, statusId: 1, priorityRank: 1, createdAt: -1, _id: -1 });
TicketSchema.index({ tenantId: 1, productId: 1, statusId: 1, priorityRank: 1, slaDueKey: 1, lastMessageAt: 1, _id: 1 });
// The sort by priority (A5): URGENT first and the newest first within each, so the rank leads the order after the equality of the scope. The same three scopes as above (a
// supervisor's product, an agent's owner team, the personal inbox), and the rank also serves the filter by priority. A filter by topic gets its own, by product.
TicketSchema.index({ tenantId: 1, productId: 1, priorityRank: 1, createdAt: -1, _id: -1 });
TicketSchema.index({ tenantId: 1, ownerTeamId: 1, priorityRank: 1, createdAt: -1, _id: -1 });
TicketSchema.index({ tenantId: 1, assigneeId: 1, priorityRank: 1, createdAt: -1, _id: -1 });
TicketSchema.index({ tenantId: 1, productId: 1, topicId: 1, createdAt: -1, _id: -1 });
// The sort by triage (the inbox of the panel, ADR-0058 §4): URGENT first and, within each priority, the nearest due instant of a running SLA clock (`slaDueKey`, the latest instant
// when none runs), then the ticket that has waited longest (the oldest last activity), and the id, which makes the order total. The same three scopes as the sort by priority.
// Unlike the creation, the due key and the last activity change with the clocks and with every message, so those writes also move the ticket in these three indexes: the price
// of an inbox in the order people work it.
TicketSchema.index({ tenantId: 1, productId: 1, priorityRank: 1, slaDueKey: 1, lastMessageAt: 1, _id: 1 });
TicketSchema.index({ tenantId: 1, ownerTeamId: 1, priorityRank: 1, slaDueKey: 1, lastMessageAt: 1, _id: 1 });
TicketSchema.index({ tenantId: 1, assigneeId: 1, priorityRank: 1, slaDueKey: 1, lastMessageAt: 1, _id: 1 });
// ADR-0074 §1: the Home's «SLA at risk or breached» is the personal inbox nearest due first (`due`): the assignee, then the due key and the id, both ascending.
TicketSchema.index({ tenantId: 1, assigneeId: 1, slaDueKey: 1, _id: 1 });
// ADR-0161 §5, §9: the order by a column of the inbox. Each is led by the tenant and the product (the scope's equality) and then the value, so the planner reads the product in the
// order asked and stops at the limit; the ties of a value go on in the order of triage (the keys after the value, all ascending: the direction of a column never turns them around).
// A descending value with ascending ties is another order for the index, so each column has the two. `subject` has the `es` collation, strength 1 (letters only, no case, no
// accents), because a query is served by an index of its own collation only; the tickets without a subject sit in it as null and are read with an equality. `due` also serves
// the tickets without a running clock (`slaDueKey` equal to `NO_SLA_DUE`) in triage. Price: each is one more entry moved by a message (`lastMessageAt`) or a change of clocks.
export const TICKET_SUBJECT_COLLATION = { locale: 'es', strength: 1 } as const;
TicketSchema.index({ tenantId: 1, productId: 1, 'pii.subject': 1, priorityRank: 1, slaDueKey: 1, lastMessageAt: 1, _id: 1 }, { collation: TICKET_SUBJECT_COLLATION });
TicketSchema.index({ tenantId: 1, productId: 1, 'pii.subject': -1, priorityRank: 1, slaDueKey: 1, lastMessageAt: 1, _id: 1 }, { collation: TICKET_SUBJECT_COLLATION });
TicketSchema.index({ tenantId: 1, productId: 1, slaDueKey: 1, priorityRank: 1, lastMessageAt: 1, _id: 1 });
TicketSchema.index({ tenantId: 1, productId: 1, slaDueKey: -1, priorityRank: 1, lastMessageAt: 1, _id: 1 });
TicketSchema.index({ tenantId: 1, productId: 1, lastMessageAt: 1, priorityRank: 1, slaDueKey: 1, _id: 1 });
TicketSchema.index({ tenantId: 1, productId: 1, lastMessageAt: -1, priorityRank: 1, slaDueKey: 1, _id: 1 });
// «Vencidos» (ADR-0058 §4): the tickets breached by now are a range on `slaBreachAt` after the scope's equality. PARTIAL: only tickets with a clock that runs or waits are in it.
TicketSchema.index({ tenantId: 1, productId: 1, slaBreachAt: 1 }, { partialFilterExpression: { slaBreachAt: { $type: 'date' } } });
TicketSchema.index({ tenantId: 1, ownerTeamId: 1, slaBreachAt: 1 }, { partialFilterExpression: { slaBreachAt: { $type: 'date' } } });
// ADR-0128 §4: «solved between» is a range on `solvedAt` after the scope's equality, as the breached tickets above. PARTIAL: only the solved tickets carry a date. A range
// of creation needs none of its own: the indexes of the list already end in `createdAt`.
TicketSchema.index({ tenantId: 1, productId: 1, solvedAt: 1 }, { partialFilterExpression: { solvedAt: { $type: 'date' } } });
TicketSchema.index({ tenantId: 1, ownerTeamId: 1, solvedAt: 1 }, { partialFilterExpression: { solvedAt: { $type: 'date' } } });
// The triage queue (ADR-0018): a ticket in triage has no product, owner team or assignee, so no index above serves it. A PARTIAL index of its own holds only
// the tickets in PENDING_TRIAGE (a handful at any time), in the `triage` order of the inbox (URGENT first, then the oldest last activity), so a page reads in order.
TicketSchema.index({ tenantId: 1, priorityRank: 1, lastMessageAt: 1, _id: 1 }, { partialFilterExpression: { state: 'PENDING_TRIAGE' } });
// ADR-0072 §6, §7: the expiry of attachments walks, per organization, the tickets whose retention started before an instant, oldest first and then by id (a
// cursor): a range after the tenant, in the order of the walk. PARTIAL: only the tickets whose retention runs (SOLVED, CLOSED or discarded) are in it.
TicketSchema.index({ tenantId: 1, retentionStartsAt: 1, _id: 1 }, { partialFilterExpression: { retentionStartsAt: { $type: 'date' } } });
// ADR-0191 §6: the daily erasure by period walks the same dates of the tickets that still hold something of somebody. The ones erased stay out of its range: they are more every day.
TicketSchema.index({ tenantId: 1, erasedAt: 1, retentionStartsAt: 1, _id: 1 }, { partialFilterExpression: { retentionStartsAt: { $type: 'date' } } });
/** ADR-0191 §5: the tickets whose data are frozen, which no period touches. */
TicketSchema.index({ tenantId: 1, frozenAt: 1 }, { partialFilterExpression: { frozenAt: { $type: 'date' } } });
TicketSchema.index({ tenantId: 1, erasedImport: 1 }, { partialFilterExpression: { erasedImport: { $type: 'string' } } });
// ADR-0085 §1, §4: the hourly check of a rule by time walks, per product, the tickets that entered their current status before a cutoff, oldest first and then by
// id (a cursor): a range after the product's equality, in the order of the walk. The state and the category are read from the documents it reaches.
TicketSchema.index({ tenantId: 1, productId: 1, statusChangedAt: 1, _id: 1 });
// ADR-0142 §5, §8: the pass of tickets to the current workflow reads a product's tickets with a LOWER version, lowest version first and then by id, a page at a time
// (a range on the version, then the id after the cursor), and the preview counts them. Built on every location by the forward migration
// `2026-12-11-001-ticket-workflow-version-index` too (staging holds tickets): the same key and name, so either build is a no-op for the other.
export const TICKET_WORKFLOW_VERSION_INDEX_KEY = { tenantId: 1, productId: 1, workflowVersion: 1, _id: 1 } as const;
export const TICKET_WORKFLOW_VERSION_INDEX_NAME = 'ticket_workflow_version';
TicketSchema.index(TICKET_WORKFLOW_VERSION_INDEX_KEY, { name: TICKET_WORKFLOW_VERSION_INDEX_NAME });
// "My tickets" (ADR-0035 section 6): the customer's own tickets in the product of their token, in the same order. Both equalities come first, so the planner reads
// the customer's tickets in order and stops at the limit, never a scan of the product's tickets and never a sort.
TicketSchema.index({ tenantId: 1, contactId: 1, productId: 1, createdAt: -1, _id: -1 });
// ADR-0116 §9: «Mis consultas» of a group's widget reaches the contact's tickets of several products and the ones that entered through the group: the contact leads,
// then the order, so the planner reads the contact's tickets newest first and checks the product or the group on each (a customer has few tickets).
TicketSchema.index({ tenantId: 1, contactId: 1, createdAt: -1, _id: -1 });
// The history of a company (ADR-0032, updated): the tickets whose snapshot has the company, in every product the agent reaches, in the order of the list. The company leads, then the order,
// so the planner reads the company's tickets newest first (or oldest first, backwards) and stops at the limit; the visibility scope is checked on each document it reads, and a company is
// a few hundred tickets at most. The sorts by priority read the company's tickets and sort them (a selective set). The history of a customer uses the index above.
TicketSchema.index({ tenantId: 1, 'contact.companyId': 1, createdAt: -1, _id: -1 });
// ADR-0091 §4: the filters by tag of the ticket and by tag of its company (multikey: one entry per tag). They only take tickets away, never order them, so the planner may
// answer a rare tag through them (and sort what it found) or keep reading the scope's index in order and check the tags of each document.
TicketSchema.index({ tenantId: 1, tagIds: 1 });
// ADR-0173 §5: the tickets of a bulletin, of every product, in the order of the list; and how many they are. Partial: most tickets are linked to none.
TicketSchema.index({ tenantId: 1, bulletinId: 1, createdAt: -1, _id: -1 }, { partialFilterExpression: { bulletinId: { $type: 'binData' } } });
TicketSchema.index({ tenantId: 1, companyTagIds: 1 });
// ADR-0118 §10, §14: the inbox filter by custom field value (within one product): one `$elemMatch` per field on the field and its value, which this multikey index
// bounds (one entry per value, and per option of a MULTI_SELECT's list). It filters, never orders, like the tags. Built on every location by the forward migration
// `2026-11-20-001-ticket-custom-field-values-index` too (staging has tickets): the same key and name, so either build is a no-op for the other.
export const TICKET_CUSTOM_FIELD_VALUES_INDEX_KEY = { tenantId: 1, 'customFields.fieldId': 1, 'customFields.value': 1 } as const;
export const TICKET_CUSTOM_FIELD_VALUES_INDEX_NAME = 'ticket_custom_field_values';
TicketSchema.index(TICKET_CUSTOM_FIELD_VALUES_INDEX_KEY, { name: TICKET_CUSTOM_FIELD_VALUES_INDEX_NAME });
// ADR-0082 §1, §4, §6: the text search of the inbox (phase A: the number, the subject and the excerpt; phase C: the name of the contact, never its address),
// the `$text` engine and the fallback of Atlas Search, so it always exists. The tenant leads as an equality, which `$text` requires of the keys before the text
// part and the chokepoint always adds. Spanish words, stemmed, case and accents ignored (text index version 3), every field with the same weight. A collection
// holds ONE text index: a phase that searches another field rebuilds this one, and a database that still has the previous definition fails to build it at boot
// with IndexOptionsConflict (85) until that one is dropped (docs/14).
export const TICKET_TEXT_INDEX_NAME = 'ticket_text';
/** A field no ticket has: a `language` field a document might carry some day never switches its analyzer, nor fails its write with a language MongoDB does not know. */
export const TICKET_TEXT_INDEX_LANGUAGE_OVERRIDE = 'textIndexLanguageNeverSet';
TicketSchema.index(
  { tenantId: 1, number: 'text', 'pii.subject': 'text', 'pii.excerpt': 'text', 'contact.pii.displayName': 'text' },
  { name: TICKET_TEXT_INDEX_NAME, default_language: 'spanish', language_override: TICKET_TEXT_INDEX_LANGUAGE_OVERRIDE },
);
