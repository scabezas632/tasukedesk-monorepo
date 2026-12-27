import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { listTicketActivityQuerySchema, TICKET_ACTIVITY_TYPES, ticketActivityEntrySchema, ticketActivityPageSchema } from '../index.js';

const EVENT = '00000000-0000-7000-8000-0000000000a1';
const AGENT = '00000000-0000-7000-8000-0000000000a2';
const OTHER_AGENT = '00000000-0000-7000-8000-0000000000a3';
const STATUS = '00000000-0000-7000-8000-0000000000b1';
const OTHER_STATUS = '00000000-0000-7000-8000-0000000000b2';
const TICKET = '00000000-0000-7000-8000-0000000000c1';
const CONTACT = '00000000-0000-7000-8000-0000000000c2';
const MESSAGE = '00000000-0000-7000-8000-0000000000c3';
const ESCALATION = '00000000-0000-7000-8000-0000000000d1';
const TEAM = '00000000-0000-7000-8000-0000000000d2';
const OTHER_TEAM = '00000000-0000-7000-8000-0000000000d3';
const REQUEST = '00000000-0000-7000-8000-0000000000d4';
const PRODUCT = '00000000-0000-7000-8000-0000000000e1';
const TOPIC = '00000000-0000-7000-8000-0000000000e2';
const COMPANY = '00000000-0000-7000-8000-0000000000e3';
const SURVEY = '00000000-0000-7000-8000-0000000000f1';

const base = { id: EVENT, occurredAt: '2026-10-18T16:40:00.000Z', actor: { type: 'AGENT', id: AGENT } };

/** One valid entry of every type the history tells (ADR-0067 §2-§3). */
const valid: Record<string, Record<string, unknown>> = {
  TICKET_OPENED: { source: 'EMAIL', contactId: CONTACT, originKind: null, originTicketId: null },
  TICKET_SPLIT: { newTicketId: TICKET, messageId: MESSAGE },
  // ADR-0095 §8: a move, on each ticket, by the other ticket and its product.
  TICKET_MOVED_TO_PRODUCT: { toTicketId: TICKET, toProductId: PRODUCT },
  TICKET_MOVED_FROM_PRODUCT: { fromTicketId: TICKET, fromProductId: PRODUCT },
  STATUS_CHANGED: { fromStatusId: STATUS, toStatusId: OTHER_STATUS, fromCategory: 'NEW', toCategory: 'OPEN' },
  TICKET_ASSIGNED: { fromAgentId: null, toAgentId: AGENT },
  TICKET_UNASSIGNED: { fromAgentId: AGENT },
  PRIORITY_CHANGED: { from: 'NORMAL', to: 'URGENT' },
  SUBJECT_CHANGED: {},
  COMPANY_CHANGED: { fromCompanyId: null, toCompanyId: COMPANY },
  TOPIC_CHANGED: { fromTopicId: null, toTopicId: TOPIC },
  // ADR-0173 §5: the bulletin by id; whoever may read it finds it in Shirase.
  BULLETIN_LINKED: { bulletinId: TOPIC },
  BULLETIN_UNLINKED: { bulletinId: TOPIC },
  // ADR-0091 §7: the tags that entered and left, by id; the panel shows each with its current name.
  TAGS_CHANGED: { addedTagIds: [TOPIC], removedTagIds: [] },
  // ADR-0118 §3: each field by id and key with the values before and after.
  CUSTOM_FIELDS_CHANGED: { changes: [{ fieldId: TOPIC, key: 'platform', from: null, to: { value: 'app', label: 'App móvil' } }] },
  TICKET_DISCARDED: { reason: 'SPAM', previousStatusId: STATUS },
  TICKET_RESTORED: { statusId: STATUS },
  WORKFLOW_VERSION_CHANGED: { fromVersion: 1, toVersion: 3 },
  TICKET_TRIAGED: { productId: PRODUCT, ownerTeamId: TEAM, statusId: STATUS },
  ESCALATION_OPENED: { escalationId: ESCALATION, teamId: TEAM },
  ESCALATION_TAKEN: { escalationId: ESCALATION, teamId: TEAM, agentId: OTHER_AGENT },
  ESCALATION_ASSIGNED: { escalationId: ESCALATION, teamId: TEAM, agentId: OTHER_AGENT, previousAgentId: null },
  ESCALATION_INFORMATION_REQUESTED: { escalationId: ESCALATION, teamId: TEAM, requestId: REQUEST },
  ESCALATION_INFORMATION_PROVIDED: { escalationId: ESCALATION, teamId: TEAM, requestId: REQUEST },
  ESCALATION_REDIRECTED: { escalationId: ESCALATION, fromTeamId: TEAM, teamId: OTHER_TEAM },
  ESCALATION_RESOLVED: { escalationId: ESCALATION, teamId: TEAM },
  ESCALATION_RETURNED: { escalationId: ESCALATION, teamId: TEAM },
  TICKET_LINKED: { escalationId: ESCALATION, teamId: TEAM },
  TICKET_UNLINKED: { escalationId: ESCALATION, teamId: TEAM },
  ACKNOWLEDGEMENT_SENT: {},
  ESCALATION_NOTICE_SENT: {},
  AUTOMATION_NOTICE_SENT: { ruleId: '00000000-0000-7000-8000-0000000000d1' },
  NOT_SUPPORT_NOTICE_SENT: {},
  ESCALATION_RELEASED: { escalationId: ESCALATION, teamId: TEAM, agentId: OTHER_AGENT, releasedBy: null },
  SLA_AT_RISK: { clock: 'FIRST_RESPONSE', targetMinutes: 480 },
  SLA_BREACHED: { clock: 'RESOLUTION', targetMinutes: null },
  REPLY_BOUNCED: { messageId: MESSAGE, reason: 'MAILBOX_FULL' },
  ATTACHMENTS_EXPIRED: { count: 3 },
  // ADR-0157 §6: an agent obtained a file through an MCP client: its id and the name it had at that moment.
  ATTACHMENT_OBTAINED: { attachmentId: MESSAGE, fileName: 'crash-log.txt' },
  // ADR-0141 §7: how many addresses an agent added to and removed from the copy, never which.
  PARTICIPANTS_CHANGED: { addedCount: 2, removedCount: 1 },
  TICKET_RELATED: { relatedTicketId: TICKET },
  TICKET_UNRELATED: { relatedTicketId: TICKET },
  TICKET_IMPORTED: { importedFrom: 'ZENDESK', externalNumber: '12345' },
  // ADR-0110: on the origin ticket, the internal request by the dependent ticket and its product, ids only.
  INTERNAL_REQUEST_OPENED: { dependentTicketId: TICKET, dependentProductId: PRODUCT },
  INTERNAL_REQUEST_RESOLVED: { dependentTicketId: TICKET, dependentProductId: PRODUCT },
  INTERNAL_REQUEST_REOPENED: { dependentTicketId: TICKET, dependentProductId: PRODUCT },
  // ADR-0154 §2: on the dependent ticket, the origin ticket and its product by id.
  ORIGIN_TICKET_RESOLVED: { originTicketId: TICKET, originProductId: PRODUCT },
  ORIGIN_TICKET_CLOSED: { originTicketId: TICKET, originProductId: PRODUCT },
  ORIGIN_TICKET_DISCARDED: { originTicketId: TICKET, originProductId: PRODUCT },
  ORIGIN_TICKET_REOPENED: { originTicketId: TICKET, originProductId: PRODUCT },
  SATISFACTION_SURVEY_SENT: { surveyId: SURVEY, resolutionCycle: 1, assigneeId: AGENT },
  SATISFACTION_SURVEY_SKIPPED: { resolutionCycle: 1, reason: 'FREQUENCY_CAP' },
  SATISFACTION_RATED: { surveyId: SURVEY, resolutionCycle: 1, rating: 0, scale: 'THUMBS', reasonTexts: ['Slow reply'], comment: null },
};

const entry = (type: string, change: Record<string, unknown> = {}) => ({ ...base, type, ...valid[type], ...change });

/** Substrings that must not appear in fact field names (golden rules 2 and 7), except the closed-set keys in `ALLOWED_FACT_KEYS`. */
const PERSONAL_FRAGMENT = /email|phone|address|name|body|text|subject|note|summary|question|answer|resolution/i;
// `fileName` (ADR-0157 §6): the history is read by agents only, and the file left through an MCP client, so the team must see which one.
const ALLOWED_FACT_KEYS = new Set(['reason', 'reasonTexts', 'resolutionCycle', 'comment', 'fileName']);

const forbiddenPersonalKeys = (keys: readonly string[]): string[] => keys.filter((key) => PERSONAL_FRAGMENT.test(key) && !ALLOWED_FACT_KEYS.has(key));

describe('ticketActivityEntrySchema (ADR-0067)', () => {
  it('has one member per fact the history tells, and a valid sample of each parses as it is', () => {
    expect([...TICKET_ACTIVITY_TYPES].sort()).toEqual(Object.keys(valid).sort());
    for (const type of TICKET_ACTIVITY_TYPES) expect(ticketActivityEntrySchema.parse(entry(type))).toEqual(entry(type));
  });


  describe('the MCP client of the actor (ADR-0156 §11)', () => {
    it.each(Object.keys(valid))('accepts it, optional, on the actor of a %s fact', (type) => {
      expect(ticketActivityEntrySchema.parse(entry(type, { actor: { type: 'AGENT', id: AGENT, viaMcpClient: 'claude' } })).actor).toEqual({ type: 'AGENT', id: AGENT, viaMcpClient: 'claude' });
      expect(ticketActivityEntrySchema.parse(entry(type)).actor).toEqual({ type: 'AGENT', id: AGENT });
    });

    it('refuses a client that is not an OAuth MCP client, the Slackbot included (it never acts)', () => {
      expect(ticketActivityEntrySchema.safeParse(entry('PRIORITY_CHANGED', { actor: { type: 'AGENT', id: AGENT, viaMcpClient: 'slackbot' } })).success).toBe(false);
      expect(ticketActivityEntrySchema.safeParse(entry('PRIORITY_CHANGED', { actor: { type: 'AGENT', id: AGENT, viaMcpClient: 'Claude Desktop' } })).success).toBe(false);
    });
  });
  it('names who did it by kind and id, and a system fact with no id', () => {
    expect(ticketActivityEntrySchema.parse(entry('SLA_BREACHED', { actor: { type: 'SYSTEM', id: null } })).actor).toEqual({ type: 'SYSTEM', id: null });
    expect(ticketActivityEntrySchema.parse(entry('TICKET_OPENED', { actor: { type: 'CONTACT', id: CONTACT } })).actor).toEqual({ type: 'CONTACT', id: CONTACT });
    expect(ticketActivityEntrySchema.safeParse(entry('TICKET_OPENED', { actor: { type: 'AGENT', id: 'Ada Lovelace' } })).success).toBe(false);
    expect(ticketActivityEntrySchema.safeParse(entry('TICKET_OPENED', { actor: { type: 'ROBOT', id: null } })).success).toBe(false);
  });

  it('names an automation by the id of its rule, never by its name (ADR-0085 §5)', () => {
    const RULE = '00000000-0000-7000-8000-0000000000f1';
    expect(ticketActivityEntrySchema.parse(entry('PRIORITY_CHANGED', { actor: { type: 'AUTOMATION', id: RULE } })).actor).toEqual({ type: 'AUTOMATION', id: RULE });
    expect(ticketActivityEntrySchema.safeParse(entry('PRIORITY_CHANGED', { actor: { type: 'AUTOMATION', id: 'Close solved tickets' } })).success).toBe(false);
  });

  // ADR-0110 §2: an internal request opened from another ticket.
  it('tells a ticket opened as an internal request, and no source outside the set', () => {
    expect(ticketActivityEntrySchema.parse(entry('TICKET_OPENED', { source: 'INTERNAL' }))).toMatchObject({ source: 'INTERNAL' });
    expect(ticketActivityEntrySchema.safeParse(entry('TICKET_OPENED', { source: 'SLACK' })).success).toBe(false);
  });

  it('keeps the origin of a ticket born from a split (ADR-0035)', () => {
    expect(ticketActivityEntrySchema.parse(entry('TICKET_OPENED', { originKind: 'SPLIT', originTicketId: TICKET }))).toMatchObject({ originKind: 'SPLIT', originTicketId: TICKET });
  });

  // ADR-0095 §3, §8: the origin of a move is discarded as MOVED, and the ticket it opened says it came from a move.
  it('keeps a discard by a move and the origin of a ticket opened by one', () => {
    expect(ticketActivityEntrySchema.parse(entry('TICKET_DISCARDED', { reason: 'MOVED' }))).toMatchObject({ reason: 'MOVED' });
    expect(ticketActivityEntrySchema.parse(entry('TICKET_OPENED', { originKind: 'MOVE', originTicketId: TICKET }))).toMatchObject({ originKind: 'MOVE', originTicketId: TICKET });
  });

  // ADR-0115 §4: a reply to a ticket of an inactive product opens a triage ticket that links to it.
  it('keeps the origin of a triage ticket opened by a reply to a ticket of an inactive product', () => {
    expect(ticketActivityEntrySchema.parse(entry('TICKET_OPENED', { originKind: 'INACTIVE_PRODUCT_REPLY', originTicketId: TICKET }))).toMatchObject({ originKind: 'INACTIVE_PRODUCT_REPLY', originTicketId: TICKET });
  });

  // A response schema is an allowlist: whatever the use case hands over by mistake never leaves.
  // ADR-0078 §2: «Importado desde Zendesk #12345»: the help desk by a closed set and the number it had there, never the stored key.
  it('tells an imported ticket by where it came from and its number there', () => {
    expect(ticketActivityEntrySchema.parse(entry('TICKET_IMPORTED', { actor: { type: 'SYSTEM', id: null } }))).toMatchObject({ importedFrom: 'ZENDESK', externalNumber: '12345' });
    for (const change of [{ importedFrom: 'FRESHDESK' }, { externalNumber: 'zendesk:12345' }, { externalNumber: '' }]) {
      expect(ticketActivityEntrySchema.safeParse(entry('TICKET_IMPORTED', change)).success).toBe(false);
    }
  });

  // ADR-0110 §3: «resuelto con solicitudes abiertas», by the ids of the dependent tickets only.
  it('keeps the dependent tickets a status change resolved the ticket with, and refuses an empty list', () => {
    expect(ticketActivityEntrySchema.parse(entry('STATUS_CHANGED', { toCategory: 'SOLVED', openDependencyTicketIds: [TICKET] }))).toMatchObject({ openDependencyTicketIds: [TICKET] });
    expect(ticketActivityEntrySchema.parse(entry('STATUS_CHANGED', {}))).not.toHaveProperty('openDependencyTicketIds');
    expect(ticketActivityEntrySchema.safeParse(entry('STATUS_CHANGED', { openDependencyTicketIds: [] })).success).toBe(false);
  });

  it('strips what a member does not declare', () => {
    const parsed = ticketActivityEntrySchema.parse(entry('REPLY_BOUNCED', { email: 'jane@acme.test', body: 'secret words', ticketId: TICKET, productId: PRODUCT }));
    expect(JSON.stringify(parsed)).not.toMatch(/jane|secret|ticketId|productId/);
  });

  it.each([
    ['an unknown type', entry('TICKET_OPENED', { type: 'MESSAGE_ADDED' })],
    ['an id that is not a UUID', entry('ESCALATION_OPENED', { escalationId: 'esc-1' })],
    ['a date that is not an instant', entry('SUBJECT_CHANGED', { occurredAt: 'yesterday' })],
    ['a status category it does not know', entry('STATUS_CHANGED', { toCategory: 'DONE' })],
    ['a priority it does not know', entry('PRIORITY_CHANGED', { to: 'CRITICAL' })],
    ['a clock it does not know', entry('SLA_AT_RISK', { clock: 'TAKE' })],
    ['a target of no minutes', entry('SLA_AT_RISK', { targetMinutes: 0 })],
    ['a target that is not whole minutes', entry('SLA_BREACHED', { targetMinutes: 1.5 })],
    ['an SLA mark that does not say whether it knows the target', entry('SLA_BREACHED', { targetMinutes: undefined })],
    ['the free text of a bounce report', entry('REPLY_BOUNCED', { reason: '550 5.1.1 jane@acme.test unknown' })],
    ['a missing fact of its type', entry('TICKET_LINKED', { teamId: undefined })],
  ])('refuses %s', (_, value) => {
    expect(ticketActivityEntrySchema.safeParse(value).success).toBe(false);
  });

  it('declares no key a personal datum or a written text could travel under (golden rules 2 and 7)', () => {
    const keys = ticketActivityEntrySchema.options.flatMap((member) => Object.keys((member as z.ZodObject).shape));
    expect(forbiddenPersonalKeys(keys)).toEqual([]);
    expect(forbiddenPersonalKeys(['customerName', 'internalNote'])).toEqual(['customerName', 'internalNote']);
    // `reason` is only ever a closed set: the discard reason (ADR-0024) and the bounce code (ADR-0061 §6).
    for (const member of ticketActivityEntrySchema.options) {
      const reason = (member as z.ZodObject).shape['reason'];
      if (reason !== undefined) expect(reason).toBeInstanceOf(z.ZodEnum);
    }
  });

  // ADR-0086 §8: only `SATISFACTION_RATED` may carry customer comment and admin reason labels in activity (never in outbox events).
  it('allows written fields only on SATISFACTION_RATED', () => {
    const rated = ticketActivityEntrySchema.parse(entry('SATISFACTION_RATED'));
    expect(rated).toMatchObject({ reasonTexts: ['Slow reply'], comment: null });
    const members = ticketActivityEntrySchema.options.filter((member) => (member as z.ZodObject).shape.type.value !== 'SATISFACTION_RATED');
    for (const member of members) {
      const shape = (member as z.ZodObject).shape;
      expect(shape['comment']).toBeUndefined();
      expect(shape['reasonTexts']).toBeUndefined();
    }
  });
});

describe('ticketActivityPageSchema and its query', () => {
  it('pages the entries newest first with an opaque cursor', () => {
    const page = { items: [entry('TICKET_LINKED'), entry('SUBJECT_CHANGED')], nextCursor: 'abc' };
    expect(ticketActivityPageSchema.parse(page)).toEqual(page);
    expect(ticketActivityPageSchema.parse({ items: [], nextCursor: null }).nextCursor).toBeNull();
  });

  // ADR-0095 §5, §8: «Movido a XYZ-12», «Dividido desde ABC-77»: the numbers of the tickets the page names, read when the page is read (events carry ids only).
  it('names the numbers of the tickets its entries link to, and nothing else of them', () => {
    const page = { items: [entry('TICKET_MOVED_TO_PRODUCT')], nextCursor: null, ticketNumbers: [{ ticketId: TICKET, number: 'XYZ-12' }] };
    expect(ticketActivityPageSchema.parse(page)).toEqual(page);
    expect(ticketActivityPageSchema.parse({ ...page, ticketNumbers: [{ ticketId: TICKET, number: 'XYZ-12', subject: 'Refund' }] }).ticketNumbers).toEqual([{ ticketId: TICKET, number: 'XYZ-12' }]);
    expect(ticketActivityPageSchema.safeParse({ ...page, ticketNumbers: [{ ticketId: 'XYZ-12', number: 'XYZ-12' }] }).success).toBe(false);
  });

  it('takes only a limit of 1 to 100 and a cursor', () => {
    expect(listTicketActivityQuerySchema.parse({ limit: '10', cursor: 'abc' })).toEqual({ limit: 10, cursor: 'abc' });
    expect(listTicketActivityQuerySchema.parse({})).toEqual({});
    expect(listTicketActivityQuerySchema.safeParse({ limit: '101' }).success).toBe(false);
    expect(listTicketActivityQuerySchema.safeParse({ type: 'STATUS_CHANGED' }).success).toBe(false);
  });
});
