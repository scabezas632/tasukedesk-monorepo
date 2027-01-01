import type { TicketSplit, TicketSplitsReader } from '../../application/ports/ticket-splits.reader.js';
import { AggregateWriter } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import { isDuplicateKeyOn } from '../../../shared/infrastructure/persistence/mongo-errors.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { Err, None, Some } from '../../../shared/kernel/result.js';
import type { Option, Result } from '../../../shared/kernel/result.js';
import { isStatusCategory, StatusCategory } from '../../../shared/kernel/status-category.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import { SLA_CLOCK_STATES } from '../../domain/sla-clock.js';
import type { SlaClockSnapshot, SlaClockState } from '../../domain/sla-clock.js';
import { Ticket, TICKET_TRIAGED } from '../../domain/ticket.js';
import { SLA_NOTICES, slaBreachAtOf, slaDueKeyOf, slaNoticeKeyOf } from '../../domain/ticket-sla.js';
import type { SlaNoticeKey, TicketSlaSnapshot } from '../../domain/ticket-sla.js';
import type { SystemContext } from '../../domain/system-context.js';
import type { TicketSnapshot } from '../../domain/ticket.js';
import type { AssignedTicketPosition, EnteredStatusQuery, ExternalTicketKey, RetentionStartedTicket, StatusEnteredTicket, TicketRepository, TicketsInStatus, WorkflowVersionPosition } from '../../domain/ticket.repository.js';
import { TicketAlreadyExistsError } from '../../domain/ticketing.errors.js';
import type { TicketOrigin, TicketPriority, TicketSource, TicketState } from '../../domain/ticket-vocabulary.js';
import { DiscardReason, isDiscardReason, isImportSystem, PRIORITY_RANK, TicketOriginKind, TicketStateType } from '../../domain/ticket-vocabulary.js';
import { TICKET_EXTERNAL_ID_INDEX_KEY, TICKET_FOLLOW_UP_INDEX_KEY, TICKET_MOVE_INDEX_KEY, TICKET_SPLIT_INDEX_KEY } from './ticket.schema.js';
import type { CustomFieldTextDoc, CustomFieldValueDoc, SlaClockDoc, SystemContextDoc, TicketDoc } from './ticket.schema.js';
import type { CustomFieldMergeDoc } from './custom-field-merge.schema.js';
import type { MessageDoc } from './message.schema.js';
import type { CustomFieldDefinitionType, CustomFieldValueFill, CustomFieldValueTrust, TicketCustomFieldValue } from '../../domain/ticket-custom-fields.js';

const optionalId = (binary: TicketDoc['productId']): string | null => (binary === null ? null : fromBinary(binary));
const optionalBinary = (id: string | null): TicketDoc['productId'] => (id === null ? null : toBinary(id));

function stateOf(doc: TicketDoc): TicketState {
  if (doc.state === TicketStateType.PRODUCT && doc.statusId !== null && doc.statusCategory !== null && isStatusCategory(doc.statusCategory) && doc.workflowVersion !== null) {
    return { type: TicketStateType.PRODUCT, statusId: fromBinary(doc.statusId), statusCategory: doc.statusCategory, workflowVersion: doc.workflowVersion };
  }
  if (doc.state === TicketStateType.PENDING_TRIAGE) return { type: TicketStateType.PENDING_TRIAGE };
  const discard = doc.discard ?? null; // a ticket of before a discard could be stored has no such field
  const previous = discard?.previous ?? null; // null: discarded from triage (ADR-0018), where it had no place
  const movedTo = discard?.movedToTicketId ?? null; // ADR-0095 §3: only a MOVED discard has one, and every one has it
  if (doc.state === TicketStateType.DISCARDED && discard !== null && isDiscardReason(discard.reason) && (previous === null || isStatusCategory(previous.statusCategory)) && (movedTo !== null) === (discard.reason === DiscardReason.MOVED)) {
    return {
      type: TicketStateType.DISCARDED,
      reason: discard.reason,
      discardedAt: discard.discardedAt,
      previous: previous === null ? null : { statusId: fromBinary(previous.statusId), statusCategory: previous.statusCategory as StatusCategory, workflowVersion: previous.workflowVersion },
      ...(movedTo === null ? {} : { movedToTicketId: fromBinary(movedTo) }),
    };
  }
  throw new Error(`The ticket ${fromBinary(doc._id)} is in a state that is not one of the model's: ${doc.state}`); // storage we did not write: a fault, never an outcome
}

/** A ticket stored before ADR-0035 has no `origin` field: that is no origin, not a fault. One that says something else than the model's kinds is storage we did not write. */
function originOf(doc: TicketDoc): TicketOrigin | null {
  const origin = doc.origin ?? null;
  if (origin === null) return null;
  if (origin.kind === TicketOriginKind.FOLLOW_UP) return { kind: TicketOriginKind.FOLLOW_UP, ticketId: fromBinary(origin.ticketId) };
  if (origin.kind === TicketOriginKind.SPLIT && origin.messageId !== null && origin.messageId !== undefined) return { kind: TicketOriginKind.SPLIT, ticketId: fromBinary(origin.ticketId), messageId: fromBinary(origin.messageId) };
  if (origin.kind === TicketOriginKind.MOVE) return { kind: TicketOriginKind.MOVE, ticketId: fromBinary(origin.ticketId) }; // ADR-0095 §4
  if (origin.kind === TicketOriginKind.INACTIVE_PRODUCT_REPLY) return { kind: TicketOriginKind.INACTIVE_PRODUCT_REPLY, ticketId: fromBinary(origin.ticketId) }; // ADR-0115 §4
  throw new Error(`The ticket ${fromBinary(doc._id)} has an origin that is not one of the model's: ${origin.kind}`);
}

function clockOf(doc: TicketDoc, clock: SlaClockDoc): SlaClockSnapshot {
  if (!SLA_CLOCK_STATES.includes(clock.state as SlaClockState)) throw new Error(`The ticket ${fromBinary(doc._id)} has an SLA clock in a state that is not one of the model's: ${clock.state}`);
  return { targetMinutes: clock.targetMinutes, elapsedMinutes: clock.elapsedMinutes, state: clock.state as SlaClockState, since: clock.since, dueAt: clock.dueAt ?? null, breachedAt: clock.breachedAt ?? null, metAt: clock.metAt ?? null };
}

const SLA_NOTICE_KEYS: ReadonlySet<string> = new Set(SLA_NOTICES.map(slaNoticeKeyOf));

/** A ticket stored before ADR-0058 has no `sla` field: that is no clock. The list reader reads the clocks of its rows with it too. */
export function slaOf(doc: TicketDoc): TicketSlaSnapshot | null {
  const sla = doc.sla ?? null;
  if (sla === null) return null;
  // A ticket stored before the notices of ADR-0058 §5 has handled none.
  const noticesSent = (sla.noticesSent ?? []).filter((key): key is SlaNoticeKey => SLA_NOTICE_KEYS.has(key));
  // A ticket stored before the switch of ADR-0058 §8 is not suspended.
  // A ticket stored before ADR-0060 knows no policy. ADR-0135 §5: one stored before it has a first-response clock and does not suspend it.
  return { policyId: optionalId(sla.policyId ?? null), pausedForCustomerReply: sla.pausedForCustomerReply, firstResponse: sla.firstResponse === null || sla.firstResponse === undefined ? null : clockOf(doc, sla.firstResponse), resolution: clockOf(doc, sla.resolution), noticesSent, suspended: sla.suspended === true, firstResponseSuspended: sla.firstResponseSuspended === true, ...(sla.pauseOnHoldFollowed === true ? { pauseOnHoldFollowed: true } : {}) };
}

/** A ticket stored before ADR-0116 §8 has none of the three: it did not enter through a group. One with only some is storage we did not write. */
function entryOf(doc: TicketDoc): Pick<TicketSnapshot, 'groupId' | 'aliasId' | 'aliasLabel'> {
  const groupId = optionalId(doc.groupId ?? null);
  const aliasId = optionalId(doc.aliasId ?? null);
  const aliasLabel = doc.aliasLabel ?? null;
  const stored = [groupId, aliasId, aliasLabel].filter((field) => field !== null).length;
  if (stored === 0 || stored === 3) return { groupId, aliasId, aliasLabel };
  throw new Error(`The ticket ${fromBinary(doc._id)} has an entry that is not one of the model's: only some of its group, alias and label are stored`);
}

const clockDocOf = (clock: SlaClockSnapshot): SlaClockDoc => ({ ...clock });

/** ADR-0118 §8: the stored system context, member by member (a member Mongoose left out reads as null). */
const systemContextOf = (doc: SystemContextDoc | null): SystemContext | null =>
  doc === null
    ? null
    : {
        sourcePage: doc.sourcePage === null || doc.sourcePage === undefined ? null : { url: doc.sourcePage.url, title: doc.sourcePage.title ?? null },
        browser: doc.browser ?? null,
        os: doc.os ?? null,
        viewport: doc.viewport === null || doc.viewport === undefined ? null : { width: doc.viewport.width, height: doc.viewport.height },
        language: doc.language ?? null,
        widgetVersion: doc.widgetVersion ?? null,
      };

const systemContextDocOf = (context: SystemContext | null): SystemContextDoc | null =>
  context === null ? null : { ...context, sourcePage: context.sourcePage === null ? null : { ...context.sourcePage }, viewport: context.viewport === null ? null : { ...context.viewport } };

const present = <T>(value: T | null | undefined): value is T => value !== null && value !== undefined;
const copyOf = <T>(value: T): T => (Array.isArray(value) ? ([...value] as T) : value);

/**
 * ADR-0118 §3: the stored custom field values (a member Mongoose kept as null reads as none). A value stored before phase 3 has no `type`, `fill` or `trust` and is
 * not migrated: phase 2 took MANUAL fields only, so a missing `fill` is MANUAL; a missing `type` stays absent, because the value cannot tell a TEXT from a DATE and
 * the catalog (where a field's type never changes and a field is never deleted) answers it for whoever needs it; it never had a trust.
 */
export const customFieldsOf = (doc: Pick<TicketDoc, '_id' | 'customFields' | 'pii'>): TicketCustomFieldValue[] => {
  const texts = new Map((doc.pii?.customFieldTexts ?? []).map((text) => [fromBinary(text.fieldId), text]));
  return (doc.customFields ?? []).map((d) => {
    const fieldId = fromBinary(d.fieldId);
    // ADR-0118 §3: a TEXT value keeps its text under `pii`; one of the layout before 2026-11-21-001 (or of an older pod) still has it in its entry.
    const text = d.value === undefined ? texts.get(fieldId) : undefined;
    if (d.value === undefined && text === undefined) throw new Error(`The ticket ${fromBinary(doc._id)} has a custom field value without its text`);
    const value = text === undefined ? d.value : text.value;
    const label = text === undefined ? d.label : text.label;
    return {
      fieldId,
      key: d.key,
      ...(present(d.type) ? { type: d.type as CustomFieldDefinitionType } : {}),
      fill: (d.fill ?? 'MANUAL') as CustomFieldValueFill,
      ...(present(d.trust) ? { trust: d.trust as CustomFieldValueTrust } : {}),
      value: copyOf(value as NonNullable<CustomFieldValueDoc['value']>),
      ...(present(label) ? { label: copyOf(label) } : {}),
      ...(present(d.fieldRequestId) ? { fieldRequestId: fromBinary(d.fieldRequestId) } : {}),
    };
  });
};

/** Free text a person wrote: a TEXT value of any fill. Structured values (and the untyped ones of before phase 3, never released) stay in the entry. */
const isFreeText = (value: TicketCustomFieldValue): boolean => value.type === 'TEXT' && typeof value.value === 'string';

/** The entries of `customFields` (a TEXT one without its text) and the texts that go under `pii`, in the same order (ADR-0118 §3, ADR-0021). */
const customFieldDocsOf = (values: readonly TicketCustomFieldValue[]): { entries: CustomFieldValueDoc[]; texts: CustomFieldTextDoc[] } => {
  const texts: CustomFieldTextDoc[] = [];
  const entries = values.map((v): CustomFieldValueDoc => {
    const entry = { fieldId: toBinary(v.fieldId), key: v.key, ...(v.type === undefined ? {} : { type: v.type }), fill: v.fill, ...(v.trust === undefined ? {} : { trust: v.trust }), ...(v.fieldRequestId === undefined ? {} : { fieldRequestId: toBinary(v.fieldRequestId) }) };
    const label = v.label === undefined ? {} : { label: Array.isArray(v.label) ? [...(v.label as readonly string[])] : (v.label as string) };
    if (isFreeText(v)) {
      texts.push({ fieldId: toBinary(v.fieldId), value: v.value as string, ...(label as { label?: string }) });
      return entry;
    }
    return { ...entry, value: Array.isArray(v.value) ? [...(v.value as readonly string[])] : (v.value as string | number | boolean), ...label };
  });
  return { entries, texts };
};

const originDocOf = (origin: TicketOrigin | null): TicketDoc['origin'] =>
  origin === null ? null : { kind: origin.kind, ticketId: toBinary(origin.ticketId), messageId: origin.kind === TicketOriginKind.SPLIT ? toBinary(origin.messageId) : null };

const toAggregate = (doc: TicketDoc): Ticket =>
  Ticket.fromSnapshot({
    id: fromBinary(doc._id),
    version: doc.version,
    number: doc.number,
    productId: optionalId(doc.productId),
    ownerTeamId: optionalId(doc.ownerTeamId),
    assigneeId: optionalId(doc.assigneeId),
    state: stateOf(doc),
    priority: doc.priority as TicketPriority,
    topicId: optionalId(doc.topicId),
    source: doc.source as TicketSource,
    externalId: doc.externalId,
    ...(typeof doc.importedFrom === 'string' && isImportSystem(doc.importedFrom) ? { importedFrom: doc.importedFrom } : {}),
    contactId: fromBinary(doc.contactId),
    contact: { companyId: optionalId(doc.contact.companyId), displayName: doc.contact.pii.displayName, email: doc.contact.pii.email },
    createdAt: doc.createdAt,
    firstResponseAt: doc.firstResponseAt,
    lastMessageAt: doc.lastMessageAt,
    // A ticket stored before P18 has no instant of its last change of status: its creation is the earliest it can be, so no later move looks newer than it is not.
    statusChangedAt: doc.statusChangedAt ?? doc.createdAt,
    retentionStartsAt: doc.retentionStartsAt ?? null, // a ticket stored before ADR-0072 has no field: no start known
    solvedAt: doc.solvedAt ?? null, // a ticket stored before ADR-0107 §15 has no field: none known
    messageCount: doc.messageCount,
    origin: originOf(doc),
    subject: doc.pii?.subject ?? null, // a ticket of before ADR-0039 has no `pii`
    originalSubject: doc.pii?.originalSubject ?? null, // nor one of before ADR-0043 an original subject: it shows its excerpt
    excerpt: doc.pii?.excerpt ?? '',
    sla: slaOf(doc),
    resolutionCycle: doc.resolutionCycle ?? 0,
    satisfactionSurveySuppressed: doc.satisfactionSurveySuppressed ?? false,
    tagIds: (doc.tagIds ?? []).map(fromBinary), // a ticket stored before ADR-0091 has no tags
    bulletinId: optionalId(doc.bulletinId ?? null), // nor one of before ADR-0173 a bulletin
    ...entryOf(doc),
    // ADR-0118 §8 under `pii`; a document of the layout before 2026-11-21-001 (or of an older pod) has no such key and keeps it outside; one before ADR-0118 has none.
    systemContext: systemContextOf(doc.pii?.systemContext === undefined ? (doc.systemContext ?? null) : doc.pii.systemContext),
    customFields: customFieldsOf(doc), // none on a ticket stored before them
    ...(doc.escalationWindow === undefined || doc.escalationWindow === null ? {} : { escalationWindow: { anyResolved: doc.escalationWindow.anyResolved } }), // none before ADR-0125
    ...(doc.erasedAt instanceof Date ? { erasedAt: doc.erasedAt } : {}), // absent unless its person was erased (ADR-0191)
    ...(doc.frozenAt instanceof Date ? { frozenAt: doc.frozenAt } : {}), // nor unless its person is frozen (§5)
    ...(typeof doc.freezesAtEnd === 'boolean' ? { freezesAtEnd: doc.freezesAtEnd } : {}),
  });

function toDocument(s: TicketSnapshot): Omit<TicketDoc, 'version' | 'tenantId'> {
  const customFields = customFieldDocsOf(s.customFields);
  const product = s.state.type === TicketStateType.PRODUCT ? s.state : undefined;
  return {
    _id: toBinary(s.id),
    number: s.number,
    productId: optionalBinary(s.productId),
    ownerTeamId: optionalBinary(s.ownerTeamId),
    assigneeId: optionalBinary(s.assigneeId),
    state: s.state.type,
    statusId: product === undefined ? null : toBinary(product.statusId),
    statusCategory: product === undefined ? null : product.statusCategory,
    workflowVersion: product === undefined ? null : product.workflowVersion,
    // Null, never absent, when there is no discard: a restore is an update of the document, and an update that left the field out would keep it.
    discard:
      s.state.type === TicketStateType.DISCARDED
        ? {
            reason: s.state.reason,
            discardedAt: s.state.discardedAt,
            previous: s.state.previous === null ? null : { statusId: toBinary(s.state.previous.statusId), statusCategory: s.state.previous.statusCategory, workflowVersion: s.state.previous.workflowVersion },
            ...(s.state.movedToTicketId === undefined ? {} : { movedToTicketId: toBinary(s.state.movedToTicketId) }),
          }
        : null,
    priority: s.priority,
    priorityRank: PRIORITY_RANK[s.priority],
    topicId: optionalBinary(s.topicId),
    source: s.source,
    externalId: s.externalId,
    // Set once when the ticket is imported and never changed: an update that leaves it out keeps it.
    ...(s.importedFrom === undefined ? {} : { importedFrom: s.importedFrom }),
    contactId: toBinary(s.contactId),
    contact: { companyId: optionalBinary(s.contact.companyId), pii: { displayName: s.contact.displayName, email: s.contact.email } },
    createdAt: s.createdAt,
    firstResponseAt: s.firstResponseAt,
    lastMessageAt: s.lastMessageAt,
    statusChangedAt: s.statusChangedAt,
    retentionStartsAt: s.retentionStartsAt, // null, never absent: a reopening is an update that must clear it
    solvedAt: s.solvedAt, // null, never absent, for the same reason
    messageCount: s.messageCount,
    // Null, never absent: an update that left the field out would keep what the document had.
    origin: originDocOf(s.origin),
    // Subject and context null, never absent: clearing them is an update. ADR-0191 §4: what may identify a person, in one place for an erasure.
    pii: { subject: s.subject, originalSubject: s.originalSubject, excerpt: s.excerpt, systemContext: systemContextDocOf(s.systemContext), customFieldTexts: customFields.texts },
    sla:
      s.sla === null
        ? null
        : { policyId: optionalBinary(s.sla.policyId), pausedForCustomerReply: s.sla.pausedForCustomerReply, firstResponse: s.sla.firstResponse === null ? null : clockDocOf(s.sla.firstResponse), resolution: clockDocOf(s.sla.resolution), noticesSent: [...s.sla.noticesSent], suspended: s.sla.suspended, firstResponseSuspended: s.sla.firstResponseSuspended, pauseOnHoldFollowed: s.sla.pauseOnHoldFollowed === true },
    resolutionCycle: s.resolutionCycle,
    satisfactionSurveySuppressed: s.satisfactionSurveySuppressed,
    tagIds: s.tagIds.map(toBinary), // the whole set, never absent: removing every tag is an update that must stick
    bulletinId: optionalBinary(s.bulletinId), // null, never absent, for the same reason
    groupId: optionalBinary(s.groupId),
    aliasId: optionalBinary(s.aliasId),
    aliasLabel: s.aliasLabel,
    systemContext: null, // ADR-0118 §8: under `pii` now; null here, so that an earlier layout's copy never lingers
    customFields: customFields.entries,
    escalationWindow: s.escalationWindow === undefined || s.escalationWindow === null ? null : { anyResolved: s.escalationWindow.anyResolved }, // null, never absent: closing it is an update
    // ADR-0058 §4: the keys of the inbox's `triage` order and of its «Vencidos» filter, kept with the clocks they come from.
    slaDueKey: slaDueKeyOf(s.sla),
    slaBreachAt: slaBreachAtOf(s.sla),
    // ADR-0191 §4: set by the erasure and never taken back: an update that leaves it out keeps it.
    ...(s.erasedAt instanceof Date ? { erasedAt: s.erasedAt } : {}),
    // ADR-0191 §5: only the officer takes the freeze back, straight on the document; here it only comes, when the ticket ends.
    ...(s.frozenAt instanceof Date ? { frozenAt: s.frozenAt } : {}),
    ...(s.freezesAtEnd === undefined ? {} : { freezesAtEnd: s.freezesAtEnd }),
  };
}

/** The filters repeat the one of the partial unique index that serves them: without it the planner cannot prove the index covers the query and scans. The tenant, the first key of every index, is the chokepoint's. */
export const followUpFilter = (ticketId: string) => ({ 'origin.kind': TicketOriginKind.FOLLOW_UP, 'origin.ticketId': toBinary(ticketId) });
export const splitFilter = (ticketId: string, messageId: string) => ({ 'origin.kind': TicketOriginKind.SPLIT, 'origin.ticketId': toBinary(ticketId), 'origin.messageId': toBinary(messageId) });

/** The filter repeats the one of the partial unique index that serves it: without it the planner cannot prove the index covers the query and scans (checked with explain). */
export const externalIdFilter = (key: ExternalTicketKey) => ({
  productId: toBinary(key.productId),
  source: key.source,
  externalId: { $eq: key.externalId, $type: 'string' as const },
});

/**
 * ADR-0065 §3: the tickets assigned to an agent that are neither CLOSED nor discarded, after a position. The assignee is the equality of the personal inbox's index
 * (`tenantId, assigneeId, createdAt -1, _id -1`, the tenant added by the chokepoint) and the position is a range in its order, so the planner reads the agent's
 * tickets in order and stops at the limit (checked with explain). Canonical ids only.
 */
export const assignedToFilter = (agentId: string, after?: AssignedTicketPosition): Record<string, unknown> => ({
  assigneeId: toBinary(agentId),
  state: TicketStateType.PRODUCT,
  statusCategory: { $ne: StatusCategory.CLOSED },
  ...(after === undefined ? {} : { $or: [{ createdAt: { $lt: after.createdAt } }, { createdAt: after.createdAt, _id: { $lt: toBinary(after.id) } }] }),
});
export const ASSIGNED_TO_SORT = { createdAt: -1, _id: -1 } as const;

/** ADR-0191 §5: nobody uses a frozen ticket, so no rule by time walks it, and no period takes its files. */
const NOT_FROZEN = { frozenAt: null } as const;

/** ADR-0072 §7: `$type` repeats the partial filter of the index, so the planner may use it; the cursor is a range after the tie on the same instant. */
const retentionStartedFilter = (before: Date, after?: RetentionStartedTicket): Record<string, unknown> => ({
  retentionStartsAt: { $type: 'date', $lt: before },
  ...NOT_FROZEN,
  ...(after === undefined ? {} : { $or: [{ retentionStartsAt: { $gt: after.retentionStartsAt } }, { retentionStartsAt: after.retentionStartsAt, _id: { $gt: toBinary(after.id) } }] }),
});

/** ADR-0191 §4: a ticket without its person is attended no more, whatever its status. `null` finds the field absent too. */
const NOT_ERASED = { erasedAt: null } as const;

/** ADR-0085 §1: the tickets of a product in its work, not CLOSED, in the category and status asked when they are, entered before the cutoff, after the cursor. */
const enteredStatusFilter = (query: EnteredStatusQuery & { readonly productId: string }, after?: StatusEnteredTicket): Record<string, unknown> => ({
  productId: toBinary(query.productId),
  state: TicketStateType.PRODUCT,
  statusCategory: query.statusCategory ?? { $ne: StatusCategory.CLOSED },
  ...NOT_ERASED,
  ...NOT_FROZEN,
  ...(query.statusId === null ? {} : { statusId: toBinary(query.statusId) }),
  statusChangedAt: { $type: 'date', $lt: query.enteredBefore },
  ...(after === undefined ? {} : { $or: [{ statusChangedAt: { $gt: after.statusChangedAt } }, { statusChangedAt: after.statusChangedAt, _id: { $gt: toBinary(after.id) } }] }),
});

/**
 * ADR-0142 §2, §5: the product's tickets in its work whose version is lower than `version`, after a position. The product and the version are the leading keys of
 * the index `ticket_workflow_version` (`tenantId, productId, workflowVersion, _id`, the tenant added by the chokepoint), and the position is a range in its order,
 * so the planner reads the product's tickets in order and stops at the limit (checked with explain). Canonical ids only.
 */
export const belowWorkflowVersionFilter = (productId: string, version: number, after?: WorkflowVersionPosition): Record<string, unknown> => ({
  productId: toBinary(productId),
  state: TicketStateType.PRODUCT,
  statusCategory: { $ne: StatusCategory.CLOSED },
  ...NOT_ERASED,
  workflowVersion: { $lt: version },
  ...(after === undefined ? {} : { $or: [{ workflowVersion: { $gt: after.workflowVersion } }, { workflowVersion: after.workflowVersion, _id: { $gt: toBinary(after.id) } }] }),
});
export const BELOW_WORKFLOW_VERSION_SORT = { workflowVersion: 1, _id: 1 } as const;

export class MongoTicketRepository implements TicketRepository, TicketSplitsReader {
  constructor(
    private readonly tickets: TenantScopedCollection<TicketDoc>,
    private readonly writer: AggregateWriter,
    /** ADR-0120 §5 «Unificar»: the product fields unified into organization fields; without it (a store with no unification) a value is stored as it is. */
    private readonly merges?: TenantScopedCollection<CustomFieldMergeDoc>,
    /**
     * ADR-0104 §6: the messages, which carry the product of their ticket (`MessageDoc.productId`): a classification out of triage (ADR-0018), the one change of
     * product a ticket has in place, gives it to every message of the ticket in the same unit of work. Without them they stay unknown, which a search restricted to
     * some products never matches (fail closed); the app always passes them.
     */
    private readonly messages?: TenantScopedCollection<MessageDoc>,
  ) {}

  /**
   * ADR-0120 §5 «Unificar»: a value of a product field that was unified into an organization field is stored as the organization field's, with its key, keeping the
   * value and its label. It reaches a save when the ticket was loaded before the unification's batch rewrote it; mapping it here keeps the edit (refusing the stale
   * save would lose it) and leaves no value behind once the unification completed. A ticket that already holds the organization field keeps the old value as it is
   * (never two values of one field). One read by id per save of a ticket with values; values are never read from the store.
   */
  private async mergedValues(values: readonly TicketCustomFieldValue[]): Promise<readonly TicketCustomFieldValue[]> {
    if (this.merges === undefined || values.length === 0) return values;
    const found = await this.merges.find({ _id: { $in: values.map((v) => toBinary(v.fieldId)) } }, { projection: { _id: 1, toFieldId: 1, key: 1 } });
    if (found.length === 0) return values;
    const into = new Map(found.map((m) => [fromBinary(m._id), { fieldId: fromBinary(m.toFieldId), key: m.key }]));
    return values.map((v) => {
      const merge = into.get(v.fieldId);
      return merge === undefined || values.some((o) => o.fieldId === merge.fieldId) ? v : { ...v, fieldId: merge.fieldId, key: merge.key };
    });
  }

  async findById(id: string): Promise<Option<Ticket>> {
    const canonical = canonicalUuid(id);
    if (canonical === undefined) return None; // BSON UUIDs would throw on it
    const doc = await this.tickets.findOne({ _id: toBinary(canonical) });
    return doc === null ? None : Some(toAggregate(doc));
  }

  async findByIds(ids: readonly string[]): Promise<readonly Ticket[]> {
    const canonical = [...new Set(ids.flatMap((id) => canonicalUuid(id) ?? []))]; // BSON UUIDs would throw on a value that is not an id
    if (canonical.length === 0) return [];
    return (await this.tickets.find({ _id: { $in: canonical.map(toBinary) } })).map(toAggregate);
  }

  async findByNumber(number: string): Promise<Option<Ticket>> {
    const doc = await this.tickets.findOne({ number }); // the unique index of the number serves it (tenant, number)
    return doc === null ? None : Some(toAggregate(doc));
  }

  async findByExternalId(key: ExternalTicketKey): Promise<Option<Ticket>> {
    const productId = canonicalUuid(key.productId);
    if (productId === undefined) return None;
    const doc = await this.tickets.findOne(externalIdFilter({ ...key, productId }));
    return doc === null ? None : Some(toAggregate(doc));
  }

  async findFollowUpOf(ticketId: string): Promise<Option<Ticket>> {
    const id = canonicalUuid(ticketId);
    if (id === undefined) return None;
    const doc = await this.tickets.findOne(followUpFilter(id));
    return doc === null ? None : Some(toAggregate(doc));
  }

  /** ADR-0035 §5, ADR-0095 §10: served by the partial unique index of splits, whose prefix is the kind and the original ticket; ids only. */
  async splitsOf(ticketId: string): Promise<readonly TicketSplit[]> {
    const ticket = canonicalUuid(ticketId);
    if (ticket === undefined) return [];
    const docs = await this.tickets.find({ 'origin.kind': TicketOriginKind.SPLIT, 'origin.ticketId': toBinary(ticket) }, { projection: { _id: 1, origin: 1 } });
    return docs.flatMap((doc) => (doc.origin?.messageId === null || doc.origin?.messageId === undefined ? [] : [{ ticketId: fromBinary(doc._id), messageId: fromBinary(doc.origin.messageId) }]));
  }

  async findSplitOf(ticketId: string, messageId: string): Promise<Option<Ticket>> {
    const [ticket, message] = [canonicalUuid(ticketId), canonicalUuid(messageId)];
    if (ticket === undefined || message === undefined) return None;
    const doc = await this.tickets.findOne(splitFilter(ticket, message));
    return doc === null ? None : Some(toAggregate(doc));
  }

  async findIdsWithSlaRunningSince(productId: string, before: Date, limit: number, afterId?: string): Promise<readonly string[]> {
    const id = canonicalUuid(productId);
    const after = afterId === undefined ? undefined : canonicalUuid(afterId);
    if (id === undefined || (afterId !== undefined && after === undefined)) return [];
    const runningBefore = (clock: 'firstResponse' | 'resolution') => ({ [`sla.${clock}.state`]: 'RUNNING', [`sla.${clock}.since`]: { $lt: before } });
    // The product leads every index of the tickets: the planner reads the product's tickets and checks the clocks of each (a calendar change is rare).
    const cursor = after === undefined ? {} : { _id: { $gt: toBinary(after) } };
    // The driver's collection, like the list reader: Mongoose cannot compare a BSON UUID with `$gt`, and the cursor needs it on `_id`.
    const docs = await this.tickets.driver.find({ productId: toBinary(id), ...cursor, $or: [runningBefore('firstResponse'), runningBefore('resolution')] }, { projection: { _id: 1 }, sort: { _id: 1 }, limit });
    return docs.map((doc) => fromBinary(doc._id));
  }

  async findPositionsBelowWorkflowVersion(productId: string, version: number, limit: number, after?: WorkflowVersionPosition): Promise<readonly WorkflowVersionPosition[]> {
    const id = canonicalUuid(productId);
    const afterId = after === undefined ? undefined : canonicalUuid(after.id);
    if (id === undefined || (after !== undefined && afterId === undefined)) return [];
    // The driver's collection, like the list reader: Mongoose cannot compare a BSON UUID with `$gt`, and the cursor needs it on `_id`.
    const filter = belowWorkflowVersionFilter(id, version, after === undefined || afterId === undefined ? undefined : { id: afterId, workflowVersion: after.workflowVersion });
    const docs = await this.tickets.driver.find(filter, { projection: { _id: 1, workflowVersion: 1 }, sort: BELOW_WORKFLOW_VERSION_SORT, limit });
    return docs.map((doc) => ({ id: fromBinary(doc._id), workflowVersion: doc.workflowVersion as number }));
  }

  async countBelowWorkflowVersionByStatus(productId: string, version: number): Promise<readonly TicketsInStatus[]> {
    const id = canonicalUuid(productId);
    if (id === undefined) return [];
    const counts = new Map<string, number>();
    // One pass over the set with only the status of each (the chokepoint offers no pipeline): a preview is rare, and a product has thousands of tickets, not millions.
    await this.tickets.driver.each(belowWorkflowVersionFilter(id, version), { projection: { statusId: 1 } }, (doc) => {
      if (doc.statusId === null || doc.statusId === undefined) return;
      const statusId = fromBinary(doc.statusId);
      counts.set(statusId, (counts.get(statusId) ?? 0) + 1);
    });
    return [...counts].map(([statusId, count]) => ({ statusId, count }));
  }

  async findIdsWithSlaSwitchPending(productId: string, enabled: boolean, limit: number, afterId?: string): Promise<readonly string[]> {
    const id = canonicalUuid(productId);
    const after = afterId === undefined ? undefined : canonicalUuid(afterId);
    if (id === undefined || (afterId !== undefined && after === undefined)) return [];
    const cursor = after === undefined ? {} : { _id: { $gt: toBinary(after) } };
    // A ticket stored before the switch has no `sla.suspended`: it is not suspended. The product leads the filter, as for the calendar walk (a switch is rare).
    const pending = enabled ? { 'sla.suspended': true } : { 'sla.suspended': { $ne: true } };
    const docs = await this.tickets.driver.find({ productId: toBinary(id), sla: { $type: 'object' }, ...pending, ...cursor }, { projection: { _id: 1 }, sort: { _id: 1 }, limit });
    return docs.map((doc) => fromBinary(doc._id));
  }

  async findIdsWithFirstResponseSwitchPending(productId: string, measured: boolean, limit: number, afterId?: string): Promise<readonly string[]> {
    const id = canonicalUuid(productId);
    const after = afterId === undefined ? undefined : canonicalUuid(afterId);
    if (id === undefined || (afterId !== undefined && after === undefined)) return [];
    const cursor = after === undefined ? {} : { _id: { $gt: toBinary(after) } };
    // A ticket stored before ADR-0135 has no `sla.firstResponseSuspended`: it is not suspended. One without a first-response clock is never pending.
    const pending = measured ? { 'sla.firstResponseSuspended': true } : { 'sla.firstResponseSuspended': { $ne: true } };
    const docs = await this.tickets.driver.find({ productId: toBinary(id), 'sla.firstResponse': { $type: 'object' }, ...pending, ...cursor }, { projection: { _id: 1 }, sort: { _id: 1 }, limit });
    return docs.map((doc) => fromBinary(doc._id));
  }

  async findIdsWithHoldPauseSwitchPending(productId: string, pauseOnHold: boolean, limit: number, afterId?: string): Promise<readonly string[]> {
    const id = canonicalUuid(productId);
    const after = afterId === undefined ? undefined : canonicalUuid(afterId);
    if (id === undefined || (afterId !== undefined && after === undefined)) return [];
    const cursor = after === undefined ? {} : { _id: { $gt: toBinary(after) } };
    // A ticket stored before ADR-0168 has no `sla.pauseOnHoldFollowed`: it follows the pause off. Only a PRODUCT ticket has a status category.
    const paused = [{ 'sla.firstResponse.state': 'PAUSED' }, { 'sla.resolution.state': 'PAUSED' }];
    const pending = pauseOnHold
      ? { statusCategory: { $in: ['NEW', 'OPEN', 'WAITING_CUSTOMER', 'ON_HOLD'] }, 'sla.pauseOnHoldFollowed': { $ne: true } }
      : {
          statusCategory: { $in: ['NEW', 'OPEN', 'WAITING_CUSTOMER', 'ON_HOLD'] },
          $or: [{ 'sla.pauseOnHoldFollowed': true }, { statusCategory: 'ON_HOLD', 'sla.pausedForCustomerReply': false, $or: paused }],
        };
    const docs = await this.tickets.driver.find({ productId: toBinary(id), sla: { $type: 'object' }, ...pending, ...cursor }, { projection: { _id: 1 }, sort: { _id: 1 }, limit });
    return docs.map((doc) => fromBinary(doc._id));
  }

  async findPositionsAssignedTo(agentId: string, limit: number, after?: AssignedTicketPosition): Promise<readonly AssignedTicketPosition[]> {
    const id = canonicalUuid(agentId);
    const afterId = after === undefined ? undefined : canonicalUuid(after.id);
    const cursor = after === undefined ? undefined : afterId === undefined ? null : { id: afterId, createdAt: after.createdAt }; // null: not an id of ours
    if (id === undefined || cursor === null) return [];
    // The driver's collection, like the list reader: Mongoose cannot compare a BSON UUID with `$lt`, and the cursor needs it on `_id`.
    const filter = assignedToFilter(id, cursor);
    const docs = await this.tickets.driver.find(filter, { projection: { _id: 1, createdAt: 1 }, sort: ASSIGNED_TO_SORT, limit });
    return docs.map((doc) => ({ id: fromBinary(doc._id), createdAt: doc.createdAt }));
  }

  async findIdsOfContactWithoutCompany(contactId: string, limit: number, afterId?: string): Promise<readonly string[]> {
    const id = canonicalUuid(contactId);
    const after = afterId === undefined ? undefined : canonicalUuid(afterId);
    if (id === undefined || (afterId !== undefined && after === undefined)) return [];
    const cursor = after === undefined ? {} : { _id: { $gt: toBinary(after) } };
    // The contact leads `{tenantId, contactId, productId, createdAt, _id}` ("my tickets"): the planner reads only the contact's tickets (a few) and sorts them by id.
    // A discarded ticket has the state DISCARDED; one in triage has no category, so `$ne` lets it through. The driver's collection: Mongoose refuses `$gt` on a UUID.
    const filter = { contactId: toBinary(id), 'contact.companyId': null, state: { $in: ['PRODUCT', 'PENDING_TRIAGE'] }, statusCategory: { $ne: 'CLOSED' }, ...cursor };
    const docs = await this.tickets.driver.find(filter, { projection: { _id: 1 }, sort: { _id: 1 }, limit });
    return docs.map((doc) => fromBinary(doc._id));
  }

  async findFrozenIds(): Promise<readonly string[]> {
    return (await this.tickets.driver.find({ frozenAt: { $type: 'date' } }, { projection: { _id: 1 } })).map(({ _id }) => fromBinary(_id)); // the type: the index is partial by it
  }

  async findRetentionStartedBefore(before: Date, limit: number, after?: RetentionStartedTicket): Promise<readonly RetentionStartedTicket[]> {
    const afterId = after === undefined ? undefined : canonicalUuid(after.id);
    if (after !== undefined && afterId === undefined) return []; // not an id of ours
    const cursor = after === undefined || afterId === undefined ? undefined : { id: afterId, retentionStartsAt: after.retentionStartsAt };
    // The driver's collection, like the walk over an agent's tickets: Mongoose cannot compare a BSON UUID with `$gt`, and the cursor needs it on `_id`.
    const docs = await this.tickets.driver.find(retentionStartedFilter(before, cursor), { projection: { _id: 1, retentionStartsAt: 1 }, sort: { retentionStartsAt: 1, _id: 1 }, limit });
    return docs.map((doc) => ({ id: fromBinary(doc._id), retentionStartsAt: doc.retentionStartsAt as Date }));
  }

  async findEnteredStatusBefore(query: EnteredStatusQuery, limit: number, after?: StatusEnteredTicket): Promise<readonly StatusEnteredTicket[]> {
    const productId = canonicalUuid(query.productId);
    const statusId = query.statusId === null ? null : canonicalUuid(query.statusId);
    const afterId = after === undefined ? undefined : canonicalUuid(after.id);
    if (productId === undefined || statusId === undefined || (after !== undefined && afterId === undefined) || query.statusCategory === StatusCategory.CLOSED) return []; // not ids of ours
    const cursor = after === undefined || afterId === undefined ? undefined : { id: afterId, statusChangedAt: after.statusChangedAt };
    // The driver's collection, like the walk of the expiry: Mongoose cannot compare a BSON UUID with `$gt`, and the cursor needs it on `_id`.
    const docs = await this.tickets.driver.find(enteredStatusFilter({ ...query, productId, statusId }, cursor), { projection: { _id: 1, statusChangedAt: 1 }, sort: { statusChangedAt: 1, _id: 1 }, limit });
    return docs.map((doc) => ({ id: fromBinary(doc._id), statusChangedAt: doc.statusChangedAt as Date }));
  }

  async save(ticket: Ticket): Promise<Result<void, ConcurrencyError | TicketAlreadyExistsError>> {
    try {
      const snapshot = ticket.toSnapshot();
      const customFields = await this.mergedValues(snapshot.customFields);
      const write = () => this.writer.saveAggregate(this.tickets, ticket, { aggregateType: 'Ticket', document: toDocument({ ...snapshot, customFields: [...customFields] }) });
      const { messages } = this;
      const classifiedInto = snapshot.productId !== null && ticket.peekEvents().some((event) => event.type === TICKET_TRIAGED) ? snapshot.productId : undefined;
      if (classifiedInto === undefined || messages === undefined) return await write();
      return await this.writer.atomically(async () => {
        const saved = await write();
        // The thread's index (tenant, ticket) serves it; idempotent, so a re-run of the unit of work, or a second save of the same instance, writes the same.
        if (saved.isOk()) await messages.updateMany({ ticketId: toBinary(ticket.id) }, { $set: { productId: toBinary(classifiedInto) } });
        return saved;
      });
    } catch (error) {
      // The writer rethrows violations of indexes other than _id: only this repository knows what the keys of intake, of a follow-up and of a split mean.
      // A repeated number is not translated: the counter of the tenant never repeats one, so it is a bug, and no caller could do better than fail.
      if (isDuplicateKeyOn(error, ...(Object.keys(TICKET_EXTERNAL_ID_INDEX_KEY) as [string, string, string, string]))) return Err(new TicketAlreadyExistsError('EXTERNAL_ID'));
      if (isDuplicateKeyOn(error, ...(Object.keys(TICKET_FOLLOW_UP_INDEX_KEY) as [string, string, string]))) return Err(new TicketAlreadyExistsError('FOLLOW_UP'));
      if (isDuplicateKeyOn(error, ...(Object.keys(TICKET_SPLIT_INDEX_KEY) as [string, string, string, string]))) return Err(new TicketAlreadyExistsError('SPLIT'));
      if (isDuplicateKeyOn(error, ...(Object.keys(TICKET_MOVE_INDEX_KEY) as [string, string]))) return Err(new TicketAlreadyExistsError('MOVE'));
      throw error;
    }
  }
}
