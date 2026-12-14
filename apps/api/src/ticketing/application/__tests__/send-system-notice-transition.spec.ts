import { beforeEach, describe, expect, it } from 'vitest';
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
import { Message } from '../../domain/message.js';
import { Ticket } from '../../domain/ticket.js';
import { TicketNumber } from '../../domain/ticket-number.js';
import { CustomerChannelCheck } from '../customer-channel-check.js';
import type { AutomationNoticeTemplateDirectory, AutomationRuleNotice } from '../ports/automation-notice-template.directory.js';
import type { PrecreatedNoticeRuleDirectory, PrecreatedNoticeRules } from '../ports/precreated-notice-rule.directory.js';
import type { SystemNoticeKind } from '../system-notice.policy.js';
import { SendSystemNotice } from '../send-system-notice.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const TEAM = '00000000-0000-7000-8000-0000000000b1';
const STATUS = '00000000-0000-7000-8000-0000000000c1';
const JANE = '00000000-0000-7000-8000-0000000000c9';
const ACKNOWLEDGEMENT_RULE = '00000000-0000-7000-8000-0000000000d1';
const ESCALATION_RULE = '00000000-0000-7000-8000-0000000000d2';
const ADMIN_RULE = '00000000-0000-7000-8000-0000000000d3';
const WINDOW = '00000000-0000-7000-8000-0000000000e1';
const KEY = '00000000-0000-7000-8000-0000000000f1';
const DAY_MS = 24 * 3_600_000;

class FakeTemplates implements AutomationNoticeTemplateDirectory {
  /** None of them runs on «escalation created» here: what is pinned is the transition between an old notice and its rule (`counterpartState`). */
  noticeOf(productId: string, ruleId: string): Promise<Option<AutomationRuleNotice>> {
    return Promise.resolve(productId === PRODUCT && [ACKNOWLEDGEMENT_RULE, ESCALATION_RULE, ADMIN_RULE].includes(ruleId) ? Some({ template: `Rule {{ticket.number}}`, onEscalation: false, byTime: false }) : None);
  }
}

class FakePrecreatedRules implements PrecreatedNoticeRuleDirectory {
  readonly rules = new Map<string, PrecreatedNoticeRules>([[PRODUCT, { acknowledgementRuleId: ACKNOWLEDGEMENT_RULE.toUpperCase(), escalationNoticeRuleId: ESCALATION_RULE }]]);
  noticeRulesOf(productId: string): Promise<PrecreatedNoticeRules | undefined> {
    return Promise.resolve(this.rules.get(productId));
  }
}

/**
 * ADR-0085 §9, the deploy that moves the ADR-0050 acknowledgement and the ADR-0053 escalation notice to pre-created rules. The old notices are no longer
 * scheduled, but one already scheduled still runs, and an old process may still schedule both an old notice and the notice of its rule for one occasion
 * until it is replaced: whichever of the two was opened first leaves, never both.
 */
describe('SendSystemNotice: an old notice and the pre-created rule that replaced it (ADR-0085 §9)', () => {
  let tickets: InMemoryTicketRepository;
  let messages: InMemoryMessageRepository;
  let channel: FakeSystemNoticeChannel;
  let log: InMemorySystemNoticeLog;
  let escalations: FakeOpenEscalationsReader;
  let precreated: FakePrecreatedRules;
  let send: SendSystemNotice;
  let number = 5000;
  const clock = new FakeClock(new Date('2026-10-25T12:00:00.000Z'));
  const ids = new FakeIdGenerator();
  const contexts = new DefaultDomainContextFactory(clock, ids);
  const system = () => contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'email-intake' } });

  beforeEach(() => {
    tickets = new InMemoryTicketRepository();
    messages = new InMemoryMessageRepository();
    const conversations = new InMemoryEmailConversationRepository();
    const settings = new FakeReplySettingsDirectory();
    settings.set(PRODUCT, 'Acme', { acknowledgement: { enabled: true, template: 'Old {{ticket.number}}' }, escalationNotice: { enabled: true, template: 'Old {{ticket.number}}' } });
    const teams = new FakeTeamDirectory();
    teams.name(TEAM, 'Soporte Acme');
    channel = new FakeSystemNoticeChannel();
    log = new InMemorySystemNoticeLog();
    escalations = new FakeOpenEscalationsReader();
    precreated = new FakePrecreatedRules();
    send = new SendSystemNotice({
      fieldRequests: new InMemoryFieldRequestLog(),
      tickets, messages, conversations, settings, teams, channel, log, contexts, escalations,
      events: new InMemoryEventRecorder(),
      addresses: new InMemorySupportAddressDirectory(),
      logger: new FakeAppLogger(),
      automationNotices: new FakeTemplates(),
      precreatedRules: precreated,
      quota: new InMemorySystemNoticeQuota({ limit: 3, windowMs: DAY_MS }),
      channelCheck: new CustomerChannelCheck({ anyReadOnly: () => Promise.resolve(false) }, conversations),
      unitOfWork: new InMemoryUnitOfWork(),
    });
  });

  const openTicket = async (): Promise<{ ticketId: string; messageId: string }> => {
    number += 1;
    const firstMessageId = ids.next();
    const ticket = expectOk(Ticket.open({
      source: 'EMAIL', contactId: JANE, contact: { displayName: 'Jane Doe', email: 'jane@example.org', companyId: null }, firstMessageId, firstMessageBody: 'Hi', subject: 'My order',
      number: expectOk(TicketNumber.of('IBU', number)), productId: PRODUCT, ownerTeamId: TEAM, statusId: STATUS, workflowVersion: 1,
    }, system()));
    expectOk(await tickets.save(ticket));
    const email = { messageId: `first-${number}@example.org`, senderAuthenticated: true, quoteStart: null, truncated: false, rejectedAttachments: [] };
    expectOk(await messages.saveReceived(expectOk(Message.openingMessage({ id: firstMessageId, ticketId: ticket.id, contactId: JANE, body: 'Hi', email }, system()))));
    escalations.open(ticket.id, WINDOW);
    return { ticketId: ticket.id, messageId: firstMessageId };
  };
  const oldAcknowledgement = (opened: { ticketId: string; messageId: string }) => send.execute({ tenantId: TEST_TENANT_ID, ticketId: opened.ticketId, messageId: opened.messageId, kind: 'ACKNOWLEDGEMENT', attempt: 1 });
  const oldEscalationNotice = (opened: { ticketId: string }) => send.execute({ tenantId: TEST_TENANT_ID, ticketId: opened.ticketId, windowKey: WINDOW, kind: 'ESCALATION_NOTICE', attempt: 1 });
  const ruleNotice = (opened: { ticketId: string }, ruleId: string, noticeKey = KEY) => send.execute({ tenantId: TEST_TENANT_ID, ticketId: opened.ticketId, kind: 'AUTOMATION_NOTICE', ruleId, noticeKey, attempt: 1 });
  const outcomes = (ticketId: string) => log.records().filter((record) => record.ticketId === ticketId).map((record) => [record.kind, record.status, record.reason]);
  /** A notice another process opened and has not settled yet, `offsetMs` from now. */
  const pending = (ticketId: string, kind: SystemNoticeKind, offsetMs: number, ruleId?: string) =>
    log.open({ id: ids.next(), ticketId, kind, productId: PRODUCT, at: new Date(clock.now().getTime() + offsetMs), windowKey: kind === 'AUTOMATION_NOTICE' ? KEY : kind === 'ESCALATION_NOTICE' ? WINDOW : null, ruleId: ruleId ?? null });

  describe('the acknowledgement', () => {
    it('still sends one scheduled before the deploy when its rule sent nothing for the ticket', async () => {
      const opened = await openTicket();
      await oldAcknowledgement(opened);
      expect(channel.handed.map((notice) => notice.kind)).toEqual(['ACKNOWLEDGEMENT']);
    });

    it('skips the rule\'s notice when the old acknowledgement of the ticket already left, and the old one when the rule\'s already left', async () => {
      const first = await openTicket();
      await oldAcknowledgement(first);
      await ruleNotice(first, ACKNOWLEDGEMENT_RULE);
      expect(outcomes(first.ticketId)).toEqual([['ACKNOWLEDGEMENT', 'SENT', null], ['AUTOMATION_NOTICE', 'SKIPPED', 'SUPERSEDED']]);

      const second = await openTicket();
      await ruleNotice(second, ACKNOWLEDGEMENT_RULE);
      await oldAcknowledgement(second);
      expect(outcomes(second.ticketId)).toEqual([['AUTOMATION_NOTICE', 'SENT', null], ['ACKNOWLEDGEMENT', 'SKIPPED', 'SUPERSEDED']]);
      expect(channel.handed.map((notice) => notice.kind)).toEqual(['ACKNOWLEDGEMENT', 'AUTOMATION_NOTICE']);
    });

    it('of two that run at once, sends only the one opened first', async () => {
      const opened = await openTicket();
      await pending(opened.ticketId, 'ACKNOWLEDGEMENT', -1);
      await ruleNotice(opened, ACKNOWLEDGEMENT_RULE);
      expect(channel.handed).toEqual([]);

      const later = await openTicket();
      await pending(later.ticketId, 'AUTOMATION_NOTICE', 1000, ACKNOWLEDGEMENT_RULE);
      await oldAcknowledgement(later);
      expect(channel.handed.map((notice) => notice.kind)).toEqual(['ACKNOWLEDGEMENT']);
    });

    it('never holds back the notice of another rule, nor one whose counterpart did not leave', async () => {
      const opened = await openTicket();
      await oldAcknowledgement(opened);
      await ruleNotice(opened, ADMIN_RULE);
      expect(channel.handed.map((notice) => notice.kind)).toEqual(['ACKNOWLEDGEMENT', 'AUTOMATION_NOTICE']);

      const skipped = await openTicket();
      const old = await pending(skipped.ticketId, 'ACKNOWLEDGEMENT', -1);
      await log.settle(old.id, { status: 'SKIPPED', reason: 'SENDER_NOT_AUTHENTICATED', at: clock.now() });
      await ruleNotice(skipped, ACKNOWLEDGEMENT_RULE);
      expect(outcomes(skipped.ticketId)).toEqual([['ACKNOWLEDGEMENT', 'SKIPPED', 'SENDER_NOT_AUTHENTICATED'], ['AUTOMATION_NOTICE', 'SENT', null]]);
    });

    it('lets the rule\'s notice leave next to an old one a dead run left pending past the uncertainty horizon: it never silences the ticket for good', async () => {
      const opened = await openTicket();
      await pending(opened.ticketId, 'ACKNOWLEDGEMENT', -(26 * 3_600_000 + 60_000));
      await ruleNotice(opened, ACKNOWLEDGEMENT_RULE);
      expect(channel.handed.map((notice) => notice.kind)).toEqual(['AUTOMATION_NOTICE']);
    });

    it.each([
      ['FAILED', { status: 'FAILED', reason: 'RETRIES_EXHAUSTED' }],
      ['SKIPPED', { status: 'SKIPPED', reason: 'SENDER_NOT_AUTHENTICATED' }],
    ] as const)('waits, without settling, while the counterpart opened first is pending, and leaves once it ends %s', async (_, change) => {
      const opened = await openTicket();
      const old = await pending(opened.ticketId, 'ACKNOWLEDGEMENT', -1);

      const waiting = await ruleNotice(opened, ACKNOWLEDGEMENT_RULE);
      expect(waiting.kind).toBe('DEFERRED');
      expect(outcomes(opened.ticketId)).toEqual([['ACKNOWLEDGEMENT', 'PENDING', null], ['AUTOMATION_NOTICE', 'PENDING', null]]);

      await log.settle(old.id, { ...change, at: clock.now() });
      clock.advance({ minutes: 1 });
      await ruleNotice(opened, ACKNOWLEDGEMENT_RULE);
      expect(outcomes(opened.ticketId)).toEqual([['ACKNOWLEDGEMENT', change.status, change.reason], ['AUTOMATION_NOTICE', 'SENT', null]]);
    });

    it('skips the waiting notice once the pending counterpart opened first left', async () => {
      const opened = await openTicket();
      const old = await pending(opened.ticketId, 'ACKNOWLEDGEMENT', -1);
      await ruleNotice(opened, ACKNOWLEDGEMENT_RULE);
      await log.settle(old.id, { status: 'SENT', at: clock.now() });
      clock.advance({ minutes: 1 });
      await ruleNotice(opened, ACKNOWLEDGEMENT_RULE);
      expect(outcomes(opened.ticketId)).toEqual([['ACKNOWLEDGEMENT', 'SENT', null], ['AUTOMATION_NOTICE', 'SKIPPED', 'SUPERSEDED']]);
      expect(channel.handed).toEqual([]);
    });

    it('changes nothing for a product without pre-created rules', async () => {
      precreated.rules.clear();
      const opened = await openTicket();
      await oldAcknowledgement(opened);
      await ruleNotice(opened, ACKNOWLEDGEMENT_RULE);
      expect(channel.handed.map((notice) => notice.kind)).toEqual(['ACKNOWLEDGEMENT', 'AUTOMATION_NOTICE']);
    });
  });

  describe('the escalation notice', () => {
    it('still sends one scheduled before the deploy when its rule sent nothing for the ticket', async () => {
      const opened = await openTicket();
      await oldEscalationNotice(opened);
      expect(channel.handed.map((notice) => notice.kind)).toEqual(['ESCALATION_NOTICE']);
    });

    it('skips the old notice when the rule\'s left first (the rule runs at once, the old one after its grace wait), and the rule\'s when the old one left', async () => {
      const first = await openTicket();
      await ruleNotice(first, ESCALATION_RULE);
      clock.advance({ minutes: 5 });
      await oldEscalationNotice(first);
      expect(outcomes(first.ticketId)).toEqual([['AUTOMATION_NOTICE', 'SENT', null], ['ESCALATION_NOTICE', 'SKIPPED', 'SUPERSEDED']]);

      const second = await openTicket();
      await oldEscalationNotice(second);
      await ruleNotice(second, ESCALATION_RULE);
      expect(outcomes(second.ticketId)).toEqual([['ESCALATION_NOTICE', 'SENT', null], ['AUTOMATION_NOTICE', 'SKIPPED', 'SUPERSEDED']]);
    });

    it('lets the rule\'s notice leave once the old one is more than 24 hours old (ADR-0053 §4.4)', async () => {
      const opened = await openTicket();
      await oldEscalationNotice(opened);
      clock.advance({ minutes: 25 * 60 });
      await ruleNotice(opened, ESCALATION_RULE);
      expect(channel.handed.map((notice) => notice.kind)).toEqual(['ESCALATION_NOTICE', 'AUTOMATION_NOTICE']);
    });
  });
});
