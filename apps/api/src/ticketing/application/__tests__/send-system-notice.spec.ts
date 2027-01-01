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
import { freezeTicket } from '../../../../test/support/frozen-data.js';
import { expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { StatusCategory } from '../../../shared/kernel/status-category.js';
import { SatisfactionScale } from '../../../shared/kernel/satisfaction-scale.js';
import { EmailConversation } from '../../domain/email-conversation.js';
import { Message } from '../../domain/message.js';
import { Ticket } from '../../domain/ticket.js';
import { TicketNumber } from '../../domain/ticket-number.js';
import { CustomerChannelCheck } from '../customer-channel-check.js';
import { NOTICE_ATTEMPTS, NOTICE_UNAVAILABLE_LIMIT_MS, NOT_SUPPORT_NOTICE_TEXTS, SendSystemNotice } from '../send-system-notice.js';
import type { SystemNoticeKind } from '../system-notice.policy.js';
import { SYSTEM_NOTICES_FAILED, SYSTEM_NOTICES_SENT, SYSTEM_NOTICES_SKIPPED } from '../system-notice.metrics.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const TEAM = '00000000-0000-7000-8000-0000000000b1';
const STATUS = '00000000-0000-7000-8000-0000000000c1';
const JANE = '00000000-0000-7000-8000-0000000000c9';
const MAILBOX = '00000000-0000-7000-8000-0000000000e9';
const SOLVED_STATUS = '00000000-0000-7000-8000-0000000000c2';
const BODY = 'It never arrived, my card is 4111';

/** The two automatic notices of golden rule 1 (ADR-0050, ADR-0035 §3-4): when they leave, what they carry, and that they leave once. */
describe('SendSystemNotice', () => {
  let tickets: InMemoryTicketRepository;
  let messages: InMemoryMessageRepository;
  let conversations: InMemoryEmailConversationRepository;
  let settings: FakeReplySettingsDirectory;
  let channel: FakeSystemNoticeChannel;
  let log: InMemorySystemNoticeLog;
  let addresses: InMemorySupportAddressDirectory;
  let events: InMemoryEventRecorder;
  let logger: FakeAppLogger;
  let metrics: FakeMetrics;
  let readOnly: boolean;
  let quota: InMemorySystemNoticeQuota;
  let send: SendSystemNotice;
  let build: () => SendSystemNotice;
  let number = 1041;
  const clock = new FakeClock(new Date('2026-10-12T12:00:00.000Z'));
  const ids = new FakeIdGenerator();
  const contexts = new DefaultDomainContextFactory(clock, ids);
  const system = () => contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'email-intake' } });

  beforeEach(() => {
    tickets = new InMemoryTicketRepository();
    messages = new InMemoryMessageRepository();
    conversations = new InMemoryEmailConversationRepository();
    settings = new FakeReplySettingsDirectory();
    settings.set(PRODUCT, 'Acme', { acknowledgement: { enabled: true, template: 'Hola, tu ticket es {{ticket.number}} ({{ticket.subject}}) · {{product.name}}' } });
    const teams = new FakeTeamDirectory();
    teams.name(TEAM, 'Soporte Acme');
    channel = new FakeSystemNoticeChannel();
    log = new InMemorySystemNoticeLog();
    addresses = new InMemorySupportAddressDirectory();
    addresses.add('soporte@acme.example.com');
    events = new InMemoryEventRecorder();
    logger = new FakeAppLogger();
    metrics = new FakeMetrics();
    readOnly = false;
    const gate = { anyReadOnly: () => Promise.resolve(readOnly) };
    quota = new InMemorySystemNoticeQuota({ limit: 3, windowMs: 24 * 3600 * 1000 });
    build = () => new SendSystemNotice({
      fieldRequests: new InMemoryFieldRequestLog(),
      tickets, messages, conversations, settings, teams, channel, log, addresses, events, logger, contexts, quota, metrics, escalations: new FakeOpenEscalationsReader(),
      channelCheck: new CustomerChannelCheck(gate, conversations),
      unitOfWork: new InMemoryUnitOfWork(),
    });
    send = build();
  });

  const openTicket = async (options: { from?: string; authenticated?: boolean; subject?: string | null; triage?: boolean } = {}): Promise<{ ticketId: string; messageId: string; number: string }> => {
    number += 1;
    const firstMessageId = ids.next();
    const common = { source: 'EMAIL', contactId: JANE, contact: { displayName: 'Jane Doe', email: options.from ?? 'jane@example.org', companyId: null }, firstMessageId, firstMessageBody: BODY, subject: options.subject === undefined ? 'My order' : options.subject };
    const ticket = options.triage === true
      ? expectOk(Ticket.openInTriage({ ...common, number: expectOk(TicketNumber.of('TRI', number)) }, system()))
      : expectOk(Ticket.open({ ...common, number: expectOk(TicketNumber.of('IBU', number)), productId: PRODUCT, ownerTeamId: TEAM, statusId: STATUS, workflowVersion: 1 }, system()));
    expectOk(await tickets.save(ticket));
    const email = { messageId: `first-${number}@example.org`, senderAuthenticated: options.authenticated ?? true, quoteStart: null, truncated: false, rejectedAttachments: [] };
    expectOk(await messages.saveReceived(expectOk(Message.openingMessage({ id: firstMessageId, ticketId: ticket.id, contactId: JANE, body: BODY, email }, system()))));
    expectOk(await conversations.save(EmailConversation.start({ ticketId: ticket.id, participants: [], senderAuthenticated: email.senderAuthenticated, thread: { mailboxId: MAILBOX, threadId: `thread-${number}` } })));
    return { ticketId: ticket.id, messageId: firstMessageId, number: ticket.number };
  };
  const run = (opened: { ticketId: string; messageId: string }, kind: SystemNoticeKind = 'ACKNOWLEDGEMENT', attempt = 1) =>
    send.execute({ tenantId: TEST_TENANT_ID, ticketId: opened.ticketId, messageId: opened.messageId, kind, attempt });
  const lines = () => [...logger.infos, ...logger.warnings, ...logger.errors];
  const recordOf = (ticketId: string) => log.records().find((record) => record.ticketId === ticketId);

  describe('the acknowledgement of a new e-mail ticket (ADR-0050)', () => {
    it('leaves once, in the thread of the e-mail, from the product with the PRODUCT_ONLY sender, with the allowed fields only and never the message', async () => {
      const opened = await openTicket();
      expect(await run(opened)).toEqual({ kind: 'COMPLETED' });

      expect(channel.handed).toHaveLength(1);
      expect(channel.handed[0]).toMatchObject({
        kind: 'ACKNOWLEDGEMENT',
        ticketId: opened.ticketId,
        productId: PRODUCT,
        ticketNumber: opened.number,
        subject: { kind: 'REPLY_TO', customerSubject: 'My order' },
        text: `Hola, tu ticket es ${opened.number} (My order) · Acme`,
        senderName: 'Soporte Acme',
        to: { displayName: 'Jane Doe', email: 'jane@example.org' },
        previousAttemptUncertain: false,
        thread: { threads: [{ mailboxId: MAILBOX, threadId: expect.any(String) as string }], inReplyTo: expect.stringMatching(/^first-\d+@example\.org$/) as string, references: [expect.stringMatching(/^first-/) as string] },
      });
      expect(JSON.stringify(channel.handed)).not.toContain('4111');
      expect(recordOf(opened.ticketId)).toMatchObject({ status: 'SENT', reason: null });
      expect(events.events.map((event) => [event.type, event.payload])).toEqual([['ticketing.acknowledgement-sent', { ticketId: opened.ticketId, productId: PRODUCT }]]);

      expect(await run(opened)).toEqual({ kind: 'COMPLETED' }); // a redelivered event, a task run again
      expect(channel.handed).toHaveLength(1);
      expect(events.events).toHaveLength(1);
    });

    it('repeats the subject cut to 120 characters (the kernel keeps it on one line)', async () => {
      const opened = await openTicket({ subject: `${'a'.repeat(100)} ${'b'.repeat(50)}` });
      await run(opened);
      expect(channel.handed[0]?.text).toBe(`Hola, tu ticket es ${opened.number} (${'a'.repeat(100)} ${'b'.repeat(19)}) · Acme`);
    });

    it.each<[string, () => void, Parameters<typeof openTicket>[0], string]>([
      ['the product has it off', () => settings.set(PRODUCT, 'Acme'), {}, 'DISABLED'],
      ['the sender passed neither SPF nor DKIM aligned', () => undefined, { authenticated: false }, 'SENDER_NOT_AUTHENTICATED'],
      ['the sender is a noreply address', () => undefined, { from: 'no-reply@shop.example.com' }, 'SYSTEM_ADDRESS'],
      ['the sender is a mailbox of the installation', () => undefined, { from: 'soporte@acme.example.com' }, 'OWN_MAILBOX'],
      ['the mailbox is READ_ONLY', () => { readOnly = true; }, {}, 'MAILBOX_READ_ONLY'],
    ])('does not leave when %s, and says why on its record', async (_, arrange, options, reason) => {
      arrange();
      const opened = await openTicket(options);
      expect(await run(opened)).toEqual({ kind: 'COMPLETED' });
      expect(channel.handed).toEqual([]);
      expect(recordOf(opened.ticketId)).toMatchObject({ status: 'SKIPPED', reason });
      expect(events.events).toEqual([]);
      expect(JSON.stringify(lines())).not.toMatch(/@/);
    });

    it('does not leave for a ticket whose data were frozen before it did (ADR-0191 §5)', async () => {
      const opened = await openTicket();
      await freezeTicket(tickets, opened.ticketId);
      expect(await run(opened)).toEqual({ kind: 'COMPLETED' });
      expect(channel.handed).toEqual([]);
      expect(recordOf(opened.ticketId)).toMatchObject({ status: 'SKIPPED', reason: 'DATA_FROZEN' });
    });

    it('never leaves for a ticket in triage', async () => {
      const opened = await openTicket({ triage: true });
      expect(await run(opened)).toEqual({ kind: 'COMPLETED' });
      expect(channel.handed).toEqual([]);
    });

    it('does not leave for a ticket discarded before it did', async () => {
      const opened = await openTicket();
      const ticket = (await tickets.findById(opened.ticketId)).unwrap();
      expectOk(ticket.discard('SPAM', system()));
      expectOk(await tickets.save(ticket));
      await run(opened);
      expect(channel.handed).toEqual([]);
      expect(recordOf(opened.ticketId)).toMatchObject({ status: 'SKIPPED', reason: 'TICKET_DISCARDED' });
    });

    it('leaves at most three times per address and product in 24 hours, then again once the window moved', async () => {
      const sent: string[] = [];
      for (let i = 0; i < 4; i += 1) {
        const opened = await openTicket();
        await run(opened);
        sent.push(recordOf(opened.ticketId)?.reason ?? 'SENT');
        clock.advance({ minutes: 10 });
      }
      expect(sent).toEqual(['SENT', 'SENT', 'SENT', 'RATE_LIMITED']);
      expect(lines().some((line) => line.event === 'system_notice_rate_limited')).toBe(true);
      clock.advance({ minutes: 24 * 60 });
      const later = await openTicket();
      await run(later);
      expect(recordOf(later.ticketId)?.status).toBe('SENT');
    });

    it('retries a transient failure, telling the channel an attempt may have left, and gives up after the last attempt', async () => {
      const opened = await openTicket();
      channel.answer({ kind: 'TRANSIENT_FAILURE' }, { kind: 'TRANSIENT_FAILURE' }, new Error('socket hang up'), { kind: 'TRANSIENT_FAILURE' });
      expect((await run(opened, 'ACKNOWLEDGEMENT', 1)).kind).toBe('RETRY');
      expect((await run(opened, 'ACKNOWLEDGEMENT', 2)).kind).toBe('RETRY');
      expect((await run(opened, 'ACKNOWLEDGEMENT', 3)).kind).toBe('RETRY');
      expect(await run(opened, 'ACKNOWLEDGEMENT', NOTICE_ATTEMPTS)).toEqual({ kind: 'COMPLETED' });
      expect(channel.handed.map((notice) => notice.previousAttemptUncertain)).toEqual([false, true, true, true]);
      expect(recordOf(opened.ticketId)).toMatchObject({ status: 'FAILED', reason: 'RETRIES_EXHAUSTED' });
      expect(lines().some((line) => line.event === 'system_notice_failed')).toBe(true);
      expect(await run(opened, 'ACKNOWLEDGEMENT', NOTICE_ATTEMPTS + 1)).toEqual({ kind: 'COMPLETED' });
      expect(channel.handed).toHaveLength(4);
    });

    it('fails for good when the channel refuses it, and once its run after the last attempt finds it pending', async () => {
      const refused = await openTicket();
      channel.answer({ kind: 'PERMANENT_FAILURE', reason: 'RECIPIENT_REJECTED' });
      await run(refused);
      expect(recordOf(refused.ticketId)).toMatchObject({ status: 'FAILED', reason: 'RECIPIENT_REJECTED' });

      const stuck = await openTicket();
      expect(await run(stuck, 'ACKNOWLEDGEMENT', NOTICE_ATTEMPTS + 1)).toEqual({ kind: 'COMPLETED' });
      expect(recordOf(stuck.ticketId)).toMatchObject({ status: 'FAILED', reason: 'RETRIES_EXHAUSTED' });
      expect(channel.handed).toHaveLength(1);
    });

    it('waits for an unavailable channel without spending attempts, never past an hour from the first wait, and then gives up without calling it again', async () => {
      const opened = await openTicket();
      const firstWait = clock.now().getTime();
      channel.answer({ kind: 'UNAVAILABLE' }, { kind: 'UNAVAILABLE', until: new Date(firstWait + 2 * NOTICE_UNAVAILABLE_LIMIT_MS) });
      expect(await run(opened)).toEqual({ kind: 'DEFERRED', until: new Date(firstWait + 60_000) });
      clock.advance({ minutes: 1 });
      expect(await run(opened)).toEqual({ kind: 'DEFERRED', until: new Date(firstWait + NOTICE_UNAVAILABLE_LIMIT_MS) }); // a later «until» is cut to the cap
      clock.advance({ milliseconds: NOTICE_UNAVAILABLE_LIMIT_MS - 60_000 });
      expect(await run(opened)).toEqual({ kind: 'COMPLETED' });
      expect(channel.handed).toHaveLength(2);
      expect(recordOf(opened.ticketId)).toMatchObject({ status: 'FAILED', reason: 'CHANNEL_UNAVAILABLE' });
    });

    it('counts the hour from the first wait for the channel, not from the first attempt', async () => {
      const opened = await openTicket();
      channel.answer({ kind: 'TRANSIENT_FAILURE' }, { kind: 'UNAVAILABLE' }, { kind: 'SENT' });
      expect((await run(opened, 'ACKNOWLEDGEMENT', 1)).kind).toBe('RETRY');
      clock.advance({ minutes: 50 });
      expect((await run(opened, 'ACKNOWLEDGEMENT', 2)).kind).toBe('DEFERRED');
      clock.advance({ minutes: 15 }); // 65 minutes after the first attempt, 15 after the first wait
      expect(await run(opened, 'ACKNOWLEDGEMENT', 2)).toEqual({ kind: 'COMPLETED' });
      expect(recordOf(opened.ticketId)?.status).toBe('SENT');
    });

    it('waits, as for the channel, when the per-address limit cannot be counted (no sealing key)', async () => {
      quota = new InMemorySystemNoticeQuota({ limit: 3, windowMs: 24 * 3600 * 1000 }, false);
      send = build();
      const opened = await openTicket();
      expect((await run(opened)).kind).toBe('DEFERRED');
      clock.advance({ milliseconds: NOTICE_UNAVAILABLE_LIMIT_MS });
      expect(await run(opened)).toEqual({ kind: 'COMPLETED' });
      expect(channel.handed).toEqual([]);
      expect(recordOf(opened.ticketId)).toMatchObject({ status: 'FAILED', reason: 'CHANNEL_UNAVAILABLE' });
    });

    it('gives the place of a notice that never left back to its address: a failure consumes no acknowledgement', async () => {
      channel.answer({ kind: 'PERMANENT_FAILURE', reason: 'MESSAGE_REJECTED' });
      const outcomes: string[] = [];
      for (let i = 0; i < 4; i += 1) {
        const opened = await openTicket();
        await run(opened);
        outcomes.push(recordOf(opened.ticketId)?.reason ?? 'SENT');
      }
      expect(outcomes).toEqual(['MESSAGE_REJECTED', 'SENT', 'SENT', 'SENT']);
    });

    it('keeps the place of a notice another run sent: a late failure of a stale run gives nothing back', async () => {
      const first = await openTicket();
      const stale = log.settle.bind(log);
      log.settle = async (id, change) => (change.status === 'FAILED' ? (await stale(id, { status: 'SENT', at: clock.now() }), false) : stale(id, change)); // another run sent it first
      channel.answer({ kind: 'PERMANENT_FAILURE', reason: 'MESSAGE_REJECTED' });
      await run(first);
      log.settle = stale;
      const outcomes: string[] = [];
      for (let i = 0; i < 3; i += 1) {
        const opened = await openTicket();
        await run(opened);
        outcomes.push(recordOf(opened.ticketId)?.reason ?? 'SENT');
      }
      expect(outcomes).toEqual(['SENT', 'SENT', 'RATE_LIMITED']);
    });

    it('takes one place per notice when a run dies after reserving it and the next run reserves again', async () => {
      const original = log.admit.bind(log);
      let failures = 1;
      log.admit = (id: string) => (failures-- > 0 ? Promise.reject(new Error('store down')) : original(id));
      const first = await openTicket();
      await expect(run(first)).rejects.toThrow('store down');
      expect(await run(first, 'ACKNOWLEDGEMENT', 2)).toEqual({ kind: 'COMPLETED' });
      const outcomes: string[] = [];
      for (let i = 0; i < 3; i += 1) {
        const opened = await openTicket();
        await run(opened);
        outcomes.push(recordOf(opened.ticketId)?.reason ?? 'SENT');
      }
      expect(outcomes).toEqual(['SENT', 'SENT', 'RATE_LIMITED']);
    });
  });

  describe('the notice to an e-mail on a ticket discarded as NOT_SUPPORT (ADR-0035 §3-4)', () => {
    const onDiscarded = async (reason: string, options: { authenticated?: boolean } = {}) => {
      const opened = await openTicket();
      const ticket = (await tickets.findById(opened.ticketId)).unwrap();
      expectOk(ticket.discard(reason, system()));
      expectOk(await tickets.save(ticket));
      const email = { messageId: `late-${number}@example.org`, senderAuthenticated: options.authenticated ?? true, quoteStart: null, truncated: false, rejectedAttachments: [] };
      const late = expectOk(Message.receivedOnDiscarded({ ticketId: opened.ticketId, contactId: JANE, body: 'Any news? card 4111', email }, system()));
      expectOk(await messages.saveReceived(late));
      return { ticketId: opened.ticketId, messageId: late.id };
    };

    it('leaves once with the fixed text in the customer language and a fixed subject: nothing of the ticket, not even its number', async () => {
      settings.set(PRODUCT, 'Acme', { customerLanguage: 'en' });
      const discarded = await onDiscarded('NOT_SUPPORT');
      expect(await run(discarded, 'NOT_SUPPORT')).toEqual({ kind: 'COMPLETED' });
      expect(channel.handed[0]).toMatchObject({
        kind: 'NOT_SUPPORT',
        ticketNumber: null,
        subject: { kind: 'FIXED', text: NOT_SUPPORT_NOTICE_TEXTS.en.subject },
        text: NOT_SUPPORT_NOTICE_TEXTS.en.text,
        senderName: 'Soporte Acme',
        thread: { inReplyTo: expect.stringMatching(/^late-/) as string },
      });
      expect(JSON.stringify(channel.handed)).not.toMatch(/4111|My order|IBU-/);
      expect(events.events.map((event) => event.type)).toEqual(['ticketing.not-support-notice-sent']);

      const again = expectOk(Message.receivedOnDiscarded({ ticketId: discarded.ticketId, contactId: JANE, body: 'Hello?', email: { messageId: 'later@example.org', senderAuthenticated: true, quoteStart: null, truncated: false, rejectedAttachments: [] } }, system()));
      expectOk(await messages.saveReceived(again));
      await run({ ticketId: discarded.ticketId, messageId: again.id }, 'NOT_SUPPORT');
      expect(channel.handed).toHaveLength(1); // at most one per discarded ticket
    });

    it.each(['SPAM', 'AUTOMATED'])('never leaves for a ticket discarded as %s', async (reason) => {
      const discarded = await onDiscarded(reason);
      await run(discarded, 'NOT_SUPPORT');
      expect(channel.handed).toEqual([]);
      expect(recordOf(discarded.ticketId)).toMatchObject({ status: 'SKIPPED', reason: 'NOT_APPLICABLE' });
    });

    it('follows the same safety rules: never to an unauthenticated sender, nor through a READ_ONLY mailbox', async () => {
      const unauthenticated = await onDiscarded('NOT_SUPPORT', { authenticated: false });
      await run(unauthenticated, 'NOT_SUPPORT');
      readOnly = true;
      const shadow = await onDiscarded('NOT_SUPPORT');
      await run(shadow, 'NOT_SUPPORT');
      expect(channel.handed).toEqual([]);
      expect([recordOf(unauthenticated.ticketId)?.reason, recordOf(shadow.ticketId)?.reason]).toEqual(['SENDER_NOT_AUTHENTICATED', 'MAILBOX_READ_ONLY']);
    });
  });

  describe('the satisfaction survey notice (ADR-0086)', () => {
    it('renders the template and keys the notice log by survey id', async () => {
      settings.set(PRODUCT, 'Acme', {
        satisfactionSurvey: { enabled: true, delayHours: 24, frequencyCapDays: 7, scale: SatisfactionScale.THUMBS, lowRatingReasons: [], lowRatingBellEnabled: true, reportMinimumRole: 'PRODUCT_ADMIN', excludedCompanyIds: [], excludedTopicIds: [], template: 'Hi {{contact.firstName}}, rate us: {{survey.link}}' },
      });
      const opened = await openTicket();
      const found = await tickets.findById(opened.ticketId);
      const ticket = found.unwrap();
      expectOk(ticket.transitionTo({ statusId: SOLVED_STATUS, statusCategory: StatusCategory.SOLVED }, system()));
      expectOk(await tickets.save(ticket));
      const surveyA = ids.next();
      const surveyB = ids.next();
      channel.answer({ kind: 'SENT' }, { kind: 'SENT' });
      await send.execute({ tenantId: TEST_TENANT_ID, ticketId: opened.ticketId, kind: 'SATISFACTION_SURVEY', surveyId: surveyA, surveyLink: 'https://desk.example/s/a', attempt: 1 });
      await send.execute({ tenantId: TEST_TENANT_ID, ticketId: opened.ticketId, kind: 'SATISFACTION_SURVEY', surveyId: surveyB, surveyLink: 'https://desk.example/s/b', attempt: 1 });
      expect(channel.handed).toHaveLength(2);
      expect(channel.handed[0]?.text).toContain('https://desk.example/s/a');
      const records = log.records().filter((row) => row.kind === 'SATISFACTION_SURVEY');
      expect(records).toHaveLength(2);
      expect(records.map((r) => r.windowKey).sort()).toEqual([surveyA, surveyB].sort());
      expect(records.every((r) => r.status === 'SENT')).toBe(true);
    });

    // ADR-0095 sections 4 and 10: a ticket a move opened starts with copies, which keep no e-mail facts; the copied conversation stands for the sender check.
    describe('on a ticket a move to another product opened', () => {
      const solvedMovedTicket = async (authenticated: boolean): Promise<string> => {
        settings.set(PRODUCT, 'Acme', {
          satisfactionSurvey: { enabled: true, delayHours: 24, frequencyCapDays: 7, scale: SatisfactionScale.THUMBS, lowRatingReasons: [], lowRatingBellEnabled: true, reportMinimumRole: 'PRODUCT_ADMIN', excludedCompanyIds: [], excludedTopicIds: [], template: 'Hi {{contact.firstName}}, rate us: {{survey.link}}' },
        });
        const origin = await openTicket({ authenticated });
        const [opening] = await messages.findByTicket(origin.ticketId);
        number += 1;
        const firstMessageId = ids.next();
        const opened = expectOk(Ticket.open({
          source: 'EMAIL', contactId: JANE, contact: { displayName: 'Jane Doe', email: 'jane@example.org', companyId: null }, firstMessageId, firstMessageBody: BODY, subject: 'My order',
          number: expectOk(TicketNumber.of('ABC', number)), productId: PRODUCT, ownerTeamId: TEAM, statusId: STATUS, workflowVersion: 1,
        }, system()));
        const ticket = Ticket.fromSnapshot({ ...opened.toSnapshot(), origin: { kind: 'MOVE', ticketId: origin.ticketId } });
        expectOk(ticket.transitionTo({ statusId: SOLVED_STATUS, statusCategory: StatusCategory.SOLVED }, system()));
        expectOk(await tickets.save(ticket));
        expectOk(await messages.save(expectOk(Message.copyOf(opening as Message, { ticketId: ticket.id, id: firstMessageId }, system()))));
        expectOk(await conversations.save((await conversations.findByTicket(origin.ticketId)).unwrap().copyFor(ticket.id)));
        return ticket.id;
      };
      const survey = (ticketId: string) => send.execute({ tenantId: TEST_TENANT_ID, ticketId, kind: 'SATISFACTION_SURVEY', surveyId: ids.next(), surveyLink: 'https://desk.example/s/m', attempt: 1 });

      it('leaves on the ticket the case became, the copied conversation standing for the sender check', async () => {
        const ticketId = await solvedMovedTicket(true);
        channel.answer({ kind: 'SENT' });
        await survey(ticketId);
        expect(channel.handed).toEqual([expect.objectContaining({ kind: 'SATISFACTION_SURVEY', ticketId, text: 'Hi Jane, rate us: https://desk.example/s/m' })]);
        expect(recordOf(ticketId)).toMatchObject({ kind: 'SATISFACTION_SURVEY', status: 'SENT' });
      });

      it('still skips it when the copied conversation was never authenticated', async () => {
        const ticketId = await solvedMovedTicket(false);
        await survey(ticketId);
        expect(channel.handed).toEqual([]);
        expect(recordOf(ticketId)).toMatchObject({ kind: 'SATISFACTION_SURVEY', status: 'SKIPPED', reason: 'SENDER_NOT_AUTHENTICATED' });
      });
    });
  });

  describe('metrics (SP-14): by kind and reason, never an address or an id', () => {
    it('counts the notices sent, skipped (the per-address limit included) and failed', async () => {
      for (let i = 0; i < 4; i += 1) {
        await run(await openTicket());
        clock.advance({ minutes: 10 });
      }
      await run(await openTicket({ triage: true }));
      await run(await openTicket({ authenticated: false }));
      const refused = await openTicket({ from: 'mary@example.net' });
      channel.answer({ kind: 'PERMANENT_FAILURE', reason: 'RECIPIENT_REJECTED' });
      await run(refused);

      expect(metrics.count(SYSTEM_NOTICES_SENT, { kind: 'ACKNOWLEDGEMENT' })).toBe(3);
      expect(metrics.count(SYSTEM_NOTICES_SKIPPED, { kind: 'ACKNOWLEDGEMENT', reason: 'RATE_LIMITED' })).toBe(1);
      expect(metrics.count(SYSTEM_NOTICES_SKIPPED, { kind: 'ACKNOWLEDGEMENT', reason: 'IN_TRIAGE' })).toBe(1);
      expect(metrics.count(SYSTEM_NOTICES_SKIPPED, { kind: 'ACKNOWLEDGEMENT', reason: 'SENDER_NOT_AUTHENTICATED' })).toBe(1);
      expect(metrics.count(SYSTEM_NOTICES_FAILED, { kind: 'ACKNOWLEDGEMENT', reason: 'RECIPIENT_REJECTED' })).toBe(1);
      expect(metrics.seriesKeys().join()).not.toMatch(/@|IBU-/);
    });
  });
});
