import { escalationsEventSchemas, ticketingEventSchemas } from '@tasuke/contracts';
import { describe, expect, it } from 'vitest';
import { InMemoryTicketActivity } from '../../../../../test/in-memory/in-memory-ticket-activity.js';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { EventEnvelope } from '../../../../shared/application/event-envelope.js';
import { PermanentHandlerError } from '../../../../shared/application/permanent-handler-error.js';
import { TICKET_THREAD_EVENT_TYPES } from '../../../../shared/application/ticket-thread-events.js';
import type { ActorSummary } from '../../../../shared/kernel/actor-ref.js';
import type { TicketActivityEntry } from '../../../application/ticket-activity.js';
import { TicketActivityHandler } from '../ticket-activity.handler.js';

const TICKET = '00000000-0000-7000-8000-0000000000c1';
const OTHER_TICKET = '00000000-0000-7000-8000-0000000000c2';
const THIRD_TICKET = '00000000-0000-7000-8000-0000000000c3';
const PRODUCT = '00000000-0000-7000-8000-0000000000a1';
const MESSAGE = '00000000-0000-7000-8000-0000000000d1';
const AGENT = '00000000-0000-7000-8000-0000000000e1';
const OTHER_AGENT = '00000000-0000-7000-8000-0000000000e2';
const CONTACT = '00000000-0000-7000-8000-0000000000e3';
const STATUS = '00000000-0000-7000-8000-0000000000b1';
const OTHER_STATUS = '00000000-0000-7000-8000-0000000000b2';
const TEAM = '00000000-0000-7000-8000-0000000000b3';
const OTHER_TEAM = '00000000-0000-7000-8000-0000000000b4';
const TOPIC = '00000000-0000-7000-8000-0000000000b5';
const COMPANY = '00000000-0000-7000-8000-0000000000b6';
const ESCALATION = '00000000-0000-7000-8000-0000000000f2';
const REQUEST = '00000000-0000-7000-8000-0000000000f3';
const EVENT = '00000000-0000-7000-8000-0000000000f1';
const AT = new Date('2026-10-18T16:40:00.000Z');
const BY_AGENT: ActorSummary = { type: 'AGENT', id: AGENT };

const envelope = (type: string, payload: Record<string, unknown>, actor: ActorSummary = BY_AGENT): EventEnvelope => ({
  id: EVENT,
  type,
  schemaVersion: 1,
  occurredAt: AT,
  aggregateType: type.startsWith('escalations.') ? 'Escalation' : 'Ticket',
  aggregateId: TICKET,
  aggregateVersion: 3,
  tenantId: TEST_TENANT_ID,
  productId: PRODUCT,
  actor,
  correlationId: 'corr-1',
  causationId: 'cause-1',
  payload,
});

const project = async (event: EventEnvelope): Promise<readonly TicketActivityEntry[]> => {
  const store = new InMemoryTicketActivity();
  await new TicketActivityHandler(store).handle(event);
  return store.entries;
};
const line = (fact: TicketActivityEntry['fact'], ticketId = TICKET, actor: TicketActivityEntry['actor'] = BY_AGENT): TicketActivityEntry => ({ ticketId, eventId: EVENT, occurredAt: AT, actor, fact });
const leg = { escalationId: ESCALATION, productId: PRODUCT, ticketIds: [TICKET], teamId: TEAM, level: 2 };

describe('TicketActivityHandler (ADR-0067 §3, §6)', () => {
  describe('the MCP client of the actor (ADR-0156 §11)', () => {
    const changed = { ticketId: TICKET, productId: PRODUCT, from: 'NORMAL', to: 'HIGH' };

    it('stores it on the actor of the fact an agent made through an AI assistant', async () => {
      const entries = await project(envelope('ticketing.ticket-priority-changed', changed, { type: 'AGENT', id: AGENT, viaMcpClient: 'claude' }));
      expect(entries.map((entry) => entry.actor)).toEqual([{ type: 'AGENT', id: AGENT, viaMcpClient: 'claude' }]);
    });

    it('stores the client on an ATTACHMENT_OBTAINED fact, with the file and its name (ADR-0157 §6)', async () => {
      const obtained = { ticketId: TICKET, productId: PRODUCT, attachmentId: MESSAGE, fileName: 'crash-log.txt' };
      const entries = await project(envelope('ticketing.attachment-obtained', obtained, { type: 'AGENT', id: AGENT, viaMcpClient: 'claude' }));
      expect(entries).toEqual([line({ type: 'ATTACHMENT_OBTAINED', attachmentId: MESSAGE, fileName: 'crash-log.txt' }, TICKET, { type: 'AGENT', id: AGENT, viaMcpClient: 'claude' })]);
    });

    it('never marks a fact whose actor is not an agent, even with a stray client key', async () => {
      const stray = { type: 'AUTOMATION', id: AGENT, viaMcpClient: 'claude' } as ActorSummary;
      const entries = await project(envelope('ticketing.ticket-priority-changed', changed, stray));
      expect(entries.map((entry) => entry.actor)).toStrictEqual([{ type: 'AUTOMATION', id: AGENT }]);
    });

    it('writes no key for an agent without one, as before', async () => {
      const entries = await project(envelope('ticketing.ticket-priority-changed', changed));
      expect(entries.map((entry) => entry.actor)).toStrictEqual([{ type: 'AGENT', id: AGENT }]);
    });
  });

  it('consumes under the stable name "ticket-activity"', () => {
    expect(new TicketActivityHandler(new InMemoryTicketActivity()).consumer).toBe('ticket-activity');
  });

  it.each<[string, Record<string, unknown>, TicketActivityEntry['fact']]>([
    ['ticketing.ticket-status-changed', { ticketId: TICKET, productId: PRODUCT, fromStatusId: STATUS, toStatusId: OTHER_STATUS, from: 'NEW', to: 'OPEN', workflowVersion: 2 }, { type: 'STATUS_CHANGED', fromStatusId: STATUS, toStatusId: OTHER_STATUS, fromCategory: 'NEW', toCategory: 'OPEN' }],
    // ADR-0110 §3: resolved with open dependencies after the confirmation, by the dependent tickets' ids.
    [
      'ticketing.ticket-status-changed',
      { ticketId: TICKET, productId: PRODUCT, fromStatusId: STATUS, toStatusId: OTHER_STATUS, from: 'OPEN', to: 'SOLVED', workflowVersion: 2, resolutionCycle: 1, openDependencyTicketIds: [OTHER_TICKET] },
      { type: 'STATUS_CHANGED', fromStatusId: STATUS, toStatusId: OTHER_STATUS, fromCategory: 'OPEN', toCategory: 'SOLVED', openDependencyTicketIds: [OTHER_TICKET] },
    ],
    ['ticketing.ticket-reopened', { ticketId: TICKET, productId: PRODUCT, fromStatusId: STATUS, toStatusId: OTHER_STATUS, from: 'SOLVED', to: 'OPEN', workflowVersion: 2, messageId: MESSAGE, resolutionCycle: 1 }, { type: 'STATUS_CHANGED', fromStatusId: STATUS, toStatusId: OTHER_STATUS, fromCategory: 'SOLVED', toCategory: 'OPEN' }],
    ['ticketing.ticket-assigned', { ticketId: TICKET, productId: PRODUCT, from: null, to: OTHER_AGENT }, { type: 'TICKET_ASSIGNED', fromAgentId: null, toAgentId: OTHER_AGENT }],
    ['ticketing.ticket-unassigned', { ticketId: TICKET, productId: PRODUCT, from: OTHER_AGENT }, { type: 'TICKET_UNASSIGNED', fromAgentId: OTHER_AGENT }],
    ['ticketing.ticket-priority-changed', { ticketId: TICKET, productId: PRODUCT, from: 'NORMAL', to: 'URGENT' }, { type: 'PRIORITY_CHANGED', from: 'NORMAL', to: 'URGENT' }],
    ['ticketing.ticket-subject-changed', { ticketId: TICKET, productId: PRODUCT }, { type: 'SUBJECT_CHANGED' }],
    ['ticketing.ticket-company-changed', { ticketId: TICKET, productId: PRODUCT, from: COMPANY, to: null }, { type: 'COMPANY_CHANGED', fromCompanyId: COMPANY, toCompanyId: null }],
    ['ticketing.ticket-topic-changed', { ticketId: TICKET, productId: PRODUCT, from: null, to: TOPIC }, { type: 'TOPIC_CHANGED', fromTopicId: null, toTopicId: TOPIC }],
    // ADR-0173 §5: linked to a bulletin of Shirase, to another in its place, and to none any more: one line each, by id.
    ['ticketing.ticket-bulletin-changed', { ticketId: TICKET, productId: PRODUCT, bulletinId: TOPIC, previousBulletinId: null }, { type: 'BULLETIN_LINKED', bulletinId: TOPIC }],
    ['ticketing.ticket-bulletin-changed', { ticketId: TICKET, productId: PRODUCT, bulletinId: TOPIC, previousBulletinId: STATUS }, { type: 'BULLETIN_LINKED', bulletinId: TOPIC }],
    ['ticketing.ticket-bulletin-changed', { ticketId: TICKET, productId: PRODUCT, bulletinId: null, previousBulletinId: TOPIC }, { type: 'BULLETIN_UNLINKED', bulletinId: TOPIC }],
    // ADR-0091 §7: who, which tags entered and which left, by id.
    ['ticketing.ticket-tags-changed', { ticketId: TICKET, productId: PRODUCT, added: [TOPIC], removed: [STATUS] }, { type: 'TAGS_CHANGED', addedTagIds: [TOPIC], removedTagIds: [STATUS] }],
    // ADR-0141 §7: who, and how many addresses entered and left the copy, never which.
    ['ticketing.ticket-participants-changed', { ticketId: TICKET, productId: PRODUCT, addedCount: 2, removedCount: 1 }, { type: 'PARTICIPANTS_CHANGED', addedCount: 2, removedCount: 1 }],
    // ADR-0118 §3: who, and each field by id and key with the value before and after.
    [
      'ticketing.ticket-custom-fields-changed',
      { ticketId: TICKET, productId: PRODUCT, changes: [{ fieldId: TOPIC, key: 'platform', from: { value: 'web', label: 'Web' }, to: { value: 'app', label: 'App móvil' } }] },
      { type: 'CUSTOM_FIELDS_CHANGED', changes: [{ fieldId: TOPIC, key: 'platform', from: { value: 'web', label: 'Web' }, to: { value: 'app', label: 'App móvil' } }] },
    ],
    // ADR-0143 §11: a FILE field changes by the ids of its files (the id list as the value), never a name or an address; the line stores them as they are.
    [
      'ticketing.ticket-custom-fields-changed',
      { ticketId: TICKET, productId: PRODUCT, changes: [{ fieldId: TOPIC, key: 'drawings', from: { value: [MESSAGE] }, to: { value: [MESSAGE, CONTACT] } }] },
      { type: 'CUSTOM_FIELDS_CHANGED', changes: [{ fieldId: TOPIC, key: 'drawings', from: { value: [MESSAGE] }, to: { value: [MESSAGE, CONTACT] } }] },
    ],
    // ADR-0145 §7: the customer answered through the link of a request; the line says so.
    [
      'ticketing.ticket-custom-fields-changed',
      { ticketId: TICKET, productId: PRODUCT, changes: [{ fieldId: TOPIC, key: 'invoice', from: null, to: { value: 'F-1' } }], origin: 'FIELD_REQUEST' },
      { type: 'CUSTOM_FIELDS_CHANGED', changes: [{ fieldId: TOPIC, key: 'invoice', from: null, to: { value: 'F-1' } }], origin: 'FIELD_REQUEST' },
    ],
    ['ticketing.ticket-discarded', { ticketId: TICKET, productId: null, reason: 'NOT_SUPPORT', previousStatusId: null }, { type: 'TICKET_DISCARDED', reason: 'NOT_SUPPORT', previousStatusId: null }],
    ['ticketing.ticket-restored', { ticketId: TICKET, productId: PRODUCT, statusId: STATUS, workflowVersion: 2 }, { type: 'TICKET_RESTORED', statusId: STATUS }],
    // ADR-0142 §6: a pass moved the ticket to the current workflow version; the numbers only.
    ['ticketing.ticket-workflow-version-changed', { ticketId: TICKET, productId: PRODUCT, from: 1, to: 3, migrationId: PRODUCT }, { type: 'WORKFLOW_VERSION_CHANGED', fromVersion: 1, toVersion: 3 }],
    ['ticketing.ticket-triaged', { ticketId: TICKET, productId: PRODUCT, ownerTeamId: TEAM, statusId: STATUS, workflowVersion: 2 }, { type: 'TICKET_TRIAGED', productId: PRODUCT, ownerTeamId: TEAM, statusId: STATUS }],
    ['ticketing.acknowledgement-sent', { ticketId: TICKET, productId: PRODUCT }, { type: 'ACKNOWLEDGEMENT_SENT' }],
    ['ticketing.escalation-notice-sent', { ticketId: TICKET, productId: PRODUCT }, { type: 'ESCALATION_NOTICE_SENT' }],
    ['ticketing.automation-notice-sent', { ticketId: TICKET, productId: PRODUCT, ruleId: PRODUCT }, { type: 'AUTOMATION_NOTICE_SENT', ruleId: PRODUCT }],
    ['ticketing.not-support-notice-sent', { ticketId: TICKET, productId: PRODUCT }, { type: 'NOT_SUPPORT_NOTICE_SENT' }],
    ['ticketing.sla-at-risk', { ticketId: TICKET, productId: PRODUCT, clock: 'FIRST_RESPONSE', targetMinutes: 480 }, { type: 'SLA_AT_RISK', clock: 'FIRST_RESPONSE', targetMinutes: 480 }],
    ['ticketing.sla-breached', { ticketId: TICKET, productId: PRODUCT, clock: 'RESOLUTION', targetMinutes: 1620 }, { type: 'SLA_BREACHED', clock: 'RESOLUTION', targetMinutes: 1620 }],
    ['ticketing.reply-bounced', { ticketId: TICKET, productId: PRODUCT, messageId: MESSAGE, authorId: AGENT, contactId: CONTACT, reason: 'MAILBOX_FULL' }, { type: 'REPLY_BOUNCED', messageId: MESSAGE, reason: 'MAILBOX_FULL' }],
    // ADR-0072 §9: how many files expired, never which names nor the bytes.
    ['ticketing.attachments-expired', { ticketId: TICKET, attachmentIds: [MESSAGE, CONTACT], count: 2, bytes: 4096, startsFrom: 'UPLOADED' }, { type: 'ATTACHMENTS_EXPIRED', count: 2 }],
    // ADR-0157 §6: the file by id and the name it had when an MCP client obtained it.
    ['ticketing.attachment-obtained', { ticketId: TICKET, productId: PRODUCT, attachmentId: MESSAGE, fileName: 'crash-log.txt' }, { type: 'ATTACHMENT_OBTAINED', attachmentId: MESSAGE, fileName: 'crash-log.txt' }],
  ])('writes %s as one line of its ticket', async (type, payload, fact) => {
    expect(await project(envelope(type, payload))).toEqual([line(fact)]);
  });

  it('writes an SLA mark recorded before its target travelled with no target', async () => {
    expect(await project(envelope('ticketing.sla-breached', { ticketId: TICKET, productId: PRODUCT, clock: 'RESOLUTION' }))).toEqual([line({ type: 'SLA_BREACHED', clock: 'RESOLUTION', targetMinutes: null })]);
  });

  it('writes a ticket opened by a request of its own, with its channel and contact by id', async () => {
    const opened = { ticketId: TICKET, productId: PRODUCT, ownerTeamId: TEAM, statusId: STATUS, workflowVersion: 1, priority: 'NORMAL', source: 'EMAIL', contactId: CONTACT, topicId: null, messageId: MESSAGE, originKind: null, originTicketId: null, originMessageId: null };
    const actor: ActorSummary = { type: 'CONTACT', id: CONTACT };
    expect(await project(envelope('ticketing.ticket-opened', opened, actor))).toEqual([line({ type: 'TICKET_OPENED', source: 'EMAIL', contactId: CONTACT, originKind: null, originTicketId: null }, TICKET, actor)]);
    // An event written before ADR-0035 has no origin keys at all.
    const older = Object.fromEntries(Object.entries(opened).filter(([key]) => !key.startsWith('origin')));
    expect((await project(envelope('ticketing.ticket-opened', older, actor)))[0]?.fact).toMatchObject({ originKind: null, originTicketId: null });
  });

  it('writes a split on both tickets: the new one names where it came from, the original the ticket it gave (ADR-0035)', async () => {
    const split = { ticketId: OTHER_TICKET, productId: PRODUCT, ownerTeamId: TEAM, statusId: STATUS, workflowVersion: 1, priority: 'NORMAL', source: 'EMAIL', contactId: CONTACT, topicId: null, messageId: MESSAGE, originKind: 'SPLIT', originTicketId: TICKET, originMessageId: MESSAGE };
    expect(await project(envelope('ticketing.ticket-opened', split))).toEqual([
      line({ type: 'TICKET_OPENED', source: 'EMAIL', contactId: CONTACT, originKind: 'SPLIT', originTicketId: TICKET }, OTHER_TICKET),
      line({ type: 'TICKET_SPLIT', newTicketId: OTHER_TICKET, messageId: MESSAGE }, TICKET),
    ]);
  });

  it('writes a follow-up on the new ticket only', async () => {
    const followUp = { ticketId: OTHER_TICKET, productId: PRODUCT, ownerTeamId: TEAM, statusId: STATUS, workflowVersion: 1, priority: 'NORMAL', source: 'WEB', contactId: CONTACT, topicId: null, messageId: MESSAGE, originKind: 'FOLLOW_UP', originTicketId: TICKET, originMessageId: null };
    expect((await project(envelope('ticketing.ticket-opened', followUp))).map((entry) => [entry.ticketId, entry.fact.type])).toEqual([[OTHER_TICKET, 'TICKET_OPENED']]);
  });

  it.each<[string, Record<string, unknown>, TicketActivityEntry['fact']]>([
    ['escalations.escalation-opened', { ...leg, ownerTeamId: OTHER_TEAM }, { type: 'ESCALATION_OPENED', escalationId: ESCALATION, teamId: TEAM }],
    ['escalations.escalation-taken', { ...leg, agentId: OTHER_AGENT }, { type: 'ESCALATION_TAKEN', escalationId: ESCALATION, teamId: TEAM, agentId: OTHER_AGENT }],
    ['escalations.information-requested', { ...leg, ownerTeamId: OTHER_TEAM, requestId: REQUEST }, { type: 'ESCALATION_INFORMATION_REQUESTED', escalationId: ESCALATION, teamId: TEAM, requestId: REQUEST }],
    ['escalations.information-provided', { ...leg, requestId: REQUEST }, { type: 'ESCALATION_INFORMATION_PROVIDED', escalationId: ESCALATION, teamId: TEAM, requestId: REQUEST }],
    ['escalations.escalation-redirected', { ...leg, fromTeamId: OTHER_TEAM, redirectCount: 1 }, { type: 'ESCALATION_REDIRECTED', escalationId: ESCALATION, teamId: TEAM, fromTeamId: OTHER_TEAM }],
    ['escalations.escalation-resolved', leg, { type: 'ESCALATION_RESOLVED', escalationId: ESCALATION, teamId: TEAM }],
    ['escalations.escalation-returned', leg, { type: 'ESCALATION_RETURNED', escalationId: ESCALATION, teamId: TEAM }],
    // ADR-0065: a release recorded before ADR-0071 names nobody who released it (the system).
    ['escalations.escalation-released', { ...leg, agentId: OTHER_AGENT }, { type: 'ESCALATION_RELEASED', escalationId: ESCALATION, teamId: TEAM, agentId: OTHER_AGENT, releasedBy: null }],
    // ADR-0071 §9: «X soltó la derivación que tenía Y».
    ['escalations.escalation-released', { ...leg, agentId: OTHER_AGENT, releasedBy: AGENT }, { type: 'ESCALATION_RELEASED', escalationId: ESCALATION, teamId: TEAM, agentId: OTHER_AGENT, releasedBy: AGENT }],
    // ADR-0071 §4: who assigned it (the actor), the new taker and the one it had.
    ['escalations.escalation-assigned', { ...leg, agentId: OTHER_AGENT, previousAgentId: AGENT }, { type: 'ESCALATION_ASSIGNED', escalationId: ESCALATION, teamId: TEAM, agentId: OTHER_AGENT, previousAgentId: AGENT }],
    ['escalations.escalation-assigned', { ...leg, agentId: OTHER_AGENT, previousAgentId: null }, { type: 'ESCALATION_ASSIGNED', escalationId: ESCALATION, teamId: TEAM, agentId: OTHER_AGENT, previousAgentId: null }],
  ])('fans %s out to every ticket linked when it happened', async (type, payload, fact) => {
    const entries = await project(envelope(type, { ...payload, ticketIds: [TICKET, OTHER_TICKET, THIRD_TICKET] }));
    expect(entries).toEqual([line(fact, TICKET), line(fact, OTHER_TICKET), line(fact, THIRD_TICKET)]);
  });

  it.each([
    ['escalations.ticket-linked', 'TICKET_LINKED'],
    ['escalations.ticket-unlinked', 'TICKET_UNLINKED'],
  ] as const)('writes %s on its own ticket only', async (type, factType) => {
    const entries = await project(envelope(type, { escalationId: ESCALATION, productId: PRODUCT, ticketId: OTHER_TICKET, windowKey: ESCALATION, teamId: TEAM }));
    expect(entries).toEqual([line({ type: factType, escalationId: ESCALATION, teamId: TEAM }, OTHER_TICKET)]);
  });

  // ADR-0076 §1: a relation is symmetric, so the fact is on both tickets, each naming the other.
  it.each([
    ['ticketing.tickets-related', 'TICKET_RELATED'],
    ['ticketing.tickets-unrelated', 'TICKET_UNRELATED'],
  ] as const)('writes %s on both tickets, each naming the other', async (type, factType) => {
    const entries = await project(envelope(type, { ticketId: TICKET, relatedTicketId: OTHER_TICKET, productId: PRODUCT }));
    expect(entries).toEqual([line({ type: factType, relatedTicketId: OTHER_TICKET }, TICKET), line({ type: factType, relatedTicketId: TICKET }, OTHER_TICKET)]);
  });

  it('writes an unrelate by the system (the owner help desk changed) without an actor id', async () => {
    const entries = await project(envelope('ticketing.tickets-unrelated', { ticketId: TICKET, relatedTicketId: OTHER_TICKET, productId: PRODUCT }, { type: 'SYSTEM', id: 'owner-team-changed' }));
    expect(entries.map((entry) => entry.actor)).toEqual([{ type: 'SYSTEM', id: null }, { type: 'SYSTEM', id: null }]);
  });

  it('keeps relating, unrelating and the common reply out of the ticket threads: Slack does not reflect them (ADR-0076 §6)', () => {
    for (const type of ['ticketing.tickets-related', 'ticketing.tickets-unrelated', 'ticketing.common-reply-requested']) expect(TICKET_THREAD_EVENT_TYPES).not.toContain(type);
  });

  // ADR-0095 §8: a move joins the two tickets in their histories, «Movido a XYZ-12» on the origin and «Movido desde ABC-77» on the new one, by ids only.
  it('writes a move on both tickets, each naming the other and its product, and never the notes of the reason', async () => {
    const payload = { fromTicketId: TICKET, toTicketId: OTHER_TICKET, fromProductId: PRODUCT, toProductId: OTHER_TEAM, fromNoteId: MESSAGE, toNoteId: REQUEST };
    expect(await project(envelope('ticketing.ticket-moved-to-product', payload))).toEqual([
      line({ type: 'TICKET_MOVED_TO_PRODUCT', toTicketId: OTHER_TICKET, toProductId: OTHER_TEAM }, TICKET),
      line({ type: 'TICKET_MOVED_FROM_PRODUCT', fromTicketId: TICKET, fromProductId: PRODUCT }, OTHER_TICKET),
    ]);
  });

  // ADR-0110: the internal requests of a ticket are told on the ORIGIN ticket only, by the dependent ticket and its product; the dependent ticket's own history tells its own facts.
  it.each([
    ['ticketing.internal-request-opened', 'INTERNAL_REQUEST_OPENED', BY_AGENT, BY_AGENT],
    ['ticketing.ticket-dependency-resolved', 'INTERNAL_REQUEST_RESOLVED', { type: 'SYSTEM', id: 'ticket-dependency-lifecycle' }, { type: 'SYSTEM', id: null }],
    ['ticketing.ticket-dependency-reopened', 'INTERNAL_REQUEST_REOPENED', { type: 'SYSTEM', id: 'ticket-dependency-lifecycle' }, { type: 'SYSTEM', id: null }],
  ] as const)('writes %s on the origin ticket, by ids only', async (type, factType, actor, written) => {
    const payload = { originTicketId: TICKET, originProductId: PRODUCT, dependentTicketId: OTHER_TICKET, dependentProductId: OTHER_TEAM };
    expect(await project(envelope(type, payload, actor))).toEqual([line({ type: factType, dependentTicketId: OTHER_TICKET, dependentProductId: OTHER_TEAM }, TICKET, written)]);
  });

  // ADR-0154 §2: the end of the origin ticket is told on the DEPENDENT ticket only, by the origin ticket and its product, whoever ended it.
  it.each([
    ['SOLVED', 'ORIGIN_TICKET_RESOLVED'],
    ['CLOSED', 'ORIGIN_TICKET_CLOSED'],
    ['DISCARDED', 'ORIGIN_TICKET_DISCARDED'],
  ] as const)('writes the origin ticket ending %s on the dependent ticket, by ids only', async (state, factType) => {
    const payload = { originTicketId: TICKET, originProductId: PRODUCT, dependentTicketId: OTHER_TICKET, dependentProductId: OTHER_TEAM, state, first: true, endedBy: { type: 'AGENT', id: AGENT } };
    expect(await project(envelope('ticketing.origin-ticket-ended', payload, { type: 'SYSTEM', id: 'origin-ticket-lifecycle' }))).toEqual([
      line({ type: factType, originTicketId: TICKET, originProductId: PRODUCT }, OTHER_TICKET, { type: 'SYSTEM', id: null }),
    ]);
  });

  it('writes the origin ticket reopening on the dependent ticket, by ids only', async () => {
    const payload = { originTicketId: TICKET, originProductId: PRODUCT, dependentTicketId: OTHER_TICKET, dependentProductId: OTHER_TEAM };
    expect(await project(envelope('ticketing.origin-ticket-reopened', payload, { type: 'SYSTEM', id: 'origin-ticket-lifecycle' }))).toEqual([
      line({ type: 'ORIGIN_TICKET_REOPENED', originTicketId: TICKET, originProductId: PRODUCT }, OTHER_TICKET, { type: 'SYSTEM', id: null }),
    ]);
  });

  // ADR-0078 §2: «Importado desde Zendesk #12345»: the help desk and the number it had there, never the stored key nor anything else of the payload.
  it('writes an imported ticket with where it came from and its number there', async () => {
    const payload = { ticketId: TICKET, number: 'IBU-7', productId: PRODUCT, ownerTeamId: TEAM, statusId: STATUS, statusCategory: 'OPEN', workflowVersion: 2, contactId: CONTACT, assigneeId: null, importedFrom: 'ZENDESK', externalId: 'zendesk:12345' };
    const system: ActorSummary = { type: 'SYSTEM', id: 'zendesk-import' };
    expect(await project(envelope('ticketing.ticket-imported', payload, system))).toEqual([line({ type: 'TICKET_IMPORTED', importedFrom: 'ZENDESK', externalNumber: '12345' }, TICKET, { type: 'SYSTEM', id: null })]);
  });

  it('keeps an import out of the ticket threads: Slack reacts to no imported ticket (ADR-0078 §2)', () => {
    expect(TICKET_THREAD_EVENT_TYPES).not.toContain('ticketing.ticket-imported');
  });

  it('names the system without an id, and keeps the id of any other actor', async () => {
    const breached = (actor: ActorSummary) => project(envelope('ticketing.sla-breached', { ticketId: TICKET, productId: PRODUCT, clock: 'RESOLUTION' }, actor));
    expect((await breached({ type: 'SYSTEM', id: 'sla-notices' }))[0]?.actor).toEqual({ type: 'SYSTEM', id: null });
    expect((await breached({ type: 'SERVICE', id: OTHER_AGENT }))[0]?.actor).toEqual({ type: 'SERVICE', id: OTHER_AGENT });
  });

  it('names an automation by the id of its rule, which the panel turns into its name (ADR-0085 §5)', async () => {
    const RULE = '00000000-0000-7000-8000-0000000000f1';
    const changed = envelope('ticketing.ticket-priority-changed', { ticketId: TICKET, productId: PRODUCT, from: 'NORMAL', to: 'URGENT' }, { type: 'AUTOMATION', id: RULE.toUpperCase() });
    expect((await project(changed))[0]?.actor).toEqual({ type: 'AUTOMATION', id: RULE });
  });

  it('is idempotent on its own: the same event twice leaves one line per ticket', async () => {
    const store = new InMemoryTicketActivity();
    const handler = new TicketActivityHandler(store);
    const event = envelope('escalations.escalation-resolved', { ...leg, ticketIds: [TICKET, OTHER_TICKET] });
    await handler.handle(event);
    await handler.handle(event);
    expect(store.entries).toHaveLength(2);
  });

  it('listens to the facts of the history and to nothing else: never messages, notes, reply deliveries or technical events (ADR-0067 §3)', () => {
    const types = new TicketActivityHandler(new InMemoryTicketActivity()).eventTypes;
    const known = [...Object.keys(ticketingEventSchemas), ...Object.keys(escalationsEventSchemas)];
    expect(types.every((type) => known.includes(type))).toBe(true);
    for (const excluded of ['ticketing.customer-message-added', 'ticketing.internal-note-added', 'ticketing.reply-scheduled', 'ticketing.reply-delivered', 'ticketing.reply-failed', 'escalations.note-added']) {
      expect(types).not.toContain(excluded);
    }
    expect(types).toHaveLength(46); // ADR-0173 §5: the bulletin of the ticket; ADR-0142 §6: the ticket took the current workflow version; ADR-0095 §8: a move to another product; ADR-0154 §2: the end of the origin ticket (two events); ADR-0110: the internal requests of the ticket; ADR-0118 §3: custom field values; ADR-0141 §7: who is in copy
  });

  it('fails an event that breaks its contract for good, without echoing it', async () => {
    const error = await project(envelope('ticketing.ticket-assigned', { ticketId: TICKET, to: 'jane@acme.test' })).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(PermanentHandlerError);
    expect((error as Error).message).not.toContain('jane');
  });
});
