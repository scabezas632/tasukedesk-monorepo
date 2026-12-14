import { beforeEach, describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { FakeMetrics } from '../../../../test/fakes/fake-metrics.js';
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
import { EmailConversation } from '../../domain/email-conversation.js';
import { Message } from '../../domain/message.js';
import { Ticket } from '../../domain/ticket.js';
import { TicketNumber } from '../../domain/ticket-number.js';
import { CustomerChannelCheck } from '../customer-channel-check.js';
import { SendSystemNotice } from '../send-system-notice.js';
import { SYSTEM_NOTICES_SENT, SYSTEM_NOTICES_SKIPPED } from '../system-notice.metrics.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const TEAM = '00000000-0000-7000-8000-0000000000b1';
const STATUS = '00000000-0000-7000-8000-0000000000c1';
const SOLVED_STATUS = '00000000-0000-7000-8000-0000000000c2';
const JANE = '00000000-0000-7000-8000-0000000000c9';
const MAILBOX = '00000000-0000-7000-8000-0000000000e9';
const WINDOW = '00000000-0000-7000-8000-0000000000f1';
const LATER_WINDOW = '00000000-0000-7000-8000-0000000000f2';
const BODY = 'It never arrived, my card is 4111';
const TEMPLATE = 'Hola {{contact.firstName}}: tu consulta {{ticket.number}} sigue en {{product.name}}.';

/** The third automatic notice of golden rule 1 (ADR-0053): the customer of an escalated e-mail ticket is told once per escalation window. */
describe('SendSystemNotice: the escalation notice (ADR-0053 §4-5)', () => {
  let tickets: InMemoryTicketRepository;
  let messages: InMemoryMessageRepository;
  let conversations: InMemoryEmailConversationRepository;
  let settings: FakeReplySettingsDirectory;
  let escalations: FakeOpenEscalationsReader;
  let channel: FakeSystemNoticeChannel;
  let log: InMemorySystemNoticeLog;
  let events: InMemoryEventRecorder;
  let logger: FakeAppLogger;
  let metrics: FakeMetrics;
  let readOnly: boolean;
  let send: SendSystemNotice;
  let number = 2041;
  const clock = new FakeClock(new Date('2026-10-13T12:00:00.000Z'));
  const ids = new FakeIdGenerator();
  const contexts = new DefaultDomainContextFactory(clock, ids);
  const system = () => contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'email-intake' } });

  beforeEach(() => {
    tickets = new InMemoryTicketRepository();
    messages = new InMemoryMessageRepository();
    conversations = new InMemoryEmailConversationRepository();
    settings = new FakeReplySettingsDirectory();
    settings.set(PRODUCT, 'Acme', { escalationNotice: { enabled: true, template: TEMPLATE } });
    escalations = new FakeOpenEscalationsReader();
    const teams = new FakeTeamDirectory();
    teams.name(TEAM, 'Soporte Acme');
    channel = new FakeSystemNoticeChannel();
    log = new InMemorySystemNoticeLog();
    const addresses = new InMemorySupportAddressDirectory();
    addresses.add('soporte@acme.example.com');
    events = new InMemoryEventRecorder();
    logger = new FakeAppLogger();
    metrics = new FakeMetrics();
    readOnly = false;
    const gate = { anyReadOnly: () => Promise.resolve(readOnly) };
    send = new SendSystemNotice({
      fieldRequests: new InMemoryFieldRequestLog(),
      tickets, messages, conversations, settings, teams, channel, log, addresses, events, logger, contexts, metrics, escalations,
      quota: new InMemorySystemNoticeQuota({ limit: 3, windowMs: 24 * 3600 * 1000 }),
      channelCheck: new CustomerChannelCheck(gate, conversations),
      unitOfWork: new InMemoryUnitOfWork(),
    });
  });

  const openTicket = async (options: { from?: string; name?: string; authenticated?: boolean; source?: string } = {}): Promise<{ ticketId: string; number: string; ticket: Ticket }> => {
    number += 1;
    const firstMessageId = ids.next();
    const ticket = expectOk(Ticket.open({
      source: options.source ?? 'EMAIL', contactId: JANE, contact: { displayName: options.name ?? 'Jane Doe', email: options.from ?? 'jane@example.org', companyId: null }, firstMessageId, firstMessageBody: BODY, subject: 'My order',
      number: expectOk(TicketNumber.of('IBU', number)), productId: PRODUCT, ownerTeamId: TEAM, statusId: STATUS, workflowVersion: 1,
    }, system()));
    expectOk(await tickets.save(ticket));
    const email = { messageId: `first-${number}@example.org`, senderAuthenticated: options.authenticated ?? true, quoteStart: null, truncated: false, rejectedAttachments: [] };
    expectOk(await messages.saveReceived(expectOk(Message.openingMessage({ id: firstMessageId, ticketId: ticket.id, contactId: JANE, body: BODY, email }, system()))));
    expectOk(await conversations.save(EmailConversation.start({ ticketId: ticket.id, participants: [], senderAuthenticated: email.senderAuthenticated, thread: { mailboxId: MAILBOX, threadId: `thread-${number}` } })));
    return { ticketId: ticket.id, number: ticket.number, ticket };
  };
  /** The escalation window of the ticket opens (the escalations context's fact) and its notice runs once the grace wait passed. */
  const escalated = async (options: Parameters<typeof openTicket>[0] = {}, windowKey = WINDOW) => {
    const opened = await openTicket(options);
    escalations.open(opened.ticketId, windowKey);
    return opened;
  };
  const run = (ticketId: string, windowKey = WINDOW, attempt = 1) => send.execute({ tenantId: TEST_TENANT_ID, ticketId, windowKey, kind: 'ESCALATION_NOTICE', attempt });
  const recordsOf = (ticketId: string) => log.records().filter((record) => record.ticketId === ticketId);

  it('leaves once per window, in the thread of the ticket as a reply, with the allowed fields only and never a message nor anything of the escalation', async () => {
    const opened = await escalated();
    expect(await run(opened.ticketId)).toEqual({ kind: 'COMPLETED' });

    expect(channel.handed).toHaveLength(1);
    expect(channel.handed[0]).toMatchObject({
      kind: 'ESCALATION_NOTICE',
      ticketId: opened.ticketId,
      productId: PRODUCT,
      ticketNumber: opened.number,
      subject: { kind: 'REPLY_TO', customerSubject: 'My order' },
      text: `Hola Jane: tu consulta ${opened.number} sigue en Acme.`,
      senderName: 'Soporte Acme',
      to: { displayName: 'Jane Doe', email: 'jane@example.org' },
      thread: { threads: [{ mailboxId: MAILBOX, threadId: expect.any(String) as string }], inReplyTo: `first-${opened.number.slice(4)}@example.org`, references: [`first-${opened.number.slice(4)}@example.org`] },
    });
    expect(JSON.stringify(channel.handed)).not.toMatch(/4111|f1/);
    expect(recordsOf(opened.ticketId)).toEqual([expect.objectContaining({ kind: 'ESCALATION_NOTICE', windowKey: WINDOW, status: 'SENT' })]);
    expect(events.events.map((event) => [event.type, event.payload])).toEqual([['ticketing.escalation-notice-sent', { ticketId: opened.ticketId, productId: PRODUCT }]]);

    expect(await run(opened.ticketId)).toEqual({ kind: 'COMPLETED' }); // the task run again: the window has its notice
    expect(channel.handed).toHaveLength(1);
    expect(events.events).toHaveLength(1);
  });

  it('answers the latest e-mail of the thread the customer has seen, as a reply does, and checks the sender of the e-mail that opened the ticket', async () => {
    const opened = await escalated();
    const later = expectOk(Message.customerMessage({ ticketId: opened.ticketId, productId: PRODUCT, contactId: JANE, body: 'Any news?', email: { messageId: 'later@example.org', senderAuthenticated: false, quoteStart: null, truncated: false, rejectedAttachments: [] } }, system()));
    expectOk(await messages.saveReceived(later));
    await run(opened.ticketId);
    expect(channel.handed[0]?.thread).toMatchObject({ inReplyTo: 'later@example.org', references: [expect.stringMatching(/^first-/) as string, 'later@example.org'] });
  });

  /**
   * ADR-0095 sections 4 and 10: a ticket a move opened starts with copies, which keep no e-mail facts of their own; the conversation copied with them stands
   * for the sender check, so the escalation notice reaches the same customer on the ticket the case became, and still never an unauthenticated sender.
   */
  describe('on a ticket a move to another product opened', () => {
    const movedTicket = async (authenticated: boolean): Promise<{ ticketId: string; number: string }> => {
      const origin = await openTicket({ authenticated });
      const [opening] = await messages.findByTicket(origin.ticketId);
      number += 1;
      const firstMessageId = ids.next();
      const opened = expectOk(Ticket.open({
        source: 'EMAIL', contactId: JANE, contact: { displayName: 'Jane Doe', email: 'jane@example.org', companyId: null }, firstMessageId, firstMessageBody: BODY, subject: 'My order',
        number: expectOk(TicketNumber.of('ABC', number)), productId: PRODUCT, ownerTeamId: TEAM, statusId: STATUS, workflowVersion: 1,
      }, system()));
      const ticket = Ticket.fromSnapshot({ ...opened.toSnapshot(), origin: { kind: 'MOVE', ticketId: origin.ticketId } });
      expectOk(await tickets.save(ticket));
      expectOk(await messages.save(expectOk(Message.copyOf(opening as Message, { ticketId: ticket.id, id: firstMessageId }, system()))));
      const conversation = (await conversations.findByTicket(origin.ticketId)).unwrap();
      expectOk(await conversations.save(conversation.copyFor(ticket.id)));
      escalations.open(ticket.id, WINDOW);
      return { ticketId: ticket.id, number: ticket.number };
    };

    it('leaves on the ticket the case became, the copied conversation standing for the sender check', async () => {
      const moved = await movedTicket(true);
      expect(await run(moved.ticketId)).toEqual({ kind: 'COMPLETED' });
      expect(channel.handed).toEqual([expect.objectContaining({ kind: 'ESCALATION_NOTICE', ticketId: moved.ticketId, text: `Hola Jane: tu consulta ${moved.number} sigue en Acme.` })]);
      expect(recordsOf(moved.ticketId)).toEqual([expect.objectContaining({ status: 'SENT' })]);
    });

    it('still skips it when the copied conversation was never authenticated', async () => {
      const moved = await movedTicket(false);
      await run(moved.ticketId);
      expect(channel.handed).toEqual([]);
      expect(recordsOf(moved.ticketId)).toEqual([expect.objectContaining({ status: 'SKIPPED', reason: 'SENDER_NOT_AUTHENTICATED' })]);
    });
  });

  // ADR-0078 §6: an imported message stands for the notifications the customer got from the other help desk, as for a reply (DeliverReply); older than the
  // e-mail that reached Tasuke, so they come first.
  it('answers the imported notifications of a ticket brought from another help desk, never those of an internal comment', async () => {
    const opened = await escalated();
    const importCtx = () => contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'import' } });
    const imported = (visibility: 'PUBLIC' | 'INTERNAL', knownMessageIds: string[]) =>
      expectOk(Message.import({ ticketId: opened.ticketId, visibility, author: { type: 'IMPORTED', displayName: 'Zed Agent' }, body: 'Answered there', createdAt: new Date('2026-10-01T00:00:00.000Z'), knownMessageIds }, importCtx()));
    expectOk(await messages.save(imported('PUBLIC', ['zd-1@acme.zendesk.com', 'zd-2@acme.zendesk.com'])));
    expectOk(await messages.save(imported('INTERNAL', ['internal@acme.zendesk.com'])));
    await run(opened.ticketId);
    expect(channel.handed[0]?.thread).toMatchObject({ inReplyTo: expect.stringMatching(/^first-/) as string, references: ['zd-1@acme.zendesk.com', 'zd-2@acme.zendesk.com', expect.stringMatching(/^first-/) as string] });
  });

  it.each([
    ['the first word of the name', 'Ana María Pérez', 'Hola Ana: '],
    ['no first name when the contact is known by its address only', 'jane@example.org', 'Hola : '],
  ])('names the contact by %s', async (_, name, start) => {
    const opened = await escalated({ name });
    await run(opened.ticketId);
    expect(channel.handed[0]?.text.startsWith(start)).toBe(true);
  });

  it.each<[string, () => void, Parameters<typeof openTicket>[0], string]>([
    ['the product has it off, whatever its acknowledgement says', () => settings.set(PRODUCT, 'Acme', { acknowledgement: { enabled: true, template: '{{ticket.number}}' } }), {}, 'DISABLED'],
    ['the ticket came in through the widget', () => undefined, { source: 'WEB' }, 'NOT_EMAIL'],
    ['the sender of the opening e-mail passed neither SPF nor DKIM aligned', () => undefined, { authenticated: false }, 'SENDER_NOT_AUTHENTICATED'],
    ['the contact is a noreply address', () => undefined, { from: 'no-reply@shop.example.com' }, 'SYSTEM_ADDRESS'],
    ['the contact is a mailbox of the installation', () => undefined, { from: 'soporte@acme.example.com' }, 'OWN_MAILBOX'],
    ['the mailbox is READ_ONLY (never sent later)', () => { readOnly = true; }, {}, 'MAILBOX_READ_ONLY'],
  ])('does not leave when %s, and says why on its record', async (_, arrange, options, reason) => {
    arrange();
    const opened = await escalated(options);
    await run(opened.ticketId);
    expect(channel.handed).toEqual([]);
    expect(recordsOf(opened.ticketId)).toEqual([expect.objectContaining({ status: 'SKIPPED', reason })]);
    expect(events.events).toEqual([]);
  });

  it('does not leave when every escalation of the window was closed during the grace wait', async () => {
    const opened = await escalated();
    escalations.close(opened.ticketId);
    await run(opened.ticketId);
    expect(channel.handed).toEqual([]);
    expect(recordsOf(opened.ticketId)).toEqual([expect.objectContaining({ status: 'SKIPPED', reason: 'WINDOW_CLOSED' })]);
  });

  it('does not leave for a window another one replaced: only the window still open is told', async () => {
    const opened = await escalated();
    escalations.open(opened.ticketId, LATER_WINDOW);
    await run(opened.ticketId, WINDOW);
    await run(opened.ticketId, LATER_WINDOW);
    expect(channel.handed).toHaveLength(1);
    expect(recordsOf(opened.ticketId).map((record) => [record.windowKey, record.status, record.reason])).toEqual([[WINDOW, 'SKIPPED', 'WINDOW_CLOSED'], [LATER_WINDOW, 'SENT', null]]);
  });

  it('does not leave for a ticket solved or closed meanwhile', async () => {
    const opened = await escalated();
    const ticket = (await tickets.findById(opened.ticketId)).unwrap();
    expectOk(ticket.transitionTo({ statusId: SOLVED_STATUS, statusCategory: 'SOLVED' }, system()));
    expectOk(await tickets.save(ticket));
    await run(opened.ticketId);
    expect(recordsOf(opened.ticketId)).toEqual([expect.objectContaining({ status: 'SKIPPED', reason: 'TICKET_RESOLVED' })]);
  });

  it('does not leave for a ticket discarded meanwhile', async () => {
    const opened = await escalated();
    const ticket = (await tickets.findById(opened.ticketId)).unwrap();
    expectOk(ticket.discard('SPAM', system()));
    expectOk(await tickets.save(ticket));
    await run(opened.ticketId);
    expect(recordsOf(opened.ticketId)).toEqual([expect.objectContaining({ status: 'SKIPPED', reason: 'TICKET_DISCARDED' })]);
  });

  it('never tells the same ticket twice within 24 hours, even for a new window; after them, a new window is told again', async () => {
    const opened = await escalated();
    await run(opened.ticketId);
    clock.advance({ minutes: 23 * 60 });
    escalations.open(opened.ticketId, LATER_WINDOW);
    await run(opened.ticketId, LATER_WINDOW);
    expect(channel.handed).toHaveLength(1);
    expect(recordsOf(opened.ticketId).at(-1)).toMatchObject({ windowKey: LATER_WINDOW, status: 'SKIPPED', reason: 'NOTIFIED_RECENTLY' });

    clock.advance({ minutes: 2 * 60 });
    const third = '00000000-0000-7000-8000-0000000000f3';
    escalations.open(opened.ticketId, third);
    await run(opened.ticketId, third);
    expect(recordsOf(opened.ticketId).at(-1)).toMatchObject({ windowKey: third, reason: null, status: 'SENT' });
    expect(channel.handed).toHaveLength(2);
  });

  it('never tells a new window while the notice of an earlier one may have left unanswered (handed over, still pending)', async () => {
    const opened = await escalated();
    channel.answer({ kind: 'TRANSIENT_FAILURE' });
    expect(await run(opened.ticketId)).toMatchObject({ kind: 'RETRY' });
    expect(recordsOf(opened.ticketId)).toEqual([expect.objectContaining({ status: 'PENDING', handedOver: 1 })]);

    escalations.open(opened.ticketId, LATER_WINDOW);
    await run(opened.ticketId, LATER_WINDOW);

    expect(channel.handed).toHaveLength(1);
    expect(recordsOf(opened.ticketId).at(-1)).toMatchObject({ windowKey: LATER_WINDOW, status: 'SKIPPED', reason: 'NOTIFIED_RECENTLY' });
  });

  it('stops counting an uncertain notice of an earlier window once its attempts are long over: a dead one never silences the ticket for good', async () => {
    const opened = await escalated();
    channel.answer({ kind: 'TRANSIENT_FAILURE' });
    await run(opened.ticketId);

    clock.advance({ minutes: 27 * 60 });
    escalations.open(opened.ticketId, LATER_WINDOW);
    await run(opened.ticketId, LATER_WINDOW);

    expect(recordsOf(opened.ticketId).at(-1)).toMatchObject({ windowKey: LATER_WINDOW, status: 'SENT' });
  });

  it('retries its own uncertain notice: a pending one only blocks the other windows', async () => {
    const opened = await escalated();
    channel.answer({ kind: 'TRANSIENT_FAILURE' });
    await run(opened.ticketId);

    expect(await run(opened.ticketId, WINDOW, 2)).toEqual({ kind: 'COMPLETED' });
    expect(recordsOf(opened.ticketId)).toEqual([expect.objectContaining({ status: 'SENT' })]);
  });

  it('leaves at most three times per address and product in 24 hours, counted apart from the acknowledgement', async () => {
    for (let i = 0; i < 4; i += 1) {
      const opened = await escalated({}, `00000000-0000-7000-8000-0000000001${i.toString().padStart(2, '0')}`);
      await run(opened.ticketId, `00000000-0000-7000-8000-0000000001${i.toString().padStart(2, '0')}`);
      clock.advance({ minutes: 10 });
    }
    expect(channel.handed).toHaveLength(3);
    expect(metrics.count(SYSTEM_NOTICES_SENT, { kind: 'ESCALATION_NOTICE' })).toBe(3);
    expect(metrics.count(SYSTEM_NOTICES_SKIPPED, { kind: 'ESCALATION_NOTICE', reason: 'RATE_LIMITED' })).toBe(1);
    expect(logger.warnings.map((line) => line.event)).toContain('system_notice_rate_limited');
    expect(JSON.stringify([...logger.infos, ...logger.warnings])).not.toMatch(/jane|Jane|IBU-/);
  });
});
