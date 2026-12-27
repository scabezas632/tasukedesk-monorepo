import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { ticketingEventSchemas } from '../index.js';

const TICKET = '00000000-0000-7000-8000-0000000000a1';
const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const TEAM = '00000000-0000-7000-8000-0000000000b1';
const STATUS = '00000000-0000-7000-8000-0000000000c1';
const OTHER_STATUS = '00000000-0000-7000-8000-0000000000c2';
const CONTACT = '00000000-0000-7000-8000-0000000000cc';
const MESSAGE = '00000000-0000-7000-8000-0000000000d1';
const AGENT = '00000000-0000-7000-8000-0000000000e1';
const TOPIC = '00000000-0000-7000-8000-0000000000f1';
const COMPANY = '00000000-0000-7000-8000-0000000000ee';
const OTHER_TICKET = '00000000-0000-7000-8000-0000000000a3';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000bb';
const RUN = '00000000-0000-7000-8000-0000000000a9';
const CONNECTION = '00000000-0000-7000-8000-0000000000a8';
const SETUP = '00000000-0000-7000-8000-0000000000a7';

const valid = {
  'ticketing.ticket-opened': { ticketId: TICKET, productId: PRODUCT, ownerTeamId: TEAM, statusId: STATUS, workflowVersion: 1, priority: 'NORMAL', source: 'API', contactId: CONTACT, topicId: TOPIC, messageId: MESSAGE },
  'ticketing.customer-message-added': { ticketId: TICKET, productId: PRODUCT, messageId: MESSAGE, visibility: 'PUBLIC' },
  'ticketing.internal-note-added': { ticketId: TICKET, productId: PRODUCT, messageId: MESSAGE, visibility: 'INTERNAL' },
  'ticketing.ticket-assigned': { ticketId: TICKET, productId: PRODUCT, from: null, to: AGENT },
  'ticketing.ticket-unassigned': { ticketId: TICKET, productId: PRODUCT, from: AGENT },
  'ticketing.ticket-status-changed': { ticketId: TICKET, productId: PRODUCT, fromStatusId: STATUS, toStatusId: OTHER_STATUS, from: 'NEW', to: 'OPEN', workflowVersion: 2 },
  'ticketing.ticket-discarded': { ticketId: TICKET, productId: PRODUCT, reason: 'SPAM', previousStatusId: STATUS },
  // ADR-0095 §8: a ticket was moved to another product: the two tickets, the two products and the two notes of the reason, by id only.
  'ticketing.ticket-moved-to-product': { fromTicketId: TICKET, toTicketId: OTHER_TICKET, fromProductId: PRODUCT, toProductId: OTHER_PRODUCT, fromNoteId: MESSAGE, toNoteId: '00000000-0000-7000-8000-0000000000d2' },
  'ticketing.ticket-restored': { ticketId: TICKET, productId: PRODUCT, statusId: STATUS, workflowVersion: 2 },
  'ticketing.ticket-workflow-version-changed': { ticketId: TICKET, productId: PRODUCT, from: 1, to: 2, migrationId: RUN },
  'ticketing.ticket-migration-requested': { migrationId: RUN, productId: PRODUCT, to: 2, fromStatusIds: [STATUS], toStatusIds: [OTHER_STATUS] },
  'ticketing.ticket-migration-finished': { migrationId: RUN, productId: PRODUCT, to: 2, status: 'COMPLETED', count: 12 },
  'ticketing.ticket-subject-changed': { ticketId: TICKET, productId: PRODUCT },
  'ticketing.ticket-priority-changed': { ticketId: TICKET, productId: PRODUCT, from: 'NORMAL', to: 'URGENT' },
  'ticketing.ticket-company-changed': { ticketId: TICKET, productId: PRODUCT, from: null, to: COMPANY },
  // ADR-0078 §2: an imported ticket, with its new number and its Zendesk number namespaced; ids, closed sets and patterns only.
  'ticketing.ticket-imported': { ticketId: TICKET, number: 'IBU-42', productId: PRODUCT, ownerTeamId: TEAM, statusId: STATUS, statusCategory: 'WAITING_CUSTOMER', workflowVersion: 3, contactId: CONTACT, assigneeId: null, importedFrom: 'ZENDESK', externalId: 'zendesk:12345' },
  'ticketing.ticket-topic-changed': { ticketId: TICKET, productId: PRODUCT, from: null, to: TOPIC },
  // ADR-0173 §5: the bulletin the ticket is linked to and the one it had, by id: never their title nor that it is for some companies.
  'ticketing.ticket-bulletin-changed': { ticketId: TICKET, productId: PRODUCT, bulletinId: TOPIC, previousBulletinId: null },
  // ADR-0091 §2: tags entered or left the ticket, by id only.
  'ticketing.ticket-tags-changed': { ticketId: TICKET, productId: PRODUCT, added: [TOPIC], removed: [] },
  // ADR-0118 §3: custom field values that entered, changed or left, by field id and key, with the values (history only, never an integration).
  'ticketing.ticket-custom-fields-changed': { ticketId: TICKET, productId: PRODUCT, changes: [{ fieldId: TOPIC, key: 'platform', from: null, to: { value: 'app', label: 'App móvil' } }] },
  // ADR-0018: a ticket in triage got its product, its owner help desk and the NEW status it starts in, on that workflow version.
  'ticketing.ticket-triaged': { ticketId: TICKET, productId: PRODUCT, ownerTeamId: TEAM, statusId: STATUS, workflowVersion: 2 },
  'ticketing.ticket-reopened': { ticketId: TICKET, productId: PRODUCT, fromStatusId: STATUS, toStatusId: OTHER_STATUS, from: 'SOLVED', to: 'OPEN', workflowVersion: 2, messageId: MESSAGE, resolutionCycle: 1 },
  'ticketing.ticket-satisfaction-survey-suppressed': { ticketId: TICKET, productId: PRODUCT, suppressed: true },
  'ticketing.reply-scheduled': { ticketId: TICKET, productId: PRODUCT, messageId: MESSAGE, visibility: 'PUBLIC' },
  'ticketing.reply-cancelled': { ticketId: TICKET, productId: PRODUCT, messageId: MESSAGE },
  'ticketing.reply-delivered': { ticketId: TICKET, productId: PRODUCT, messageId: MESSAGE, authorId: AGENT },
  'ticketing.reply-failed': { ticketId: TICKET, productId: PRODUCT, messageId: MESSAGE, reason: 'RETRIES_EXHAUSTED' },
  'ticketing.reply-resent': { ticketId: TICKET, productId: PRODUCT, messageId: MESSAGE },
  // ADR-0061 §4: a SENT reply bounced: ids and a bounce code of a closed set, never the address or the text of the report.
  'ticketing.reply-bounced': { ticketId: TICKET, productId: PRODUCT, messageId: MESSAGE, authorId: AGENT, contactId: CONTACT, reason: 'UNKNOWN_RECIPIENT' },
  'ticketing.acknowledgement-sent': { ticketId: TICKET, productId: PRODUCT },
  'ticketing.not-support-notice-sent': { ticketId: TICKET, productId: PRODUCT },
  'ticketing.escalation-notice-sent': { ticketId: TICKET, productId: PRODUCT },
  // ADR-0058 §5: a customer clock of the ticket entered its last quarter, or reached its target: which clock, never a word of the ticket.
  'ticketing.sla-at-risk': { ticketId: TICKET, productId: PRODUCT, clock: 'FIRST_RESPONSE' },
  'ticketing.sla-breached': { ticketId: TICKET, productId: PRODUCT, clock: 'RESOLUTION' },
  'ticketing.escalation-window-opened': { ticketId: TICKET, productId: PRODUCT, escalationId: MESSAGE },
  'ticketing.automation-notice-sent': { ticketId: TICKET, productId: PRODUCT, ruleId: MESSAGE },
  // ADR-0072 §9: the files of a ticket whose retention ran out, by id, with how many and their bytes: never a name nor a SHA-256.
  'ticketing.ticket-participants-changed': { ticketId: TICKET, productId: PRODUCT, addedCount: 2, removedCount: 0 },
  'ticketing.attachment-obtained': { ticketId: TICKET, productId: PRODUCT, attachmentId: MESSAGE, fileName: 'crash-log.txt' },
  'ticketing.attachments-expired': { ticketId: TICKET, attachmentIds: [MESSAGE, AGENT], count: 2, bytes: 2048, startsFrom: 'TICKET_RESOLVED' },
  // ADR-0076 §7: two tickets of one product were related or unrelated: the two by id and the product, never a number or a subject.
  'ticketing.tickets-related': { ticketId: TICKET, relatedTicketId: OTHER_TICKET, productId: PRODUCT },
  'ticketing.tickets-unrelated': { ticketId: TICKET, relatedTicketId: OTHER_TICKET, productId: PRODUCT },
  // ADR-0110 §3, §7: an internal request opened a ticket in another product, and that ticket was resolved or reopened: the two tickets and products by id.
  'ticketing.internal-request-opened': { originTicketId: TICKET, originProductId: PRODUCT, dependentTicketId: OTHER_TICKET, dependentProductId: OTHER_PRODUCT },
  'ticketing.ticket-dependency-resolved': { originTicketId: TICKET, originProductId: PRODUCT, dependentTicketId: OTHER_TICKET, dependentProductId: OTHER_PRODUCT },
  'ticketing.ticket-dependency-reopened': { originTicketId: TICKET, originProductId: PRODUCT, dependentTicketId: OTHER_TICKET, dependentProductId: OTHER_PRODUCT },
  // ADR-0154 §8: the origin ticket of an internal request ended (who ended it by kind and id), or is open again.
  'ticketing.origin-ticket-ended': { originTicketId: TICKET, originProductId: PRODUCT, dependentTicketId: OTHER_TICKET, dependentProductId: OTHER_PRODUCT, state: 'CLOSED', first: false, endedBy: { type: 'AUTOMATION', id: AGENT } },
  'ticketing.origin-ticket-reopened': { originTicketId: TICKET, originProductId: PRODUCT, dependentTicketId: OTHER_TICKET, dependentProductId: OTHER_PRODUCT },
  // ADR-0076 §4: a common reply was sent: the record, the product and how many tickets, never its text nor the tickets.
  'ticketing.common-reply-requested': { commonReplyId: MESSAGE, productId: PRODUCT, ticketCount: 3 },
  // ADR-0079 §8: a run of the Zendesk import was queued, and finished: the run by id, closed words and numbers, never a ticket, a cursor or a credential.
  'ticketing.zendesk-import-run-started': { runId: RUN, dryRun: false, includeClosed: false, from: 'START_TIME', startedBy: 'AGENT' },
  'ticketing.zendesk-import-connected': { connectionId: CONNECTION, subdomain: 'acme' },
  'ticketing.zendesk-import-disconnected': { connectionId: CONNECTION, subdomain: 'acme-support' },
  'ticketing.zendesk-import-setup-changed': { setupId: SETUP, source: 'FILE' },
  'ticketing.zendesk-import-finished': { setupId: SETUP },
  // ADR-0082 §2: the organization administrator chose the search engine; the engines only, never the text of a search.
  'ticketing.search-engine-chosen': { from: 'text', to: 'atlas' },
  'ticketing.zendesk-import-run-finished': { runId: RUN, status: 'COMPLETED', dryRun: false, reason: null, counters: { collected: 10, imported: 6, updated: 1, skipped: 1, rejected: 1, leftOut: 1, failed: 0, wouldImport: 0, wouldUpdate: 0, attachmentsSkipped: 2, sideConversations: 1 } },
} as const;
const types = Object.keys(valid) as Array<keyof typeof valid>;

describe('ticketingEventSchemas (outbox payload contracts, ADR-0021)', () => {
  // ADR-0008, ADR-0048 §9: the events of a reply carry ids and a closed reason, never the body, the signature, the sender name or an address.
  it.each([
    ['a reply that is not public', 'ticketing.reply-scheduled', { visibility: 'INTERNAL' }],
    ['a body', 'ticketing.reply-scheduled', { body: 'Your refund is on its way' }],
    ['a reason outside the closed set', 'ticketing.reply-failed', { reason: 'mailbox said: jane@acme.example.com unknown' }],
    ['an address', 'ticketing.reply-delivered', { to: 'jane@acme.example.com' }],
    ['a bounce code outside the closed set', 'ticketing.reply-bounced', { reason: '550 5.1.1 jane@acme.example.com: user unknown' }],
    ['a failure reason where the bounce code goes', 'ticketing.reply-bounced', { reason: 'RETRIES_EXHAUSTED' }],
    ['the address that bounced', 'ticketing.reply-bounced', { to: 'jane@acme.example.com' }],
    ['the diagnostic of the report', 'ticketing.reply-bounced', { diagnostic: 'smtp; 550 5.1.1 user unknown' }],
    ['the text of an acknowledgement', 'ticketing.acknowledgement-sent', { text: 'We received your message' }],
    ['the address of a notice', 'ticketing.not-support-notice-sent', { to: 'jane@acme.example.com' }],
    ['the team an escalation notice would reveal', 'ticketing.escalation-notice-sent', { teamId: TICKET }],
    ['the name of an expired file', 'ticketing.attachments-expired', { filenames: ['Jane Canary - RUT.pdf'] }],
    ['the SHA-256 of an expired file', 'ticketing.attachments-expired', { sha256: 'a'.repeat(64) }],
    ['no file at all', 'ticketing.attachments-expired', { attachmentIds: [], count: 0 }],
    ['a mode outside the closed set', 'ticketing.attachments-expired', { startsFrom: 'FOREVER' }],
    ['the number of the related ticket', 'ticketing.tickets-related', { relatedTicketId: 'IBU-1042' }],
    ['no product', 'ticketing.tickets-unrelated', { productId: null }],
    ['the text of a common reply', 'ticketing.common-reply-requested', { body: 'The outage is over' }],
    ['the subject of an internal request', 'ticketing.internal-request-opened', { subject: 'VPN down for Jane Doe' }],
    ['the description of an internal request', 'ticketing.internal-request-opened', { description: 'Jane Doe <jane@acme.example.com> cannot log in' }],
    ['the number of the dependent ticket', 'ticketing.internal-request-opened', { dependentTicketId: 'TI-12' }],
    ['the customer of the origin ticket', 'ticketing.ticket-dependency-resolved', { contactId: TICKET }],
    ['no origin product', 'ticketing.ticket-dependency-reopened', { originProductId: null }],
    ['the number of the origin ticket', 'ticketing.origin-ticket-ended', { originTicketId: 'IBU-12' }],
    ['a state outside the three ends', 'ticketing.origin-ticket-ended', { state: 'OPEN' }],
    ['the subject of the origin ticket', 'ticketing.origin-ticket-ended', { subject: 'VPN down for Jane Doe' }],
    ['the name of who ended it', 'ticketing.origin-ticket-ended', { endedBy: { type: 'AGENT', id: AGENT, displayName: 'Ada' } }],
    ['the subject of a reopened origin ticket', 'ticketing.origin-ticket-reopened', { subject: 'VPN down' }],
    ['the tickets of a common reply', 'ticketing.common-reply-requested', { ticketIds: [TICKET] }],
    ['no ticket at all', 'ticketing.common-reply-requested', { ticketCount: 0 }],
    ['a source id that is not namespaced', 'ticketing.ticket-imported', { externalId: '12345' }],
    ['a source id of free text', 'ticketing.ticket-imported', { externalId: 'zendesk:Jane Doe wrote' }],
    ['a number that is not one', 'ticketing.ticket-imported', { number: 'Wrong invoice' }],
    ['a help desk outside the closed set', 'ticketing.ticket-imported', { importedFrom: 'FRESHDESK' }],
    ['a subject', 'ticketing.ticket-imported', { subject: 'Wrong invoice' }],
    ['the cursor of the export', 'ticketing.zendesk-import-run-started', { cursor: 'eyJvIjoibmljZV9pZCJ9' }],
    ['the API token of a connection', 'ticketing.zendesk-import-connected', { apiToken: 'abc123' }],
    ['the address of the Zendesk administrator', 'ticketing.zendesk-import-connected', { email: 'admin@acme.example.com' }],
    ['a host instead of a subdomain', 'ticketing.zendesk-import-connected', { subdomain: 'acme.zendesk.com' }],
    ['a subdomain in upper case', 'ticketing.zendesk-import-disconnected', { subdomain: 'ACME' }],
    ['a starter outside the closed set', 'ticketing.zendesk-import-run-started', { startedBy: 'admin@acme.example.com' }],
    ['a start outside the closed set', 'ticketing.zendesk-import-run-started', { from: '2025-01-01' }],
    ['an active state as how a run finished', 'ticketing.zendesk-import-run-finished', { status: 'RUNNING' }],
    ['a provider message as the reason', 'ticketing.zendesk-import-run-finished', { reason: '401 Couldn\'t authenticate you' }],
    ['a negative count', 'ticketing.zendesk-import-run-finished', { counters: { ...valid['ticketing.zendesk-import-run-finished'].counters, imported: -1 } }],
    ['the counts by reason instead of totals', 'ticketing.zendesk-import-run-finished', { counters: { ...valid['ticketing.zendesk-import-run-finished'].counters, skipped: { already_imported: 1 } } }],
    ['a Zendesk id', 'ticketing.zendesk-import-run-finished', { zendeskIds: ['12345'] }],
    ['the mapping itself', 'ticketing.zendesk-import-setup-changed', { brands: { '1': { mailboxAddress: 'support@acme.example' } } }],
    ['a source outside the closed set', 'ticketing.zendesk-import-setup-changed', { source: 'API' }],
    ['a subdomain', 'ticketing.zendesk-import-finished', { subdomain: 'acme' }],
    ['the reason of a move', 'ticketing.ticket-moved-to-product', { reason: 'Wrong product: this is billing' }],
    ['the number of the new ticket of a move', 'ticketing.ticket-moved-to-product', { toTicketId: 'IBU-1042' }],
    ['a move without the destination product', 'ticketing.ticket-moved-to-product', { toProductId: null }],
    ['an engine outside the closed set', 'ticketing.search-engine-chosen', { to: 'opensearch' }],
    ['an engine in upper case', 'ticketing.search-engine-chosen', { from: 'TEXT' }],
    ['the text of a search', 'ticketing.search-engine-chosen', { q: 'Jane Doe refund' }],
  ] as const)('refuses a reply event with %s', (_, type, extra) => {
    expect(ticketingEventSchemas[type].safeParse({ ...valid[type], ...extra }).success).toBe(false);
  });

  it.each(['UNKNOWN_RECIPIENT', 'MAILBOX_FULL', 'MAILBOX_UNAVAILABLE', 'REJECTED', 'OTHER'])('takes the bounce code %s (ADR-0061 §6)', (reason) => {
    expect(ticketingEventSchemas['ticketing.reply-bounced'].safeParse({ ...valid['ticketing.reply-bounced'], reason }).success).toBe(true);
  });

  // ADR-0079 §4: the closed set of why a run failed; the domain's list is tied to it by a test in apps/api.
  it.each(['ZENDESK_UNAUTHORIZED', 'ZENDESK_MALFORMED', 'CONNECTION_UNAVAILABLE', 'MAPPING_INVALID', 'RETRIES_EXHAUSTED', 'WRITE_REFUSED', 'ABANDONED'])('takes the run failure reason %s', (reason) => {
    const finished = valid['ticketing.zendesk-import-run-finished'];
    expect(ticketingEventSchemas['ticketing.zendesk-import-run-finished'].safeParse({ ...finished, status: 'FAILED', reason }).success).toBe(true);
  });

  it('declares exactly the events the ticketing context records', () => {
    expect(Object.keys(ticketingEventSchemas).sort()).toEqual([...types].sort());
  });

  it.each(types)('accepts a well-formed %s', (type) => {
    expect(ticketingEventSchemas[type].safeParse(valid[type]).success).toBe(true);
  });

  // ADR-0035: ticket-opened says where a ticket came from, by id, in flat keys (the audit trail keeps scalars: `originKind` is a closed set and the two ids end in `Id`).
  describe('ticket-opened and where the ticket came from (ADR-0035)', () => {
    const schema = ticketingEventSchemas['ticketing.ticket-opened'];
    const opened = valid['ticketing.ticket-opened'];
    const FROM_TICKET = '00000000-0000-7000-8000-0000000000a2';

    it('keeps its shape for consumers despite the triage rule (Zod 4: a refine stays on the object)', () => {
      expect(Object.keys(schema.shape)).toEqual(expect.arrayContaining(['ticketId', 'productId', 'ownerTeamId', 'statusId', 'workflowVersion', 'messageId']));
      const json = z.toJSONSchema(schema, { unrepresentable: 'any' }) as { type?: string; properties?: Record<string, unknown> };
      expect(json.type).toBe('object');
      expect(Object.keys(json.properties ?? {})).toEqual(expect.arrayContaining(['ticketId', 'productId', 'ownerTeamId']));
    });

    it('accepts a follow-up (the ticket it continues), a split (that ticket and the message) and no origin at all', () => {
      expect(schema.safeParse({ ...opened, originKind: 'FOLLOW_UP', originTicketId: FROM_TICKET, originMessageId: null }).success).toBe(true);
      expect(schema.safeParse({ ...opened, originKind: 'SPLIT', originTicketId: FROM_TICKET, originMessageId: MESSAGE }).success).toBe(true);
      expect(schema.safeParse({ ...opened, originKind: null, originTicketId: null, originMessageId: null }).success).toBe(true);
    });

    it('accepts a ticket opened by moving another one to this product, by id (ADR-0095 §4, §8)', () => {
      expect(schema.safeParse({ ...opened, originKind: 'MOVE', originTicketId: FROM_TICKET, originMessageId: null }).success).toBe(true);
    });

    it('accepts a triage ticket opened by a reply to a ticket of an inactive product, by id (ADR-0115 §4)', () => {
      expect(schema.safeParse({ ...opened, productId: null, ownerTeamId: null, statusId: null, workflowVersion: null, source: 'EMAIL', originKind: 'INACTIVE_PRODUCT_REPLY', originTicketId: FROM_TICKET, originMessageId: null }).success).toBe(true);
    });

    // The outbox mapper validates an event again when it is read to be dispatched: one persisted before ADR-0035 has no such keys and must still pass.
    it('still accepts the payload of an event written before the origin existed', () => {
      expect(schema.safeParse(opened).success).toBe(true);
    });

    it.each([
      ['a kind that is not one', { originKind: 'DUPLICATE', originTicketId: FROM_TICKET }],
      ['a kind in lower case', { originKind: 'follow_up', originTicketId: FROM_TICKET }],
      ['a ticket that is not an id', { originKind: 'FOLLOW_UP', originTicketId: 'IBU-1042' }],
      ['a message that is not an id', { originKind: 'SPLIT', originTicketId: FROM_TICKET, originMessageId: 'sigue sin andar' }],
      ['free text where the kind goes', { originKind: 'Jane Doe <jane@example.test> wrote: please call me' }],
    ])('refuses %s', (_, override) => {
      expect(schema.safeParse({ ...opened, ...override }).success).toBe(false);
    });
  });

  // ADR-0116 §8: a ticket that entered through a product group names the group and the alias, by id. Never the label: it is text an administrator wrote.
  describe('ticket-opened and the group it entered through (ADR-0116 §8)', () => {
    const schema = ticketingEventSchemas['ticketing.ticket-opened'];
    const opened = valid['ticketing.ticket-opened'];
    const GROUP = '00000000-0000-7000-8000-0000000000a5';
    const ALIAS = '00000000-0000-7000-8000-0000000000a6';

    it('accepts the group and the alias by id, both null, or neither (an event written before ADR-0116)', () => {
      expect(schema.safeParse({ ...opened, groupId: GROUP, aliasId: ALIAS }).success).toBe(true);
      expect(schema.safeParse({ ...opened, groupId: null, aliasId: null }).success).toBe(true);
      expect(schema.safeParse(opened).success).toBe(true);
    });

    it.each([
      ['a group without an alias', { groupId: GROUP }],
      ['an alias without a group', { aliasId: ALIAS, groupId: null }],
      ['a group that is not an id', { groupId: 'Portal Acme', aliasId: ALIAS }],
      ['an alias that is not an id', { groupId: GROUP, aliasId: 'Facturación' }],
      ['the label of the alias', { groupId: GROUP, aliasId: ALIAS, aliasLabel: 'Facturación' }],
    ])('refuses %s', (_, override) => {
      expect(schema.safeParse({ ...opened, ...override }).success).toBe(false);
    });
  });

  it('accepts a ticket without a topic, and an assignment that replaces an assignee or fills an empty seat', () => {
    expect(ticketingEventSchemas['ticketing.ticket-opened'].safeParse({ ...valid['ticketing.ticket-opened'], topicId: null }).success).toBe(true);
    expect(ticketingEventSchemas['ticketing.ticket-assigned'].safeParse({ ...valid['ticketing.ticket-assigned'], from: AGENT }).success).toBe(true);
  });

  // Strict on purpose (golden rule 7): a message body, a name or an e-mail address refuses the event instead of reaching the outbox
  // and the audit trail. `externalId` is here too: it would pass the audit allowlist by its spelling (it ends in `Id`) and it is
  // whatever the sender chose (an e-mail Message-ID can carry an address).
  it.each(types.flatMap((type) => ['body', 'text', 'subject', 'email', 'displayName', 'name', 'externalId', 'number', 'phone'].map((key) => [type, key] as const)))(
    'refuses a %s that carries %s, a key it does not declare',
    (type, key) => {
      expect(ticketingEventSchemas[type].safeParse({ ...valid[type], [key]: 'jane@example.test' }).success).toBe(false);
    },
  );

  it.each(types)('refuses a %s with a missing key or an id that is not a UUID', (type) => {
    expect(ticketingEventSchemas[type].safeParse({}).success).toBe(false);
    const [firstKey] = Object.keys(valid[type]);
    expect(ticketingEventSchemas[type].safeParse({ ...valid[type], [firstKey!]: 'IBU-1042' }).success).toBe(false);
  });

  it.each([
    ['a priority outside the fixed set', { priority: 'CRITICAL' }],
    ['a priority in lower case', { priority: 'normal' }],
    ['a source that is not an intake source (Slack is not one, ADR-0033 is only a proposal)', { source: 'SLACK' }],
    ['a workflow version of zero', { workflowVersion: 0 }],
    ['a workflow version that is not an integer', { workflowVersion: 1.5 }],
  ])('refuses a ticket-opened with %s', (_, override) => {
    expect(ticketingEventSchemas['ticketing.ticket-opened'].safeParse({ ...valid['ticketing.ticket-opened'], ...override }).success).toBe(false);
  });

  it('opens a ticket in triage without a product, a team, a status or a version, and only with all four missing (ADR-0018, ADR-0048 §3)', () => {
    const schema = ticketingEventSchemas['ticketing.ticket-opened'];
    const triage = { ...valid['ticketing.ticket-opened'], productId: null, ownerTeamId: null, statusId: null, workflowVersion: null, source: 'EMAIL' };
    expect(schema.safeParse(triage).success).toBe(true);
    expect(schema.safeParse({ ...triage, statusId: STATUS }).success).toBe(false);
    expect(schema.safeParse({ ...valid['ticketing.ticket-opened'], ownerTeamId: null }).success).toBe(false);
    expect(ticketingEventSchemas['ticketing.customer-message-added'].safeParse({ ...valid['ticketing.customer-message-added'], productId: null }).success).toBe(true);
  });

  it('fixes the visibility of each message event: a customer message is PUBLIC and a note is INTERNAL, nothing else', () => {
    expect(ticketingEventSchemas['ticketing.customer-message-added'].safeParse({ ...valid['ticketing.customer-message-added'], visibility: 'INTERNAL' }).success).toBe(false);
    // ADR-0110 §5: a requester message an agent wrote names the agent by id, and only by id.
    expect(ticketingEventSchemas['ticketing.customer-message-added'].safeParse({ ...valid['ticketing.customer-message-added'], writtenByAgentId: PRODUCT }).success).toBe(true);
    expect(ticketingEventSchemas['ticketing.customer-message-added'].safeParse({ ...valid['ticketing.customer-message-added'], writtenByAgentId: 'Ada Lovelace' }).success).toBe(false);
    expect(ticketingEventSchemas['ticketing.internal-note-added'].safeParse({ ...valid['ticketing.internal-note-added'], visibility: 'PUBLIC' }).success).toBe(false);
  });

  // The audit trail keeps `from` and `to` (the categories here) and every key that ends in `Id`; all of them are closed sets or ids.
  describe('ticket-status-changed (ids of the two statuses, their categories, the workflow version: never a status name)', () => {
    const schema = ticketingEventSchemas['ticketing.ticket-status-changed'];
    const event = valid['ticketing.ticket-status-changed'];

    it.each([['NEW'], ['OPEN'], ['WAITING_CUSTOMER'], ['ON_HOLD'], ['SOLVED'], ['CLOSED']])('takes %s as a category on either side', (category) => {
      expect(schema.safeParse({ ...event, from: category, to: category }).success).toBe(true);
    });

    it.each([
      ['a category outside the fixed set', { to: 'DONE' }],
      ['a category in lower case', { from: 'open' }],
      ['the name of a status instead of a category', { to: 'En progreso' }],
      ['a status id that is not a UUID', { toStatusId: 'En progreso' }],
      ['a workflow version of zero', { workflowVersion: 0 }],
      ['a missing target', { toStatusId: undefined }],
      ['an empty list of open dependencies: the field is there only when some were open', { openDependencyTicketIds: [] }],
      ['an open dependency that is not a ticket id', { openDependencyTicketIds: ['IMP-214'] }],
    ])('refuses %s', (_, override) => {
      expect(schema.safeParse({ ...event, ...override }).success).toBe(false);
    });

    // ADR-0110 §3: resolved with open dependencies after the explicit confirmation; the dependent tickets by id only (golden rule 7).
    it('records the dependent tickets that were open when it was resolved anyway, by id', () => {
      const resolved = { ...event, to: 'SOLVED', openDependencyTicketIds: [OTHER_STATUS] };
      expect(schema.parse(resolved)).toEqual(resolved);
    });
  });

  describe('ticket-discarded (the reason is one of the three of ADR-0024 and the status the ticket had; no free text)', () => {
    const schema = ticketingEventSchemas['ticketing.ticket-discarded'];
    const event = valid['ticketing.ticket-discarded'];

    it.each([['SPAM'], ['AUTOMATED'], ['NOT_SUPPORT'], ['MOVED']])('takes the reason %s (MOVED: ADR-0095 §3)', (reason) => {
      expect(schema.safeParse({ ...event, reason }).success).toBe(true);
    });

    it.each([['spam'], ['OTHER'], ['a customer wrote please call me'], ['']])('refuses the reason %j: it is a closed set, and the audit trail keeps it', (reason) => {
      expect(schema.safeParse({ ...event, reason }).success).toBe(false);
    });

    // ADR-0018: the triage team discards a ticket that has no product, and so no status, yet.
    it('takes a ticket discarded from triage: no product and no status it had, both null and never left out', () => {
      expect(schema.safeParse({ ...event, productId: null, previousStatusId: null }).success).toBe(true);
      expect(schema.safeParse({ ticketId: event.ticketId, reason: 'SPAM' }).success).toBe(false);
    });
  });

  it('internal-note-added takes a note on a ticket in triage, which has no product yet (ADR-0018)', () => {
    expect(ticketingEventSchemas['ticketing.internal-note-added'].safeParse({ ...valid['ticketing.internal-note-added'], productId: null }).success).toBe(true);
  });

  it('ticket-restored says which status the ticket went back to and on which workflow version, and refuses a version of zero', () => {
    const schema = ticketingEventSchemas['ticketing.ticket-restored'];
    expect(schema.safeParse(valid['ticketing.ticket-restored']).success).toBe(true);
    expect(schema.safeParse({ ...valid['ticketing.ticket-restored'], workflowVersion: 0 }).success).toBe(false);
  });

  // ADR-0142 §6: ids and numbers only.
  it('ticket-workflow-version-changed names the ticket, the two versions and the pass, and refuses anything else that rides along', () => {
    const schema = ticketingEventSchemas['ticketing.ticket-workflow-version-changed'];
    const event = valid['ticketing.ticket-workflow-version-changed'];
    expect(schema.safeParse(event).success).toBe(true);
    expect(schema.safeParse({ ...event, from: 0 }).success).toBe(false);
    expect(schema.safeParse({ ...event, migrationId: 'pass-1' }).success).toBe(false);
    expect(schema.safeParse({ ...event, number: 'IBU-1' }).success).toBe(false);
  });

  it('ticket-migration-requested and -finished carry ids, a version and closed sets, never a name', () => {
    const requested = ticketingEventSchemas['ticketing.ticket-migration-requested'];
    expect(requested.safeParse(valid['ticketing.ticket-migration-requested']).success).toBe(true);
    expect(requested.safeParse({ ...valid['ticketing.ticket-migration-requested'], fromStatusIds: ['Nuevo'] }).success).toBe(false);
    const finished = ticketingEventSchemas['ticketing.ticket-migration-finished'];
    expect(finished.safeParse(valid['ticketing.ticket-migration-finished']).success).toBe(true);
    expect(finished.safeParse({ ...valid['ticketing.ticket-migration-finished'], status: 'RUNNING' }).success).toBe(false);
  });

  // ADR-0039: the help desk rewrote the subject. The subject is text a person typed (personal data), so the event says which ticket changed and nothing of it.
  it('ticket-subject-changed names the ticket and its product, and refuses the subject itself and anything else that rides along', () => {
    const schema = ticketingEventSchemas['ticketing.ticket-subject-changed'];
    expect(schema.safeParse(valid['ticketing.ticket-subject-changed']).success).toBe(true);
    expect(schema.safeParse({ ...valid['ticketing.ticket-subject-changed'], subject: 'Jane Doe <jane@example.test> wrote: please call me' }).success).toBe(false);
    expect(schema.safeParse({ ticketId: TICKET }).success).toBe(false);
  });

  // A7: the help desk changed the priority. Both ends are the fixed set of ADR-0020 (not personal data), so the audit trail keeps `from` and `to`.
  describe('ticket-priority-changed (the ticket, its product and the two priorities)', () => {
    const schema = ticketingEventSchemas['ticketing.ticket-priority-changed'];
    const event = valid['ticketing.ticket-priority-changed'];

    it.each([
      ['a priority outside the fixed set to start from', { from: 'CRITICAL' }],
      ['a priority outside the fixed set to end in', { to: 'whatever the agent typed' }],
      ['no starting priority', { from: undefined }],
      ['no final priority', { to: undefined }],
      ['anything that rides along', { reason: 'Jane Doe called again' }],
    ])('refuses %s', (_, change) => {
      expect(schema.safeParse({ ...event, ...change }).success).toBe(false);
    });
  });

  // ADR-0041: the company in a ticket's snapshot of its customer changed. Ids only: no name of the company, none of the customer.
  describe('ticket-company-changed (the ticket, its product and the two companies by id)', () => {
    const schema = ticketingEventSchemas['ticketing.ticket-company-changed'];
    const event = valid['ticketing.ticket-company-changed'];

    it('takes a company to none and none to a company', () => {
      expect(schema.safeParse({ ...event, from: COMPANY, to: null }).success).toBe(true);
      expect(schema.safeParse(event).success).toBe(true);
    });

    // ADR-0092 §2: a ticket in triage takes the company added by domain; it has no product yet.
    it('takes a ticket in triage, whose product is null', () => {
      expect(schema.safeParse({ ...event, productId: null }).success).toBe(true);
    });

    it.each([
      ['a product that is not an id', { productId: 'IBU' }],
      ['a company that is not an id', { to: 'Acme Corp' }],
      ['a starting company that is not an id', { from: 'Acme Corp' }],
      ['no final company (null is none)', { to: undefined }],
      ['the name of the customer riding along', { displayName: 'Jane Doe' }],
      ['an address riding along', { email: 'jane@acme.example.com' }],
    ])('refuses %s', (_, change) => {
      expect(schema.safeParse({ ...event, ...change }).success).toBe(false);
    });
  });

  // ADR-0042: the owner team put another topic of the tree on the ticket. Ids only: no name of a topic travels (golden rule 7).
  describe('ticket-topic-changed (the ticket, its product and the two topics by id)', () => {
    const schema = ticketingEventSchemas['ticketing.ticket-topic-changed'];
    const event = valid['ticketing.ticket-topic-changed'];

    it('takes a ticket from no topic or from a topic to a topic', () => {
      expect(schema.safeParse(event).success).toBe(true);
      expect(schema.safeParse({ ...event, from: TOPIC }).success).toBe(true);
    });

    it.each([
      ['no final topic: a change never takes the topic out', { to: null }],
      ['a topic that is a name', { to: 'Problema de Login' }],
      ['a starting topic that is a name', { from: 'Aplicación Mobile' }],
      ['no final topic at all', { to: undefined }],
      ['the name of the topic riding along', { name: 'Problema de Login' }],
    ])('refuses %s', (_, change) => {
      expect(schema.safeParse({ ...event, ...change }).success).toBe(false);
    });
  });

  // ADR-0141 §7: an agent changed who is in copy on an e-mail ticket. How many people only: the addresses never travel (golden rule 7, ADR-0127 §3).
  describe('ticket-participants-changed (the ticket, its product and how many addresses entered and left the copy)', () => {
    const schema = ticketingEventSchemas['ticketing.ticket-participants-changed'];
    const event = valid['ticketing.ticket-participants-changed'];

    it('takes addresses that entered, addresses that left, or both', () => {
      expect(schema.safeParse(event).success).toBe(true);
      expect(schema.safeParse({ ...event, addedCount: 0, removedCount: 1 }).success).toBe(true);
      expect(schema.safeParse({ ...event, addedCount: 3, removedCount: 2 }).success).toBe(true);
    });

    it.each([
      ['a change that changes nothing', { addedCount: 0, removedCount: 0 }],
      ['a negative count', { removedCount: -1 }],
      ['a count that is not whole', { addedCount: 1.5 }],
      ['no count of removed addresses', { removedCount: undefined }],
      ['more addresses than a copy holds', { addedCount: 51 }],
      ['no product', { productId: null }],
      ['the addresses riding along', { addresses: ['vendor@supplier.example.com'] }],
      ['the added addresses riding along', { added: ['vendor@supplier.example.com'] }],
    ])('refuses %s', (_, change) => {
      expect(schema.safeParse({ ...event, ...change }).success).toBe(false);
    });
  });

  // ADR-0091 §2, §6: tags entered or left the ticket. Ids only: no name of a tag travels (golden rule 7).
  describe('ticket-tags-changed (the ticket, its product and the tags that entered and left, by id)', () => {
    const schema = ticketingEventSchemas['ticketing.ticket-tags-changed'];
    const event = valid['ticketing.ticket-tags-changed'];

    it('takes tags that entered, tags that left, or both', () => {
      expect(schema.safeParse(event).success).toBe(true);
      expect(schema.safeParse({ ...event, added: [], removed: [TOPIC] }).success).toBe(true);
      expect(schema.safeParse({ ...event, added: [COMPANY], removed: [TOPIC] }).success).toBe(true);
    });

    it.each([
      ['a tag that is a name', { added: ['Riesgo de churn'] }],
      ['a removed tag that is a name', { removed: ['Riesgo de churn'] }],
      ['no list of removed tags', { removed: undefined }],
      ['more than 50 tags at once', { added: Array.from({ length: 51 }, () => TOPIC) }],
      ['no product', { productId: null }],
      ['the names of the tags riding along', { names: ['Riesgo de churn'] }],
    ])('refuses %s', (_, change) => {
      expect(schema.safeParse({ ...event, ...change }).success).toBe(false);
    });
  });

  // ADR-0035: a customer message moves a SOLVED ticket to the OPEN category as the system. Only ids and the two categories (the audit trail keeps
  // `from`, `to` and every key that ends in `Id`): the message that caused it is named by its id, never by a word of it.
  describe('ticket-reopened (the two statuses by id, SOLVED to OPEN, the workflow version and the message that caused it)', () => {
    const schema = ticketingEventSchemas['ticketing.ticket-reopened'];
    const event = valid['ticketing.ticket-reopened'];

    it.each([
      ['a category other than SOLVED to start from', { from: 'CLOSED' }],
      ['a category other than OPEN to end in', { to: 'NEW' }],
      ['the name of a status instead of a category', { to: 'En progreso' }],
      ['a workflow version of zero', { workflowVersion: 0 }],
      ['no message that caused it', { messageId: undefined }],
      ['a message that is not an id', { messageId: 'sigue sin andar' }],
    ])('refuses %s', (_, override) => {
      expect(schema.safeParse({ ...event, ...override }).success).toBe(false);
    });
  });

  it('refuses an assignment to nobody: unassigning is its own event (ADR-0063 §3)', () => {
    expect(ticketingEventSchemas['ticketing.ticket-assigned'].safeParse({ ...valid['ticketing.ticket-assigned'], to: null }).success).toBe(false);
  });

  it('refuses an unassignment that names nobody or names where it went', () => {
    const schema = ticketingEventSchemas['ticketing.ticket-unassigned'];
    expect(schema.safeParse({ ...valid['ticketing.ticket-unassigned'], from: null }).success).toBe(false);
    expect(schema.safeParse({ ...valid['ticketing.ticket-unassigned'], to: AGENT }).success).toBe(false);
  });

  it('sla-at-risk and sla-breached name one of the two customer clocks, and refuse anything else (golden rule 7)', () => {
    for (const type of ['ticketing.sla-at-risk', 'ticketing.sla-breached'] as const) {
      expect(ticketingEventSchemas[type].safeParse({ ticketId: TICKET, productId: PRODUCT, clock: 'TAKE' }).success).toBe(false);
      expect(ticketingEventSchemas[type].safeParse({ ...valid[type], number: 'IBU-7' }).success).toBe(false);
    }
  });

  it('sla-at-risk and sla-breached may carry the target of the clock in whole business minutes, and refuse one that is not', () => {
    for (const type of ['ticketing.sla-at-risk', 'ticketing.sla-breached'] as const) {
      expect(ticketingEventSchemas[type].parse({ ...valid[type], targetMinutes: 480 })).toEqual({ ...valid[type], targetMinutes: 480 });
      expect(ticketingEventSchemas[type].parse(valid[type])).toEqual(valid[type]); // recorded before the target travelled
      for (const targetMinutes of [0, -60, 1.5, '480', null]) expect(ticketingEventSchemas[type].safeParse({ ...valid[type], targetMinutes }).success).toBe(false);
    }
  });
});

// ADR-0118 §3: custom field values that entered, changed or left a ticket, by field id and key; never a label as the field's name.
describe('ticket-custom-fields-changed (each field by id and key with the value before and after)', () => {
  const schema = ticketingEventSchemas['ticketing.ticket-custom-fields-changed'];
  const event = valid['ticketing.ticket-custom-fields-changed'];
  const change = event.changes[0];

  it('takes a value that entered, changed or left, of every scalar type', () => {
    expect(schema.safeParse(event).success).toBe(true);
    expect(schema.safeParse({ ...event, changes: [{ ...change, from: { value: 3 }, to: { value: true } }, { ...change, from: { value: '2026-05-01' }, to: null }] }).success).toBe(true);
  });

  it('says when the customer answered through the link of a request (ADR-0145 §7), and nothing else of where it came from', () => {
    expect(schema.safeParse({ ...event, origin: 'FIELD_REQUEST' }).success).toBe(true);
    expect(schema.safeParse({ ...event, origin: 'WIDGET' }).success).toBe(false);
  });

  it.each([
    ['no change at all', { changes: [] }],
    ['a field by its label instead of its key', { changes: [{ ...change, key: 'Plataforma del cliente' }] }],
    ['a value that is an object', { changes: [{ ...change, to: { value: { nested: true } } }] }],
    ['a TEXT past 500 characters', { changes: [{ ...change, to: { value: 'x'.repeat(501) } }] }],
    ['the labels of the field riding along', { changes: [{ ...change, fieldLabel: 'Plataforma' }] }],
    ['no product', { productId: null }],
  ])('refuses %s', (_, override) => {
    expect(schema.safeParse({ ...event, ...override }).success).toBe(false);
  });
});
