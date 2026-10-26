import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { FakeSystemNoticeChannel } from '../../../../test/fakes/fake-system-notice-channel.js';
import { FakeOpenEscalationsReader, FakeReplySettingsDirectory, FakeTeamDirectory } from '../../../../test/fakes/fake-ticketing-ports.js';
import { InMemoryEmailConversationRepository } from '../../../../test/in-memory/in-memory-email-conversation.repository.js';
import { InMemoryEventRecorder } from '../../../../test/in-memory/in-memory-event-recorder.js';
import { InMemoryMessageRepository } from '../../../../test/in-memory/in-memory-message.repository.js';
import { InMemorySupportAddressDirectory, InMemorySystemNoticeLog, InMemorySystemNoticeQuota } from '../../../../test/in-memory/in-memory-system-notice.log.js';
import { InMemoryTicketRepository } from '../../../../test/in-memory/in-memory-ticket.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { None, Some } from '../../../shared/kernel/result.js';
import type { Option } from '../../../shared/kernel/result.js';
import { Message } from '../../domain/message.js';
import { Ticket } from '../../domain/ticket.js';
import { TicketNumber } from '../../domain/ticket-number.js';
import { CustomerChannelCheck } from '../customer-channel-check.js';
import type { AutomationNoticeTemplateDirectory } from '../ports/automation-notice-template.directory.js';
import { SendSystemNotice } from '../send-system-notice.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const TEAM = '00000000-0000-7000-8000-0000000000b1';
const STATUS = '00000000-0000-7000-8000-0000000000c1';
const JANE = '00000000-0000-7000-8000-0000000000c9';
const RULE = '00000000-0000-7000-8000-0000000000d1';
const OTHER_RULE = '00000000-0000-7000-8000-0000000000d2';
const KEY = '00000000-0000-7000-8000-0000000000f1';
const LATER_KEY = '00000000-0000-7000-8000-0000000000f2';
const BODY = 'It never arrived, my card is 4111';

/** The templates of the rules that still send a notice, as the automations context answers them. */
class FakeTemplates implements AutomationNoticeTemplateDirectory {
  readonly templates = new Map<string, string>([
    [RULE, 'Hola {{contact.firstName}}: recibimos «{{ticket.subject}}» ({{ticket.number}}) en {{product.name}}.'],
    [OTHER_RULE, 'Tu consulta {{ticket.number}} sigue abierta.'],
  ]);
  templateOf(productId: string, ruleId: string): Promise<Option<string>> {
    const template = this.templates.get(ruleId);
    return Promise.resolve(productId === PRODUCT && template !== undefined ? Some(template) : None);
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
  let send: SendSystemNotice;
  let number = 3000;
  const clock = new FakeClock(new Date('2026-10-24T12:00:00.000Z'));
  const ids = new FakeIdGenerator();
  const contexts = new DefaultDomainContextFactory(clock, ids);
  const system = () => contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'email-intake' } });

  beforeEach(() => {
    tickets = new InMemoryTicketRepository();
    messages = new InMemoryMessageRepository();
    const conversations = new InMemoryEmailConversationRepository();
    const settings = new FakeReplySettingsDirectory();
    settings.set(PRODUCT, 'Acme');
    const teams = new FakeTeamDirectory();
    teams.name(TEAM, 'Soporte Acme');
    channel = new FakeSystemNoticeChannel();
    log = new InMemorySystemNoticeLog();
    events = new InMemoryEventRecorder();
    templates = new FakeTemplates();
    quota = new InMemorySystemNoticeQuota({ limit: 3, windowMs: 24 * 3600 * 1000 });
    send = new SendSystemNotice({
      tickets, messages, conversations, settings, teams, channel, log, events, contexts,
      addresses: new InMemorySupportAddressDirectory(),
      logger: new FakeAppLogger(),
      escalations: new FakeOpenEscalationsReader(),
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
  });
});
