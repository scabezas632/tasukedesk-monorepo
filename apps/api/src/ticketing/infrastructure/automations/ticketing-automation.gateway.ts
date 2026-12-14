import { createHash } from 'node:crypto';
import type { AutomationCustomerNoticeCommand, AutomationTicketChangeCommand, AutomationTicketGateway, AutomationTimeCandidate, AutomationTimeQuery } from '../../../automations/application/ports/automation-ticket.gateway.js';
import type { AutomationCustomFieldFact, AutomationTicketFacts } from '../../../automations/domain/automation-conditions.js';
import type { AutomationOrigin } from '../../../automations/domain/automation-rule.js';
import type { AutomationActionOutcome } from '../../../automations/domain/automation-rule-run.js';
import { customFieldPlaceholderKeysOf, renderCustomFieldPlaceholders } from '../../../shared/kernel/automation-notice-template.js';
import { renderCannedResponse } from '../../../shared/kernel/canned-response-template.js';
import type { CustomerLanguage } from '../../../shared/kernel/reply-settings.js';
import { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { contactFirstNameOf, ESCALATION_NOTICE_GRACE_MS } from '../../../shared/kernel/escalation-notice-template.js';
import type { DomainError } from '../../../shared/kernel/domain-error.js';
import type { Clock } from '../../../shared/kernel/clock.js';
import type { Scheduler } from '../../../shared/application/scheduler.js';
import { None, Some } from '../../../shared/kernel/result.js';
import type { Option, Result } from '../../../shared/kernel/result.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import type { AddInternalNote } from '../../application/add-internal-note.js';
import type { AssignTicket } from '../../application/assign-ticket.js';
import type { ChangeTicketPriority } from '../../application/change-ticket-priority.js';
import type { ChangeTicketTags } from '../../application/change-ticket-tags.js';
import type { ChangeTicketTopic } from '../../application/change-ticket-topic.js';
import { changeOutcomeOf } from '../../application/move-ticket-to-category.js';
import type { MoveTicketToCategory, TicketChangeResult } from '../../application/move-ticket-to-category.js';
import type { CompanyTagDirectory } from '../../application/ports/company-tag.directory.js';
import type { CustomFieldFormDirectory } from '../../application/ports/custom-field-form.directory.js';
import type { TagDirectory } from '../../application/ports/tag.directory.js';
import { automationNoticeTaskOf } from '../../application/system-notice-task.js';
import type { TicketAccessPolicy } from '../../application/ticket-access.policy.js';
import type { TicketSlaReadout } from '../../application/ticket-sla-readout.js';
import type { TicketSnapshot } from '../../domain/ticket.js';
import { customFieldValuesAfter, missingCustomerFields, noteCustomFieldTextsOf } from '../../domain/ticket-custom-fields.js';
import type { CustomFieldCatalogField, TicketCustomFieldValue } from '../../domain/ticket-custom-fields.js';
import type { TicketRepository } from '../../domain/ticket.repository.js';
import { TicketStateType } from '../../domain/ticket-vocabulary.js';

export interface TicketingAutomationGatewayDeps {
  readonly tickets: TicketRepository;
  readonly sla: Pick<TicketSlaReadout, 'viewerFor'>;
  readonly assign: Pick<AssignTicket, 'execute'>;
  readonly changePriority: Pick<ChangeTicketPriority, 'execute'>;
  readonly changeTopic: Pick<ChangeTicketTopic, 'execute'>;
  readonly moveToCategory: Pick<MoveTicketToCategory, 'execute'>;
  readonly addNote: Pick<AddInternalNote, 'execute'>;
  readonly changeTags: Pick<ChangeTicketTags, 'execute'>;
  /** ADR-0091 §5: whether the tag a rule adds or removes is still an active tag of the product. */
  readonly tags: TagDirectory;
  /** ADR-0091 §5: the tags the ticket's company has in its product now (the company condition never reads the inbox's read field). */
  readonly companyTags: CompanyTagDirectory;
  /** ADR-0118 §13: the product's custom field catalog, for the values a condition may test; its form, for the required fields a ticket misses (ADR-0145 §1). */
  readonly customFields: Pick<CustomFieldFormDirectory, 'catalogOf' | 'formOf'>;
  /** The language of the product's customer texts, for a CHECKBOX value in a note (ADR-0118 §13). */
  readonly customerLanguageOf: (productId: string) => Promise<CustomerLanguage>;
  /** The product's name, for `{{product.name}}` in a quick reply; empty when it has none. */
  readonly productNameOf: (productId: string) => Promise<string>;
  readonly access: TicketAccessPolicy;
  /** Joins the unit of work it is called in: the inbox of the rule's event. */
  readonly scheduler: Scheduler;
  readonly clock: Clock;
}

/** A UUID derived from a purpose and a key (version 8, RFC 9562): the same on every delivery of the event the key names. */
function derivedUuid(purpose: string, key: string): string {
  const bytes = createHash('sha256').update(`${purpose}:${key.toLowerCase()}`).digest().subarray(0, 16);
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x80;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/**
 * The id of the note an action of a rule leaves on an event: the same on every delivery of the event, so it is left once. It keeps the instant of the event
 * (its UUIDv7 prefix) and then the action's place in the rule, so the notes of one rule that share an instant read in the order of its actions (a thread is
 * ordered by instant, then id); the rest is a hash of the event and the rule (version 8, RFC 9562).
 */
export function automationNoteIdOf(triggerEventId: string, ruleId: string, actionIndex: number): string {
  const hash = createHash('sha256').update(`automation-note:${triggerEventId.toLowerCase()}:${ruleId.toLowerCase()}`).digest();
  const bytes = Buffer.alloc(16);
  Buffer.from(triggerEventId.replaceAll('-', '').slice(0, 12), 'hex').copy(bytes, 0); // 48 bits: the instant of the event
  bytes[6] = 0x80 | ((actionIndex >> 8) & 0x0f);
  bytes[7] = actionIndex & 0xff;
  hash.copy(bytes, 8, 0, 8);
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** The key of a rule's run on an event: a UUID derived from both, the same on every delivery of the event. */
export const automationNoticeKeyOf = (eventId: string, ruleId: string): string => derivedUuid('automation-customer-notice', `${eventId}:${ruleId}`);

/** Where the ticket came from (ADR-0085 §2): imported (ADR-0078), split out of a message or a follow-up (ADR-0035), opened by a move (ADR-0095 §4), else a new request. */
const originOf = (ticket: TicketSnapshot): AutomationOrigin => {
  if (ticket.importedFrom !== undefined) return 'IMPORTED';
  const kind = ticket.origin?.kind;
  switch (kind) {
    case undefined:
      return 'NEW';
    case 'MOVE':
      return 'MOVED';
    case 'INACTIVE_PRODUCT_REPLY': // ADR-0115 §4: a new request in the product it is classified into; the ticket it answered stays in the inactive one
      return 'NEW';
    case 'FOLLOW_UP':
    case 'SPLIT':
      return kind;
  }
};

/** ADR-0118 §13: the kind of value each type a condition may test keeps. */
const CONDITION_VALUE_KIND = { SELECT: 'string', CHECKBOX: 'boolean', NUMBER: 'number', MULTI_SELECT: 'list' } as const;

/** The ticket's value of a field as a condition compares it, or `null` for none (or one not of the field's kind). */
function conditionValueOf(kind: (typeof CONDITION_VALUE_KIND)[keyof typeof CONDITION_VALUE_KIND], stored: TicketCustomFieldValue | undefined): AutomationCustomFieldFact['value'] {
  const value = stored?.value;
  if (kind === 'list') return Array.isArray(value) ? [...(value as readonly string[])] : null;
  return typeof value === kind ? (value as string | number | boolean) : null;
}

/**
 * ADR-0118 §8, §13: the custom fields a condition may test, in catalog order, with the ticket's value: an ACTIVE field of a type a condition compares, and never a
 * CONTEXT field the page reports (unsigned, it never decides). A field archived since a rule named it is left out, so the rule never matches. Values are compared,
 * never logged (golden rule 7).
 */
function customFieldFactsOf(catalog: readonly CustomFieldCatalogField[], values: readonly TicketCustomFieldValue[]): AutomationCustomFieldFact[] {
  return catalog.flatMap((field): AutomationCustomFieldFact[] => {
    if (field.archived || (field.fill === 'CONTEXT' && field.trust !== 'TOKEN') || !Object.hasOwn(CONDITION_VALUE_KIND, field.type)) return [];
    const type = field.type as keyof typeof CONDITION_VALUE_KIND;
    return [{ fieldId: field.fieldId, type, value: conditionValueOf(CONDITION_VALUE_KIND[type], values.find((v) => v.fieldId === field.fieldId)) }];
  });
}

/** A refusal is an outcome; a conflicting write is not: thrown, so the whole event is handled again on the ticket as it is now. */
function outcomeOf(ticketId: string, result: TicketChangeResult): AutomationActionOutcome {
  if (result.outcome === 'CHANGED') return { outcome: 'DONE' };
  if (result.outcome === 'UNCHANGED') return { outcome: 'UNCHANGED' };
  const code = result.refusal?.code ?? 'REFUSED';
  if (code === 'CONCURRENT_MODIFICATION') throw new ConcurrencyError('Ticket', ticketId);
  return { outcome: 'REFUSED', code };
}

const outcomeOfResult = <T>(ticketId: string, result: Result<T, DomainError>, changed: (value: T) => boolean): AutomationActionOutcome =>
  outcomeOf(ticketId, changeOutcomeOf(ticketId, result, changed));

/**
 * Ticketing's side of the automations port (ADR-0085 §2, §3): the facts of a product ticket a rule's conditions read, and each change of a rule through the
 * use case of the change by hand, with the rule's actor and the automation's correlation. Who may is those use cases' (golden rule 9): the policy lets an
 * automation act only on the tickets of its rule's product, and a transition only along an edge that asks nothing of who moves (decision 3a). A note of a
 * rule is authored by the rule and is internal.
 */
export class TicketingAutomationGateway implements AutomationTicketGateway {
  constructor(private readonly deps: TicketingAutomationGatewayDeps) {}

  async factsOf(ticketId: string): Promise<Option<AutomationTicketFacts>> {
    const id = canonicalUuid(ticketId);
    const found = id === undefined ? None : await this.deps.tickets.findById(id);
    if (found.isNone()) return None;
    const snapshot = found.unwrap().toSnapshot();
    const { state, productId, ownerTeamId } = snapshot;
    if (state.type !== TicketStateType.PRODUCT || productId === null || ownerTeamId === null) return None;
    const sla = (await this.deps.sla.viewerFor([productId]))(productId, snapshot.sla);
    const { companyId } = snapshot.contact;
    const companyTagIds = companyId === null ? [] : [...(await this.deps.companyTags.tagsOf(productId, companyId))];
    const catalog = await this.deps.customFields.catalogOf(productId);
    const customFields = customFieldFactsOf(catalog, snapshot.customFields);
    return Some({
      ticketId: snapshot.id,
      productId,
      channel: snapshot.source,
      origin: originOf(snapshot),
      topicId: snapshot.topicId,
      priority: snapshot.priority,
      assigneeId: snapshot.assigneeId,
      ownerTeamId,
      companyId: snapshot.contact.companyId,
      statusId: state.statusId,
      statusCategory: state.statusCategory,
      // ADR-0135 §3: with an SLA view but no live first-response clock the key is absent (the ticket does not measure it); with no SLA at all it is `null` (ADR-0085)
      sla: { ...(sla !== undefined && sla.firstResponse === null ? {} : { FIRST_RESPONSE: sla?.firstResponse?.standing ?? null }), RESOLUTION: sla?.resolution.standing ?? null },
      statusEnteredAt: snapshot.statusChangedAt,
      tagIds: [...snapshot.tagIds],
      companyTagIds,
      aliasId: snapshot.aliasId,
      customFields,
      customerRequiredFields: catalog.length > 0 && (await this.missesCustomerFields(productId, snapshot)) ? 'MISSING' : 'COMPLETE',
    });
  }

  /** ADR-0145 §1: whether a required field the customer is asked for has no value, with the topic and the values the ticket has now. */
  private async missesCustomerFields(productId: string, snapshot: TicketSnapshot): Promise<boolean> {
    const form = await this.deps.customFields.formOf({ productId, topicId: snapshot.topicId, values: customFieldValuesAfter(snapshot.customFields, {}), hostOptions: 'LABELLED' });
    return missingCustomerFields(form, snapshot.customFields).length > 0;
  }

  /** ADR-0085 §1, §4: the repository's walk over the product's tickets by the instant they entered their status (`findEnteredStatusBefore`). */
  async ticketsInStatusBefore(query: AutomationTimeQuery, limit: number, after?: AutomationTimeCandidate): Promise<readonly AutomationTimeCandidate[]> {
    const { productId, enteredBefore, status } = query;
    const cursor = after === undefined ? undefined : { id: after.ticketId, statusChangedAt: after.statusEnteredAt };
    const page = await this.deps.tickets.findEnteredStatusBefore({ productId, enteredBefore, statusCategory: status?.category ?? null, statusId: status?.statusId ?? null }, limit, cursor);
    return page.map((ticket) => ({ ticketId: ticket.id, statusEnteredAt: ticket.statusChangedAt }));
  }

  async change(command: AutomationTicketChangeCommand): Promise<AutomationActionOutcome> {
    const { actor, ticketId, change, correlationId } = command;
    const base = { actor, ticketId, correlationId };
    switch (change.type) {
      case 'SET_ASSIGNEE':
        return outcomeOfResult(ticketId, await this.deps.assign.execute({ ...base, assigneeId: change.agentId }), (r) => r.changed);
      case 'SET_PRIORITY':
        return outcomeOfResult(ticketId, await this.deps.changePriority.execute({ ...base, priority: change.priority }), (r) => r.changed);
      case 'SET_TOPIC':
        return outcomeOfResult(ticketId, await this.deps.changeTopic.execute({ ...base, topicId: change.topicId }), (r) => r.changed);
      case 'SET_STATUS_CATEGORY':
        return outcomeOf(ticketId, await this.deps.moveToCategory.execute({ ...base, category: change.category }));
      case 'ADD_TICKET_TAG':
      case 'REMOVE_TICKET_TAG':
        return this.changeTag(command, change.type === 'ADD_TICKET_TAG' ? { add: [change.tagId], remove: [] } : { add: [], remove: [change.tagId] });
      case 'ADD_INTERNAL_NOTE': {
        // ADR-0087 §6: a quick reply is markdown of the subset and stays so in the note (rendered with no files: a rule's note carries none, so its references
        // become their text); the text typed in the rule is plain text. Either way only ever an internal note (golden rule 1).
        const body = change.note.kind === 'TEXT' ? await this.withCustomFields(ticketId, change.note.text) : await this.render(ticketId, change.note.template, change.note.authorName);
        const bodyFormat = change.note.kind === 'TEXT' ? 'PLAIN' : 'MARKDOWN';
        // One note per action of the rule on the event: its id is derived from the key, so a redelivered or retried event finds it there.
        return outcomeOfResult(ticketId, await this.deps.addNote.execute({ ...base, body, bodyFormat, noteId: automationNoteIdOf(change.triggerEventId, command.actor.ruleId, change.actionIndex) }), (r) => r.alreadyAdded !== true);
      }
    }
  }

  /**
   * ADR-0091 §5: one tag through `ChangeTicketTags`, the use case of the change by hand. Only an ACTIVE tag of the ticket's product, to add and to remove alike: a
   * tag archived after the rule was written makes the action not applicable (`TAG_NOT_AVAILABLE`, logged in the rule's history), even where by hand removing it
   * would be allowed. Who may comes first, as in the use case: a ticket the rule does not automate is not found.
   */
  private async changeTag(command: AutomationTicketChangeCommand, tags: { readonly add: readonly string[]; readonly remove: readonly string[] }): Promise<AutomationActionOutcome> {
    const { actor, ticketId, correlationId } = command;
    const id = canonicalUuid(ticketId);
    const found = id === undefined ? None : await this.deps.tickets.findById(id);
    if (found.isNone() || !this.deps.access.automates(actor, found.unwrap())) return { outcome: 'REFUSED', code: 'TICKET_NOT_FOUND' };
    const [tagId] = [...tags.add, ...tags.remove];
    const active = await this.deps.tags.activeTagsOf(found.unwrap().productId as string, [tagId as string]); // an automated ticket has a product
    if (active.size === 0) return { outcome: 'REFUSED', code: 'TAG_NOT_AVAILABLE' };
    return outcomeOfResult(ticketId, await this.deps.changeTags.execute({ actor, ticketId, correlationId, ...tags }), (r) => r.changed);
  }

  /** Golden rule 1 (ADR-0085 §6): only ever the system notice task, for a ticket of the rule's product; the task decides, renders and sends. */
  async noticeCustomer(command: AutomationCustomerNoticeCommand): Promise<AutomationActionOutcome> {
    const id = canonicalUuid(command.ticketId);
    const found = id === undefined ? None : await this.deps.tickets.findById(id);
    if (found.isNone() || !this.deps.access.automates(command.actor, found.unwrap())) return { outcome: 'REFUSED', code: 'TICKET_NOT_FOUND' };
    const ticket = found.unwrap();
    const { ruleId } = command.actor;
    // ADR-0085 §9: the notice of a rule on «escalation created» stands for the ADR-0053 escalation notice and waits its grace time, as that notice did.
    const wait = command.event === 'ESCALATION_CREATED' ? ESCALATION_NOTICE_GRACE_MS : 0;
    const runAt = new Date(this.deps.clock.now().getTime() + wait);
    await this.deps.scheduler.schedule(automationNoticeTaskOf({ ticketId: ticket.id, ruleId, noticeKey: automationNoticeKeyOf(command.triggerEventId, ruleId) }, runAt));
    return { outcome: 'DONE' };
  }

  /**
   * ADR-0118 §13: the text of a rule's note with its `{{ticket.fields.<key>}}` filled with the ticket's values, never one the page reported (a CONTEXT field with
   * trust PAGE decides and shows nothing); a field without value, or a ticket that is gone, leaves nothing. Read now, so the note says what the ticket keeps.
   */
  private async withCustomFields(ticketId: string, text: string): Promise<string> {
    if (customFieldPlaceholderKeysOf(text).length === 0) return text;
    const id = canonicalUuid(ticketId);
    const found = id === undefined ? None : await this.deps.tickets.findById(id);
    const snapshot = found.isSome() ? found.unwrap().toSnapshot() : undefined;
    return renderCustomFieldPlaceholders(text, await this.noteCustomFieldsOf(snapshot));
  }

  /** ADR-0118 §13: the text of the values a note of a rule may show, by key: never one the page reported; none for a ticket that is gone or in triage. */
  private async noteCustomFieldsOf(snapshot: TicketSnapshot | undefined): Promise<Readonly<Record<string, string>>> {
    if (snapshot === undefined || snapshot.productId === null) return {};
    const [catalog, language] = await Promise.all([this.deps.customFields.catalogOf(snapshot.productId), this.deps.customerLanguageOf(snapshot.productId)]);
    return noteCustomFieldTextsOf(catalog, snapshot.customFields, language);
  }

  /**
   * ADR-0080 §4-§5 as on insert: the contact's first name, the number, the product's name, and for the agent the rule's name (the note's author is the rule,
   * ADR-0085 §5). A ticket that is gone renders with empty values; the note then refuses it as not found.
   */
  private async render(ticketId: string, template: string, authorName: string): Promise<string> {
    const id = canonicalUuid(ticketId);
    const found = id === undefined ? None : await this.deps.tickets.findById(id);
    const snapshot = found.isSome() ? found.unwrap().toSnapshot() : undefined;
    return renderCannedResponse(template, {
      contactFirstName: snapshot === undefined ? '' : contactFirstNameOf(snapshot.contact.displayName),
      ticketNumber: snapshot?.number ?? '',
      productName: snapshot?.productId === null || snapshot === undefined ? '' : await this.deps.productNameOf(snapshot.productId),
      agentDisplayName: authorName,
      // ADR-0118 §13: a note, so the values a rule's note may show; read only when the reply names a field.
      customFields: customFieldPlaceholderKeysOf(template).length === 0 ? {} : await this.noteCustomFieldsOf(snapshot),
    });
  }
}
