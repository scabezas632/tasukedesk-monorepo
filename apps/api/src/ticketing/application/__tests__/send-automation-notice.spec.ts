import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { FakeSystemNoticeChannel } from '../../../../test/fakes/fake-system-notice-channel.js';
import { FakeOpenEscalationsReader, FakeReplySettingsDirectory, FakeTeamDirectory } from '../../../../test/fakes/fake-ticketing-ports.js';
import { InMemoryEmailConversationRepository } from '../../../../test/in-memory/in-memory-email-conversation.repository.js';
import { InMemoryEventRecorder } from '../../../../test/in-memory/in-memory-event-recorder.js';
import { InMemoryFieldRequestLog } from '../../../../test/in-memory/in-memory-field-request.log.js';
import { InMemoryMessageRepository } from '../../../../test/in-memory/in-memory-message.repository.js';
import { InMemorySupportAddressDirectory, InMemorySystemNoticeLog, InMemorySystemNoticeQuota } from '../../../../test/in-memory/in-memory-system-notice.log.js';
import { InMemoryTicketRepository } from '../../../../test/in-memory/in-memory-ticket.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { None, Some } from '../../../shared/kernel/result.js';
import type { Option } from '../../../shared/kernel/result.js';
import { EmailConversation } from '../../domain/email-conversation.js';
import { Message } from '../../domain/message.js';
import { Ticket } from '../../domain/ticket.js';
import { TicketNumber } from '../../domain/ticket-number.js';
import { CustomerChannelCheck } from '../customer-channel-check.js';
import type { AutomationNoticeTemplateDirectory, AutomationRuleNotice } from '../ports/automation-notice-template.directory.js';
import type { CustomFieldCatalogField, CustomFieldFormEntry, TicketCustomFieldValue } from '../../domain/ticket-custom-fields.js';
import type { FieldRequestLink } from '../ports/field-request-link.js';
import { SendSystemNotice } from '../send-system-notice.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const TEAM = '00000000-0000-7000-8000-0000000000b1';
const STATUS = '00000000-0000-7000-8000-0000000000c1';
const JANE = '00000000-0000-7000-8000-0000000000c9';
const RULE = '00000000-0000-7000-8000-0000000000d1';
const OTHER_RULE = '00000000-0000-7000-8000-0000000000d2';
const ESCALATION_RULE = '00000000-0000-7000-8000-0000000000d3';
const OTHER_ESCALATION_RULE = '00000000-0000-7000-8000-0000000000d4';
const MOVE_RULE = '00000000-0000-7000-8000-0000000000d5';
const MAILBOX = '00000000-0000-7000-8000-0000000000e9';
const SOLVED_STATUS = '00000000-0000-7000-8000-0000000000c2';
const WINDOW = '00000000-0000-7000-8000-0000000000e1';
const KEY = '00000000-0000-7000-8000-0000000000f1';
const LATER_KEY = '00000000-0000-7000-8000-0000000000f2';
const BODY = 'It never arrived, my card is 4111';
const FIELDS_RULE = '00000000-0000-7000-8000-0000000000d6';
const PROJECT = '00000000-0000-7000-8000-00000000f301';
const NOTE = '00000000-0000-7000-8000-00000000f302';
const MISSING_RULE = '00000000-0000-7000-8000-0000000000d7';
const REMINDER_RULE = '00000000-0000-7000-8000-0000000000d8';
const LINK_RULE = '00000000-0000-7000-8000-0000000000d9';
const INVOICE = '00000000-0000-7000-8000-00000000f303';
const COPY = '00000000-0000-7000-8000-00000000f304';

/** The templates of the rules that still send a notice, as the automations context answers them. */
class FakeTemplates implements AutomationNoticeTemplateDirectory {
  readonly templates = new Map<string, string>([
    [RULE, 'Hola {{contact.firstName}}: recibimos «{{ticket.subject}}» ({{ticket.number}}) en {{product.name}}.'],
    [OTHER_RULE, 'Tu consulta {{ticket.number}} sigue abierta.'],
    [ESCALATION_RULE, 'Hola {{contact.firstName}}: otro equipo revisa {{ticket.number}}.'],
    [OTHER_ESCALATION_RULE, 'Otro equipo sigue con {{ticket.number}}.'],
    [MOVE_RULE, 'Hola {{contact.firstName}}: tu consulta {{ticket.previousNumber}} es ahora {{ticket.number}}.'],
    [MISSING_RULE, 'Para avanzar con {{ticket.number}} necesitamos:\n{{ticket.missingFields}}'],
    [LINK_RULE, 'Complétalos aquí: {{ticket.missingFieldsLink}}'],
    [REMINDER_RULE, 'Todavía nos falta:\n{{ ticket.missingFields }}'],
    [FIELDS_RULE, 'Tu consulta de la obra {{ticket.fields.project}}{{ticket.fields.note}} sigue abierta.'],
  ]);
  /** The rules whose trigger is «escalation created». */
  readonly onEscalation = new Set<string>([ESCALATION_RULE, OTHER_ESCALATION_RULE]);
  /** The rules by time. */
  readonly byTime = new Set<string>([REMINDER_RULE]);
  noticeOf(productId: string, ruleId: string): Promise<Option<AutomationRuleNotice>> {
    const template = this.templates.get(ruleId);
    return Promise.resolve(productId === PRODUCT && template !== undefined ? Some({ template, onEscalation: this.onEscalation.has(ruleId), byTime: this.byTime.has(ruleId) }) : None);
  }
}

/** ADR-0085 §3, §6: the customer notice of a rule leaves through the system notice port, with its admin's template and the allowed fields only. */
describe('SendSystemNotice: the notice of an automation rule (ADR-0085 §3)', () => {
  let tickets: InMemoryTicketRepository;
  let messages: InMemoryMessageRepository;
  let channel: FakeSystemNoticeChannel;
  let log: InMemorySystemNoticeLog;
  let events: InMemoryEventRecorder;
  let templates: FakeTemplates;
  let quota: InMemorySystemNoticeQuota;
  let escalations: FakeOpenEscalationsReader;
  let conversations: InMemoryEmailConversationRepository;
  let catalog: CustomFieldCatalogField[];
  let form: CustomFieldFormEntry[];
  let fieldRequests: InMemoryFieldRequestLog;
  let send: SendSystemNotice;
  let logger: FakeAppLogger;
  let links: unknown[];
  let canIssue: boolean;
  let number = 3000;
  const clock = new FakeClock(new Date('2026-10-24T12:00:00.000Z'));
  const ids = new FakeIdGenerator();
  const contexts = new DefaultDomainContextFactory(clock, ids);
  const system = () => contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'email-intake' } });

  beforeEach(() => {
    tickets = new InMemoryTicketRepository();
    messages = new InMemoryMessageRepository();
    conversations = new InMemoryEmailConversationRepository();
    const settings = new FakeReplySettingsDirectory();
    settings.set(PRODUCT, 'Acme', { escalationNotice: { enabled: true, template: 'Hola {{contact.firstName}}: otro equipo revisa {{ticket.number}}.' } });
    const teams = new FakeTeamDirectory();
    teams.name(TEAM, 'Soporte Acme');
    channel = new FakeSystemNoticeChannel();
    log = new InMemorySystemNoticeLog();
    events = new InMemoryEventRecorder();
    templates = new FakeTemplates();
    quota = new InMemorySystemNoticeQuota({ limit: 3, windowMs: 24 * 3600 * 1000 });
    escalations = new FakeOpenEscalationsReader();
    catalog = [];
    form = [];
    fieldRequests = new InMemoryFieldRequestLog();
    logger = new FakeAppLogger();
    links = [];
    canIssue = true;
    const fieldRequestLink: FieldRequestLink = {
      get canIssue() {
        return canIssue;
      },
      linkFor: (input) => {
        links.push(input);
        return Promise.resolve(`https://api.example.com/fields/${input.requestId}`);
      },
    };
    send = new SendSystemNotice({
      fieldRequestLink,
      customFields: { catalogOf: (productId) => Promise.resolve(productId === PRODUCT ? catalog : []), formOf: () => Promise.resolve({ fields: form }) },
      fieldRequests,
      tickets, messages, conversations, settings, teams, channel, log, events, contexts,
      addresses: new InMemorySupportAddressDirectory(),
      logger,
      escalations,
      automationNotices: templates,
      quota,
      channelCheck: new CustomerChannelCheck({ anyReadOnly: () => Promise.resolve(false) }, conversations),
      unitOfWork: new InMemoryUnitOfWork(),
    });
  });

  const openTicket = async (source = 'EMAIL'): Promise<{ ticketId: string; number: string }> => {
    number += 1;
    const firstMessageId = ids.next();
    const ticket = expectOk(Ticket.open({
      source, contactId: JANE, contact: { displayName: 'Jane Doe', email: 'jane@example.org', companyId: null }, firstMessageId, firstMessageBody: BODY, subject: 'My order',
      number: expectOk(TicketNumber.of('IBU', number)), productId: PRODUCT, ownerTeamId: TEAM, statusId: STATUS, workflowVersion: 1,
    }, system()));
    expectOk(await tickets.save(ticket));
    const email = { messageId: `first-${number}@example.org`, senderAuthenticated: true, quoteStart: null, truncated: false, rejectedAttachments: [] };
    expectOk(await messages.saveReceived(expectOk(Message.openingMessage({ id: firstMessageId, ticketId: ticket.id, contactId: JANE, body: BODY, email }, system()))));
    return { ticketId: ticket.id, number: ticket.number };
  };
  const run = (ticketId: string, ruleId = RULE, noticeKey = KEY) => send.execute({ tenantId: TEST_TENANT_ID, ticketId, kind: 'AUTOMATION_NOTICE', ruleId, noticeKey, attempt: 1 });

  it('leaves once per rule and event, in the thread of the ticket, with the rule\'s template and the allowed fields only', async () => {
    const opened = await openTicket();
    expect(await run(opened.ticketId)).toEqual({ kind: 'COMPLETED' });
    expect(channel.handed).toHaveLength(1);
    expect(channel.handed[0]).toMatchObject({
      kind: 'AUTOMATION_NOTICE',
      ticketId: opened.ticketId,
      subject: { kind: 'REPLY_TO', customerSubject: 'My order' },
      text: `Hola Jane: recibimos «My order» (${opened.number}) en Acme.`,
      senderName: 'Soporte Acme',
      thread: { inReplyTo: `first-${opened.number.slice(4)}@example.org` },
    });
    expect(JSON.stringify(channel.handed)).not.toContain('4111');
    expect(log.records()).toEqual([expect.objectContaining({ kind: 'AUTOMATION_NOTICE', windowKey: KEY, status: 'SENT' })]);
    expect(events.events.map((event) => [event.type, event.payload])).toEqual([['ticketing.automation-notice-sent', { ticketId: opened.ticketId, productId: PRODUCT, ruleId: RULE }]]);

    await run(opened.ticketId);
    expect(channel.handed).toHaveLength(1);
    await run(opened.ticketId, RULE, LATER_KEY); // another event of the rule: another notice
    expect(channel.handed).toHaveLength(2);
  });

  /**
   * ADR-0095 sections 6 and 10: a move or a split into another product opens the ticket with copies, which keep no e-mail facts of their own; the sender check
   * is the copied conversation's, and the notice may name the number of the ticket it came from.
   */
  describe('on a ticket a move or a split into another product opened', () => {
    const openedFrom = async (kind: 'MOVE' | 'SPLIT', conversation: boolean | 'unauthenticated' = true): Promise<{ origin: { ticketId: string; number: string }; ticketId: string; number: string }> => {
      const origin = await openTicket();
      const [opening] = await messages.findByTicket(origin.ticketId);
      number += 1;
      const firstMessageId = ids.next();
      const opened = expectOk(Ticket.open({
        source: 'EMAIL', contactId: JANE, contact: { displayName: 'Jane Doe', email: 'jane@example.org', companyId: null }, firstMessageId, firstMessageBody: BODY,
        number: expectOk(TicketNumber.of('ABC', number)), productId: PRODUCT, ownerTeamId: TEAM, statusId: STATUS, workflowVersion: 1,
        ...(kind === 'SPLIT' ? { origin: { kind: 'SPLIT' as const, ticketId: origin.ticketId, messageId: (opening as Message).id } } : {}),
      }, system()));
      const ticket = kind === 'MOVE' ? Ticket.fromSnapshot({ ...opened.toSnapshot(), origin: { kind: 'MOVE', ticketId: origin.ticketId } }) : opened;
      expectOk(await tickets.save(ticket));
      expectOk(await messages.save(expectOk(Message.copyOf(opening as Message, { ticketId: ticket.id, id: firstMessageId }, system()))));
      if (conversation !== false) {
        const started = EmailConversation.start({ ticketId: origin.ticketId, participants: [], senderAuthenticated: conversation === true, thread: { mailboxId: MAILBOX, threadId: 'thread-1' } });
        expectOk(await conversations.save(started.copyFor(ticket.id)));
      }
      return { origin, ticketId: ticket.id, number: ticket.number };
    };

    it.each([['MOVE'], ['SPLIT']] as const)('leaves for a %s with the number of the ticket it came from, the copied conversation standing for the sender check', async (kind) => {
      const { origin, ticketId, number: newNumber } = await openedFrom(kind);
      expect(await run(ticketId, MOVE_RULE)).toEqual({ kind: 'COMPLETED' });
      expect(channel.handed.map((notice) => notice.text)).toEqual([`Hola Jane: tu consulta ${origin.number} es ahora ${newNumber}.`]);
      expect(JSON.stringify(channel.handed)).not.toContain('4111');
    });

    it('still skips it when the copied conversation was never authenticated, or there is none', async () => {
      const unauthenticated = await openedFrom('MOVE', 'unauthenticated');
      await run(unauthenticated.ticketId, MOVE_RULE);
      const none = await openedFrom('MOVE', false);
      await run(none.ticketId, MOVE_RULE);
      expect(channel.handed).toEqual([]);
      expect(log.records().map((record) => record.reason)).toEqual(['SENDER_NOT_AUTHENTICATED', 'SENDER_NOT_AUTHENTICATED']);
    });
  });

  // ADR-0118 §13, golden rule 1: a customer notice shows a custom field the customer sees, by its label; one the customer no longer sees renders as nothing.
  it('fills the custom field placeholders with the values the customer sees only, read when it leaves', async () => {
    catalog = [
      { fieldId: PROJECT, key: 'project', type: 'SELECT', fill: 'MANUAL', archived: false, visibleToCustomer: true },
      { fieldId: NOTE, key: 'note', type: 'TEXT', fill: 'MANUAL', archived: false, visibleToCustomer: false },
    ];
    const opened = await openTicket();
    const ticket = (await tickets.findById(opened.ticketId)).unwrap();
    expectOk(await tickets.save(Ticket.fromSnapshot({
      ...ticket.toSnapshot(),
      customFields: [
        { fieldId: PROJECT, key: 'project', type: 'SELECT', fill: 'MANUAL', value: 'obra-1', label: 'Las Condes' },
        { fieldId: NOTE, key: 'note', type: 'TEXT', fill: 'MANUAL', value: ' (secret note for agents)' },
      ],
    })));
    expect(await run(opened.ticketId, FIELDS_RULE)).toEqual({ kind: 'COMPLETED' });
    expect(channel.handed[0]?.text).toBe('Tu consulta de la obra Las Condes sigue abierta.');
  });

  // ADR-0145 §2-§3: a notice that names the missing fields asks for what the ticket misses when it leaves, and never twice for the same.
  describe('a notice that asks for the missing fields', () => {
    const entry = (fieldId: string, key: string, label: string, override: Partial<CustomFieldFormEntry> = {}): CustomFieldFormEntry => ({
      fieldId, key, type: 'TEXT', fill: 'MANUAL', rule: 'REQUIRED', visibleToCustomer: true, definition: { label, help: null, type: 'TEXT', options: [] }, ...override,
    });
    const invoice = entry(INVOICE, 'invoice', 'Número de factura');
    const copy = entry(COPY, 'copy', 'Copia de la factura', { type: 'FILE', definition: { label: 'Copia de la factura', help: null, type: 'FILE', options: [], maxFiles: 3, accepts: ['IMAGE', 'PDF'] } });
    const projectId = entry(PROJECT, 'projectId', 'Obra', { type: 'SELECT', source: 'HOST' });
    const fill = async (ticketId: string, ...customFields: TicketCustomFieldValue[]): Promise<void> => {
      const ticket = (await tickets.findById(ticketId)).unwrap();
      expectOk(await tickets.save(Ticket.fromSnapshot({ ...ticket.toSnapshot(), customFields })));
    };
    const outcomes = (): unknown[] => log.records().map((record) => [record.status, record.reason]);
    const key = (n: number): string => `00000000-0000-7000-8000-00000000fa0${n}`;

    beforeEach(() => {
      form = [invoice, copy, projectId];
    });

    it('names what the ticket misses when it leaves, never a field only the product knows, and remembers what it asked by ids', async () => {
      const opened = await openTicket();
      await fill(opened.ticketId, { fieldId: INVOICE, key: 'invoice', type: 'TEXT', fill: 'MANUAL', value: 'F-9876' });
      expect(await run(opened.ticketId, MISSING_RULE)).toEqual({ kind: 'COMPLETED' });
      expect(channel.handed.map((notice) => notice.text)).toEqual([`Para avanzar con ${opened.number} necesitamos:\n- Copia de la factura: hasta 3 archivos, imágenes o PDF`]);
      expect(fieldRequests.records()).toEqual([{ id: log.records()[0]?.id, ticketId: opened.ticketId, contactId: JANE, ruleId: MISSING_RULE, fieldIds: [COPY], requestedAt: clock.now(), expiresAt: null }]);
    });

    it('does not leave when nothing the customer can answer is missing, and takes no place in the limit per address', async () => {
      const opened = await openTicket();
      form = [projectId, { ...invoice, rule: 'OPTIONAL' }];
      for (const n of [1, 2, 3]) await run(opened.ticketId, MISSING_RULE, key(n));
      expect(outcomes()).toEqual([['SKIPPED', 'NO_MISSING_FIELDS'], ['SKIPPED', 'NO_MISSING_FIELDS'], ['SKIPPED', 'NO_MISSING_FIELDS']]);
      expect(fieldRequests.records()).toEqual([]);
      form = [invoice];
      await run(opened.ticketId, MISSING_RULE, key(4));
      expect(outcomes().at(-1)).toEqual(['SENT', null]);
    });

    it('does not ask again for fields the ticket was already asked for, whatever rule asked, and asks again once another one is missing', async () => {
      const opened = await openTicket();
      form = [invoice];
      await run(opened.ticketId, MISSING_RULE, key(1));
      await run(opened.ticketId, MISSING_RULE, key(2));
      form = [invoice, copy];
      await run(opened.ticketId, MISSING_RULE, key(3));
      expect(outcomes()).toEqual([['SENT', null], ['SKIPPED', 'ALREADY_REQUESTED'], ['SENT', null]]);
      expect(channel.handed.at(-1)?.text).toContain('- Número de factura\n- Copia de la factura');
      const other = await openTicket();
      await run(other.ticketId, MISSING_RULE, key(4)); // another ticket was never asked
      expect(outcomes().at(-1)).toEqual(['SENT', null]);
    });

    it('lets a rule by time remind what was already asked', async () => {
      const opened = await openTicket();
      form = [invoice];
      await run(opened.ticketId, MISSING_RULE, key(1));
      await run(opened.ticketId, REMINDER_RULE, key(2));
      expect(channel.handed.at(-1)?.text).toBe('Todavía nos falta:\n- Número de factura');
    });

    it('remembers nothing when the notice never left', async () => {
      const opened = await openTicket();
      form = [invoice];
      channel.answer({ kind: 'PERMANENT_FAILURE', reason: 'RECIPIENT_REJECTED' });
      await run(opened.ticketId, MISSING_RULE, key(1));
      expect(outcomes()).toEqual([['FAILED', 'RECIPIENT_REJECTED']]);
      expect(fieldRequests.records()).toEqual([]);
    });

    // ADR-0145 §5, §9: the link is of the request the e-mail makes, works for 14 days and exists only in the e-mail.
    it('sends the link of the request it makes, which works for 14 days, under the same conditions as the list', async () => {
      const opened = await openTicket();
      await run(opened.ticketId, LINK_RULE, key(1));
      const id = log.records()[0]?.id as string;
      const expiresAt = new Date(clock.now().getTime() + 14 * 24 * 60 * 60 * 1000);
      expect(links).toEqual([{ requestId: id, tenantId: TEST_TENANT_ID, expiresAt }]);
      expect(channel.handed[0]?.text).toBe(`Complétalos aquí: https://api.example.com/fields/${id}`);
      expect(fieldRequests.records()).toEqual([{ id, ticketId: opened.ticketId, contactId: JANE, ruleId: LINK_RULE, fieldIds: [INVOICE, COPY], requestedAt: clock.now(), expiresAt }]);
      expect(JSON.stringify([log.records(), fieldRequests.records(), events.events, logger])).not.toContain('https://api.example.com');
      await run(opened.ticketId, LINK_RULE, key(2));
      form = [projectId];
      await run(opened.ticketId, LINK_RULE, key(3));
      expect(outcomes()).toEqual([['SENT', null], ['SKIPPED', 'ALREADY_REQUESTED'], ['SKIPPED', 'NO_MISSING_FIELDS']]);
    });

    it('makes no link for a notice that only lists them', async () => {
      const opened = await openTicket();
      await run(opened.ticketId, MISSING_RULE, key(1));
      expect(links).toEqual([]);
    });

    it('does not leave with a gap in the place of the link when the installation cannot sign one', async () => {
      canIssue = false;
      const opened = await openTicket();
      await run(opened.ticketId, LINK_RULE, key(1));
      expect(outcomes()).toEqual([['SKIPPED', 'LINK_UNAVAILABLE']]);
      expect(channel.handed).toEqual([]);
      await run(opened.ticketId, MISSING_RULE, key(2)); // the list needs no link
      expect(outcomes().at(-1)).toEqual(['SENT', null]);
    });

    it('asks nothing of the form for a notice that does not name them', async () => {
      const opened = await openTicket();
      form = [];
      await run(opened.ticketId, OTHER_RULE);
      expect(outcomes()).toEqual([['SENT', null]]);
      expect(fieldRequests.records()).toEqual([]);
    });
  });

  it('skips the notice of a rule that was turned off or lost its notice meanwhile, and of a ticket that is not an e-mail one', async () => {
    const opened = await openTicket();
    templates.templates.delete(RULE);
    await run(opened.ticketId);
    const web = await openTicket('WEB');
    await run(web.ticketId, OTHER_RULE);
    expect(channel.handed).toEqual([]);
    expect(log.records().map((record) => [record.ticketId, record.status, record.reason])).toEqual([
      [opened.ticketId, 'SKIPPED', 'DISABLED'],
      [web.ticketId, 'SKIPPED', 'NOT_EMAIL'],
    ]);
  });

  it('counts the limit per address for each rule apart, as each kind of notice is counted apart', async () => {
    const tickets = [await openTicket(), await openTicket(), await openTicket(), await openTicket()];
    for (const [index, opened] of tickets.entries()) await run(opened.ticketId, RULE, `00000000-0000-7000-8000-00000000f1${String(index).padStart(2, '0')}`);
    expect(log.records().map((record) => record.reason)).toEqual([null, null, null, 'RATE_LIMITED']);
    await run((tickets[3] as { ticketId: string }).ticketId, OTHER_RULE);
    expect(channel.handed).toHaveLength(4);
  });

  describe('a rule that runs on «escalation created»: the guards of the ADR-0053 notice it replaced (ADR-0085 §9)', () => {
    const reasons = (ticketId: string) => log.records().filter((record) => record.ticketId === ticketId).map((record) => [record.status, record.reason]);
    const sentEscalationNotice = async (ticketId: string, at: Date) => {
      const record = await log.open({ id: ids.next(), ticketId, kind: 'ESCALATION_NOTICE', productId: PRODUCT, at, windowKey: ids.next() });
      await log.settle(record.id, { status: 'SENT', at });
    };

    it('leaves while the ticket still has an open escalation, never once every escalation closed during the grace wait', async () => {
      const open = await openTicket();
      escalations.open(open.ticketId, WINDOW);
      await run(open.ticketId, ESCALATION_RULE);
      const closed = await openTicket();
      await run(closed.ticketId, ESCALATION_RULE);
      expect(reasons(open.ticketId)).toEqual([['SENT', null]]);
      expect(reasons(closed.ticketId)).toEqual([['SKIPPED', 'WINDOW_CLOSED']]);
      expect(log.records().every((record) => record.onEscalation)).toBe(true);
    });

    it('does not leave for a ticket solved or closed meanwhile', async () => {
      const opened = await openTicket();
      escalations.open(opened.ticketId, WINDOW);
      const ticket = (await tickets.findById(opened.ticketId)).unwrap();
      expectOk(ticket.transitionTo({ statusId: SOLVED_STATUS, statusCategory: 'SOLVED' }, system()));
      expectOk(await tickets.save(ticket));
      await run(opened.ticketId, ESCALATION_RULE);
      expect(reasons(opened.ticketId)).toEqual([['SKIPPED', 'TICKET_RESOLVED']]);
    });

    it('leaves at most one escalation notice per ticket every 24 hours, whether a rule or the old notice sent the earlier one', async () => {
      const old = await openTicket();
      escalations.open(old.ticketId, WINDOW);
      await sentEscalationNotice(old.ticketId, new Date(clock.now().getTime() - 3_600_000));
      await run(old.ticketId, ESCALATION_RULE);
      expect(reasons(old.ticketId)).toEqual([['SENT', null], ['SKIPPED', 'NOTIFIED_RECENTLY']]);

      const opened = await openTicket();
      escalations.open(opened.ticketId, WINDOW);
      await run(opened.ticketId, ESCALATION_RULE, KEY);
      await run(opened.ticketId, OTHER_ESCALATION_RULE, LATER_KEY);
      expect(reasons(opened.ticketId)).toEqual([['SENT', null], ['SKIPPED', 'NOTIFIED_RECENTLY']]);
      clock.advance({ minutes: 24 * 60 });
      await run(opened.ticketId, ESCALATION_RULE, '00000000-0000-7000-8000-0000000000f3');
      expect(reasons(opened.ticketId).at(-1)).toEqual(['SENT', null]);
    });

    it('makes the old escalation notice yield to a rule\'s escalation notice of the last 24 hours as well', async () => {
      const opened = await openTicket();
      escalations.open(opened.ticketId, WINDOW);
      await run(opened.ticketId, ESCALATION_RULE);
      await send.execute({ tenantId: TEST_TENANT_ID, ticketId: opened.ticketId, kind: 'ESCALATION_NOTICE', windowKey: WINDOW, attempt: 1 });
      expect(reasons(opened.ticketId)).toEqual([['SENT', null], ['SKIPPED', 'NOTIFIED_RECENTLY']]);
    });

    it('keeps every other rule\'s notice as it was: no open escalation needed, and not counted as an escalation notice', async () => {
      const opened = await openTicket();
      await run(opened.ticketId);
      escalations.open(opened.ticketId, WINDOW);
      await run(opened.ticketId, ESCALATION_RULE, LATER_KEY);
      expect(reasons(opened.ticketId)).toEqual([['SENT', null], ['SENT', null]]);
      expect(log.records().map((record) => record.onEscalation)).toEqual([false, true]);
    });
  });

  describe('the rule a notice names', () => {
    const sentRules = () => events.events.filter((event) => event.type === 'ticketing.automation-notice-sent').map((event) => (event.payload as { ruleId?: unknown }).ruleId);
    const stored = (ticketId: string, ruleId?: string) => log.open({ id: ids.next(), ticketId, kind: 'AUTOMATION_NOTICE', productId: PRODUCT, at: clock.now(), windowKey: KEY, ...(ruleId === undefined ? {} : { ruleId }) });
    const runWithout = (ticketId: string) => send.execute({ tenantId: TEST_TENANT_ID, ticketId, kind: 'AUTOMATION_NOTICE', noticeKey: KEY, attempt: 2 });

    it('keeps the rule on the notice\'s record', async () => {
      const opened = await openTicket();
      await run(opened.ticketId);
      expect(log.records()).toEqual([expect.objectContaining({ windowKey: KEY, ruleId: RULE, status: 'SENT' })]);
    });

    it('names the rule of the record in the sent event, whatever the run carries', async () => {
      const opened = await openTicket();
      await stored(opened.ticketId, RULE);
      expect(await runWithout(opened.ticketId)).toEqual({ kind: 'COMPLETED' });
      expect(channel.handed).toHaveLength(1);
      expect(sentRules()).toEqual([RULE]);
    });

    it('takes the run\'s rule for a record stored before records named their rule', async () => {
      const opened = await openTicket();
      await stored(opened.ticketId);
      await run(opened.ticketId);
      expect(sentRules()).toEqual([RULE]);
    });

    it('settles as FAILED, for good, a notice whose rule neither its record nor its run names: never sent, no event, no retry', async () => {
      const opened = await openTicket();
      await stored(opened.ticketId);
      expect(await runWithout(opened.ticketId)).toEqual({ kind: 'COMPLETED' });
      expect(log.records()).toEqual([expect.objectContaining({ ticketId: opened.ticketId, status: 'FAILED', reason: 'RULE_UNKNOWN' })]);
      expect(await runWithout(opened.ticketId)).toEqual({ kind: 'COMPLETED' }); // settled: a later run finds nothing to do
      expect(channel.handed).toEqual([]);
      expect(events.events).toEqual([]);
    });

    it("takes the record's rule over the run's: its template, its place in the per-address limit and its sent event", async () => {
      const opened = await openTicket();
      await stored(opened.ticketId, RULE);
      const reserve = vi.spyOn(quota, 'reserve');
      await run(opened.ticketId, OTHER_RULE);
      expect(channel.handed.map((notice) => notice.text)).toEqual([`Hola Jane: recibimos «My order» (${opened.number}) en Acme.`]);
      expect(reserve.mock.calls.map(([place]) => place.scope)).toEqual([RULE]);
      expect(sentRules()).toEqual([RULE]);
    });

    describe('a reused record of another rule: the record\'s rule and its ADR-0053 guards win, whatever the run names', () => {
      const storedFor = (ticketId: string, ruleId: string, onEscalation: boolean) =>
        log.open({ id: ids.next(), ticketId, kind: 'AUTOMATION_NOTICE', productId: PRODUCT, at: clock.now(), windowKey: KEY, ruleId, onEscalation });
      const outcome = (ticketId: string) => log.records().filter((record) => record.ticketId === ticketId).map((record) => [record.ruleId, record.onEscalation, record.status, record.reason]);

      it('guards a record of a rule on «escalation created» run under a plain rule: skipped once the escalation closed, sent with its template while open', async () => {
        const closed = await openTicket();
        await storedFor(closed.ticketId, ESCALATION_RULE, true);
        await run(closed.ticketId, RULE);
        expect(outcome(closed.ticketId)).toEqual([[ESCALATION_RULE, true, 'SKIPPED', 'WINDOW_CLOSED']]);

        const open = await openTicket();
        escalations.open(open.ticketId, WINDOW);
        await storedFor(open.ticketId, ESCALATION_RULE, true);
        await run(open.ticketId, RULE);
        expect(outcome(open.ticketId)).toEqual([[ESCALATION_RULE, true, 'SENT', null]]);
        expect(channel.handed.map((notice) => notice.text)).toEqual([`Hola Jane: otro equipo revisa ${open.number}.`]);
        expect(sentRules()).toEqual([ESCALATION_RULE]);
      });

      it('never guards a record of a plain rule run under a rule on «escalation created»: no open escalation needed, not held back by a recent escalation notice', async () => {
        const opened = await openTicket();
        const earlier = await log.open({ id: ids.next(), ticketId: opened.ticketId, kind: 'ESCALATION_NOTICE', productId: PRODUCT, at: clock.now(), windowKey: WINDOW });
        await log.settle(earlier.id, { status: 'SENT', at: clock.now() });
        await storedFor(opened.ticketId, RULE, false);
        await run(opened.ticketId, ESCALATION_RULE);
        expect(outcome(opened.ticketId).at(-1)).toEqual([RULE, false, 'SENT', null]);
        expect(channel.handed.map((notice) => notice.text)).toEqual([`Hola Jane: recibimos «My order» (${opened.number}) en Acme.`]);
        expect(sentRules()).toEqual([RULE]);
      });
    });
  });
});
