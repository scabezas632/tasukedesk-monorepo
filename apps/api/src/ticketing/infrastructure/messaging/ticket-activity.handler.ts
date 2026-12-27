import { escalationsEventSchemas, ticketingEventSchemas } from '@tasuke/contracts';
import type { z } from 'zod';
import type { EventEnvelope } from '../../../shared/application/event-envelope.js';
import type { EventHandler } from '../../../shared/application/event-handler.js';
import { PermanentHandlerError } from '../../../shared/application/permanent-handler-error.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import { importedSourceOf } from '../../domain/ticket.js';
import type { TicketActivityStore } from '../../application/ports/ticket-activity.store.js';
import type { TicketActivityActor, TicketActivityEntry, TicketActivityFact } from '../../application/ticket-activity.js';

const schemas = { ...ticketingEventSchemas, ...escalationsEventSchemas };
type EventType = keyof typeof schemas;
type Payload<T extends EventType> = z.infer<(typeof schemas)[T]>;

/** The steps of an escalation the history tells (ADR-0067 §3), each fanned out to every ticket linked to the escalation when it happened (§6). */
const ESCALATION_STEPS = {
  'escalations.escalation-opened': 'ESCALATION_OPENED',
  'escalations.escalation-taken': 'ESCALATION_TAKEN',
  'escalations.escalation-assigned': 'ESCALATION_ASSIGNED',
  'escalations.information-requested': 'ESCALATION_INFORMATION_REQUESTED',
  'escalations.information-provided': 'ESCALATION_INFORMATION_PROVIDED',
  'escalations.escalation-redirected': 'ESCALATION_REDIRECTED',
  'escalations.escalation-resolved': 'ESCALATION_RESOLVED',
  'escalations.escalation-returned': 'ESCALATION_RETURNED',
  'escalations.escalation-released': 'ESCALATION_RELEASED',
} as const;
type EscalationStep = keyof typeof ESCALATION_STEPS;

/** ADR-0110: the steps of an internal request, on the history of the ticket it was opened from. */
const INTERNAL_REQUEST_FACTS = {
  'ticketing.internal-request-opened': 'INTERNAL_REQUEST_OPENED',
  'ticketing.ticket-dependency-resolved': 'INTERNAL_REQUEST_RESOLVED',
  'ticketing.ticket-dependency-reopened': 'INTERNAL_REQUEST_REOPENED',
} as const;

/** ADR-0154 §2: how the origin ticket of an internal request ended, on the history of the dependent ticket. */
const ORIGIN_END_FACTS = { SOLVED: 'ORIGIN_TICKET_RESOLVED', CLOSED: 'ORIGIN_TICKET_CLOSED', DISCARDED: 'ORIGIN_TICKET_DISCARDED' } as const;

/**
 * Every event the history tells (ADR-0067 §3): the facts of the ticket, the steps of its escalations with linking and unlinking, assigning (ADR-0071) and the
 * release of one by an agent or because its agent was deactivated (ADR-0065), and the system's notices, SLA marks, bounces and expired attachments (ADR-0072 §9), the file an MCP client obtained (ADR-0157 §6), relating and unrelating tickets (ADR-0076 §1), the internal requests of a ticket (ADR-0110), the import of a ticket (ADR-0078 §2), a move to another product (ADR-0095 §8), the change of its tags (ADR-0091 §7), of who is in copy (ADR-0141 §7) and of its custom field values (ADR-0118 §3). Never a message or a note (they are the conversation), a reply delivery
 * nor any technical event.
 */
const TICKET_ACTIVITY_EVENT_TYPES = [
  'ticketing.ticket-opened',
  'ticketing.ticket-imported',
  'ticketing.ticket-status-changed',
  'ticketing.ticket-reopened',
  'ticketing.ticket-assigned',
  'ticketing.ticket-unassigned',
  'ticketing.ticket-priority-changed',
  'ticketing.ticket-subject-changed',
  'ticketing.ticket-company-changed',
  'ticketing.ticket-topic-changed',
  'ticketing.ticket-bulletin-changed',
  'ticketing.ticket-tags-changed',
  'ticketing.ticket-participants-changed',
  'ticketing.ticket-custom-fields-changed',
  'ticketing.ticket-discarded',
  'ticketing.ticket-restored',
  'ticketing.ticket-workflow-version-changed',
  'ticketing.ticket-triaged',
  'ticketing.ticket-moved-to-product',
  'ticketing.acknowledgement-sent',
  'ticketing.escalation-notice-sent',
  'ticketing.automation-notice-sent',
  'ticketing.not-support-notice-sent',
  'ticketing.sla-at-risk',
  'ticketing.sla-breached',
  'ticketing.reply-bounced',
  'ticketing.attachments-expired',
  'ticketing.attachment-obtained',
  'ticketing.tickets-related',
  'ticketing.tickets-unrelated',
  'ticketing.internal-request-opened',
  'ticketing.ticket-dependency-resolved',
  'ticketing.ticket-dependency-reopened',
  'ticketing.origin-ticket-ended',
  'ticketing.origin-ticket-reopened',
  ...(Object.keys(ESCALATION_STEPS) as EscalationStep[]),
  'escalations.ticket-linked',
  'escalations.ticket-unlinked',
] as const satisfies readonly EventType[];
type ActivityEventType = (typeof TICKET_ACTIVITY_EVENT_TYPES)[number];

/** A value of a custom field change as the history keeps it: the label only when the event carried one. */
const snapshotValueOf = (v: { value: string | number | boolean | string[]; label?: string | string[] | undefined } | null) => (v === null ? null : { value: v.value, ...(v.label === undefined ? {} : { label: v.label }) });

const parse = <T extends EventType>(type: T, payload: unknown): Payload<T> => {
  const parsed = (schemas[type] as z.ZodType).safeParse(payload);
  if (!parsed.success) throw new PermanentHandlerError(`The payload of ${type} breaks its contract`, 'INVALID_PAYLOAD'); // never echoes it
  return parsed.data as Payload<T>;
};

/** The system has no id of its own (its `id` is a reason); every other actor is named by its id. */
const actorOf = (event: EventEnvelope): TicketActivityActor => {
  if (event.actor.type === 'SYSTEM') return { type: 'SYSTEM', id: null };
  // ADR-0156 §11: the assistant an agent acted through travels in the actor of the event; only an agent has one.
  const via = event.actor.type === 'AGENT' ? event.actor.viaMcpClient : undefined;
  return { type: event.actor.type, id: canonicalUuid(event.actor.id) ?? null, ...(via === undefined ? {} : { viaMcpClient: via }) };
};

/** The facts an event writes, each with the ticket whose history it joins. */
function factsOf(type: ActivityEventType, payload: unknown): ReadonlyArray<readonly [string, TicketActivityFact]> {
  switch (type) {
    case 'ticketing.ticket-opened': {
      const opened = parse(type, payload);
      const originKind = opened.originKind ?? null;
      const originTicketId = opened.originTicketId ?? null;
      const born: [string, TicketActivityFact] = [opened.ticketId, { type: 'TICKET_OPENED', source: opened.source, contactId: opened.contactId, originKind, originTicketId }];
      // ADR-0067 §6: a split writes in both tickets; the original names the ticket its message became.
      const originMessageId = opened.originMessageId ?? null;
      if (originKind !== 'SPLIT' || originTicketId === null || originMessageId === null) return [born];
      return [born, [originTicketId, { type: 'TICKET_SPLIT', newTicketId: opened.ticketId, messageId: originMessageId }]];
    }
    case 'ticketing.ticket-imported': {
      // ADR-0078 §2: «Importado desde Zendesk #12345». The contract already holds the key to its pattern, so a key that is not one is a broken payload.
      const imported = parse(type, payload);
      const source = importedSourceOf(imported.importedFrom, imported.externalId);
      if (source === undefined) throw new PermanentHandlerError(`The payload of ${type} breaks its contract`, 'INVALID_PAYLOAD');
      return [[imported.ticketId, { type: 'TICKET_IMPORTED', ...source }]];
    }
    case 'ticketing.ticket-status-changed': {
      const moved = parse(type, payload);
      const fact = { type: 'STATUS_CHANGED', fromStatusId: moved.fromStatusId, toStatusId: moved.toStatusId, fromCategory: moved.from, toCategory: moved.to } as const;
      // ADR-0110 §3: «resuelto con solicitudes abiertas», by the dependent tickets' ids.
      return [[moved.ticketId, moved.openDependencyTicketIds === undefined ? fact : { ...fact, openDependencyTicketIds: [...moved.openDependencyTicketIds] }]];
    }
    case 'ticketing.ticket-reopened': {
      const moved = parse(type, payload);
      return [[moved.ticketId, { type: 'STATUS_CHANGED', fromStatusId: moved.fromStatusId, toStatusId: moved.toStatusId, fromCategory: moved.from, toCategory: moved.to }]];
    }
    case 'ticketing.ticket-assigned': {
      const assigned = parse(type, payload);
      return [[assigned.ticketId, { type: 'TICKET_ASSIGNED', fromAgentId: assigned.from, toAgentId: assigned.to }]];
    }
    case 'ticketing.ticket-unassigned': {
      const unassigned = parse(type, payload);
      return [[unassigned.ticketId, { type: 'TICKET_UNASSIGNED', fromAgentId: unassigned.from }]];
    }
    case 'ticketing.ticket-priority-changed': {
      const changed = parse(type, payload);
      return [[changed.ticketId, { type: 'PRIORITY_CHANGED', from: changed.from, to: changed.to }]];
    }
    case 'ticketing.ticket-subject-changed':
      return [[parse(type, payload).ticketId, { type: 'SUBJECT_CHANGED' }]];
    case 'ticketing.ticket-company-changed': {
      const changed = parse(type, payload);
      return [[changed.ticketId, { type: 'COMPANY_CHANGED', fromCompanyId: changed.from, toCompanyId: changed.to }]];
    }
    case 'ticketing.ticket-topic-changed': {
      const changed = parse(type, payload);
      return [[changed.ticketId, { type: 'TOPIC_CHANGED', fromTopicId: changed.from, toTopicId: changed.to }]];
    }
    case 'ticketing.ticket-bulletin-changed': {
      const { ticketId, bulletinId, previousBulletinId } = parse(type, payload);
      if (bulletinId !== null) return [[ticketId, { type: 'BULLETIN_LINKED', bulletinId }]]; // in the place of another one: only the new one is told
      return previousBulletinId === null ? [] : [[ticketId, { type: 'BULLETIN_UNLINKED', bulletinId: previousBulletinId }]];
    }
    case 'ticketing.ticket-tags-changed': {
      const changed = parse(type, payload);
      return [[changed.ticketId, { type: 'TAGS_CHANGED', addedTagIds: changed.added, removedTagIds: changed.removed }]];
    }
    case 'ticketing.ticket-participants-changed': {
      const changed = parse(type, payload); // ADR-0141 §7: how many, never which
      return [[changed.ticketId, { type: 'PARTICIPANTS_CHANGED', addedCount: changed.addedCount, removedCount: changed.removedCount }]];
    }
    case 'ticketing.ticket-custom-fields-changed': {
      // ADR-0118 §3: the history keeps the values, as the panel tells them to the agents; no integration and no log line reads this projection's rows.
      const changed = parse(type, payload);
      return [[changed.ticketId, { type: 'CUSTOM_FIELDS_CHANGED', changes: changed.changes.map((c) => ({ fieldId: c.fieldId, key: c.key, from: snapshotValueOf(c.from), to: snapshotValueOf(c.to) })), ...(changed.origin === undefined ? {} : { origin: changed.origin }) }]];
    }
    case 'ticketing.ticket-discarded': {
      const discarded = parse(type, payload);
      return [[discarded.ticketId, { type: 'TICKET_DISCARDED', reason: discarded.reason, previousStatusId: discarded.previousStatusId }]];
    }
    case 'ticketing.ticket-restored': {
      const restored = parse(type, payload);
      return [[restored.ticketId, { type: 'TICKET_RESTORED', statusId: restored.statusId }]];
    }
    case 'ticketing.ticket-workflow-version-changed': {
      // ADR-0142 §6: only the two numbers; the pass that caused it is the correlation of the event, not a line of the history.
      const changed = parse(type, payload);
      return [[changed.ticketId, { type: 'WORKFLOW_VERSION_CHANGED', fromVersion: changed.from, toVersion: changed.to }]];
    }
    case 'ticketing.ticket-triaged': {
      const triaged = parse(type, payload);
      return [[triaged.ticketId, { type: 'TICKET_TRIAGED', productId: triaged.productId, ownerTeamId: triaged.ownerTeamId, statusId: triaged.statusId }]];
    }
    case 'ticketing.ticket-moved-to-product': {
      // ADR-0095 §8: the move joins both histories, each naming the other ticket and its product; the notes of the reason are the conversation, never a line.
      const move = parse(type, payload);
      return [
        [move.fromTicketId, { type: 'TICKET_MOVED_TO_PRODUCT', toTicketId: move.toTicketId, toProductId: move.toProductId }],
        [move.toTicketId, { type: 'TICKET_MOVED_FROM_PRODUCT', fromTicketId: move.fromTicketId, fromProductId: move.fromProductId }],
      ];
    }
    case 'ticketing.acknowledgement-sent':
      return [[parse(type, payload).ticketId, { type: 'ACKNOWLEDGEMENT_SENT' }]];
    case 'ticketing.escalation-notice-sent':
      return [[parse(type, payload).ticketId, { type: 'ESCALATION_NOTICE_SENT' }]];
    case 'ticketing.automation-notice-sent': {
      const { ticketId, ruleId } = parse(type, payload);
      return [[ticketId, { type: 'AUTOMATION_NOTICE_SENT', ruleId }]];
    }
    case 'ticketing.not-support-notice-sent':
      return [[parse(type, payload).ticketId, { type: 'NOT_SUPPORT_NOTICE_SENT' }]];
    case 'ticketing.sla-at-risk':
    case 'ticketing.sla-breached': {
      const mark = parse(type, payload);
      return [[mark.ticketId, { type: type === 'ticketing.sla-at-risk' ? 'SLA_AT_RISK' : 'SLA_BREACHED', clock: mark.clock, targetMinutes: mark.targetMinutes ?? null }]];
    }
    case 'ticketing.reply-bounced': {
      const bounced = parse(type, payload);
      return [[bounced.ticketId, { type: 'REPLY_BOUNCED', messageId: bounced.messageId, reason: bounced.reason }]];
    }
    case 'ticketing.attachments-expired': {
      const expired = parse(type, payload); // ADR-0072 §9: how many, never which names
      return [[expired.ticketId, { type: 'ATTACHMENTS_EXPIRED', count: expired.count }]];
    }
    case 'ticketing.attachment-obtained': {
      // ADR-0157 §6: the file by id and its name at that moment, for the agents who read the history; the client rides in the actor (`actorOf`), as ADR-0156 §11's.
      const obtained = parse(type, payload);
      return [[obtained.ticketId, { type: 'ATTACHMENT_OBTAINED', attachmentId: obtained.attachmentId, fileName: obtained.fileName }]];
    }
    case 'ticketing.tickets-related':
    case 'ticketing.tickets-unrelated': {
      // ADR-0076 §1: the relation is symmetric, so the fact is on both tickets, each naming the other.
      const pair = parse(type, payload);
      const factType = type === 'ticketing.tickets-related' ? 'TICKET_RELATED' : 'TICKET_UNRELATED';
      return [
        [pair.ticketId, { type: factType, relatedTicketId: pair.relatedTicketId }],
        [pair.relatedTicketId, { type: factType, relatedTicketId: pair.ticketId }],
      ];
    }
    case 'ticketing.internal-request-opened':
    case 'ticketing.ticket-dependency-resolved':
    case 'ticketing.ticket-dependency-reopened': {
      // ADR-0110: told on the ORIGIN ticket only, by the dependent ticket and its product; the dependent ticket tells its own facts.
      const request = parse(type, payload);
      return [[request.originTicketId, { type: INTERNAL_REQUEST_FACTS[type], dependentTicketId: request.dependentTicketId, dependentProductId: request.dependentProductId }]];
    }
    case 'ticketing.origin-ticket-ended': {
      // ADR-0154 §2: told on the DEPENDENT ticket only, by the origin ticket and its product.
      const ended = parse(type, payload);
      return [[ended.dependentTicketId, { type: ORIGIN_END_FACTS[ended.state], originTicketId: ended.originTicketId, originProductId: ended.originProductId }]];
    }
    case 'ticketing.origin-ticket-reopened': {
      const reopened = parse(type, payload);
      return [[reopened.dependentTicketId, { type: 'ORIGIN_TICKET_REOPENED', originTicketId: reopened.originTicketId, originProductId: reopened.originProductId }]];
    }
    case 'escalations.ticket-linked':
    case 'escalations.ticket-unlinked': {
      // ADR-0067 §6: only on the ticket that was linked or unlinked; the escalation's earlier facts are not copied to it (§3).
      const link = parse(type, payload);
      return [[link.ticketId, { type: type === 'escalations.ticket-linked' ? 'TICKET_LINKED' : 'TICKET_UNLINKED', escalationId: link.escalationId, teamId: link.teamId }]];
    }
    default:
      return escalationStepFacts(type, payload);
  }
}

function escalationStepFacts(type: EscalationStep, payload: unknown): ReadonlyArray<readonly [string, TicketActivityFact]> {
  const step = parse(type, payload);
  const escalation = { escalationId: step.escalationId, teamId: step.teamId };
  const fact: TicketActivityFact = (() => {
    switch (type) {
      case 'escalations.escalation-taken':
        return { type: 'ESCALATION_TAKEN', ...escalation, agentId: (step as Payload<typeof type>).agentId };
      case 'escalations.escalation-assigned': {
        const { agentId, previousAgentId } = step as Payload<typeof type>;
        return { type: 'ESCALATION_ASSIGNED', ...escalation, agentId, previousAgentId };
      }
      case 'escalations.escalation-released': {
        // ADR-0071 §9: who released it; a release recorded before (the system's, ADR-0065) names nobody.
        const { agentId, releasedBy } = step as Payload<typeof type>;
        return { type: 'ESCALATION_RELEASED', ...escalation, agentId, releasedBy: releasedBy ?? null };
      }
      case 'escalations.information-requested':
      case 'escalations.information-provided':
        return { type: ESCALATION_STEPS[type], ...escalation, requestId: (step as Payload<typeof type>).requestId };
      case 'escalations.escalation-redirected':
        return { type: 'ESCALATION_REDIRECTED', ...escalation, fromTeamId: (step as Payload<typeof type>).fromTeamId };
      default:
        return { type: ESCALATION_STEPS[type], ...escalation };
    }
  })();
  // ADR-0067 §6: every ticket linked to the escalation at the time of the event.
  return step.ticketIds.map((ticketId) => [ticketId, fact] as const);
}

/**
 * ADR-0067 §6: feeds `ticket_activity` from the outbox, one line per ticket and event, already in the shape of the contract. It runs inside the inbox
 * transaction of its consumer name, so a redelivered event writes nothing more (and the store's upsert on ticket and event is the belt next to those braces).
 * Ids and codes only (golden rules 2 and 7): what each event carries beyond them never reaches a line. In Phase 2 this body becomes a RabbitMQ consumer.
 *
 * OPEN POINT (as the audit's): rebuilding the projection from the retained outbox needs the inbox rows of the consumer `ticket-activity` reset first.
 */
export class TicketActivityHandler implements EventHandler {
  /** Part of the inbox key. Never rename it. */
  readonly consumer = 'ticket-activity';
  readonly eventTypes: readonly string[] = TICKET_ACTIVITY_EVENT_TYPES;

  constructor(private readonly store: TicketActivityStore) {}

  async handle(event: EventEnvelope): Promise<void> {
    if (!(TICKET_ACTIVITY_EVENT_TYPES as readonly string[]).includes(event.type)) throw new PermanentHandlerError(`${event.type} is not a fact of a ticket's history`, 'UNSUPPORTED_EVENT');
    const actor = actorOf(event);
    const entries: TicketActivityEntry[] = factsOf(event.type as ActivityEventType, event.payload).map(([ticketId, fact]) => ({ ticketId, eventId: event.id, occurredAt: event.occurredAt, actor, fact }));
    await this.store.append(entries);
  }
}
