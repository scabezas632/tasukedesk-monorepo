import { beforeEach, describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { InMemorySlackDirectMessages } from '../../../../test/in-memory/in-memory-slack-direct-messages.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { None, Some } from '../../../shared/kernel/result.js';
import type { AgentNoticeProfile } from '../ports/agent-notice-profiles.js';
import type { DirectMessageNotice } from '../ports/notice-for-direct-message.js';
import type { SlackDirectMessageRequest, SlackDirectPostOutcome } from '../ports/slack-direct-message-poster.js';
import type { ChannelPace, TicketDigest } from '../ports/slack-threads.js';
import type { SlackUserLookup } from '../ports/slack-users.js';
import { SendNoticeDirectMessage } from '../send-notice-direct-message.js';
import type { DirectMessageCommand } from '../send-notice-direct-message.js';

const NOW = new Date('2026-12-04T12:00:00.000Z');
const AGENT = '00000000-0000-7000-8000-0000000000a1';
const NOTICE = '00000000-0000-7000-8000-0000000000b1';
const TICKET = '00000000-0000-7000-8000-0000000000c1';
const command: DirectMessageCommand = { tenantId: TEST_TENANT_ID, noticeId: NOTICE, recipientId: AGENT, kind: 'TICKET_ASSIGNED' };
const digest: TicketDigest = { id: TICKET, number: 'IBU-1042', productId: 'p', productName: 'Billing', subject: 'Invoice', excerptAsSubject: false, contactName: 'Ada', companyName: null, assigneeName: null, statusCategory: 'OPEN' };

/** One message a second per channel, as `InMemoryChannelPace` does (ADR-0054 §8): a post before its channel's slot is handed the next free one, and posts in it. */
class OneASecondPace implements ChannelPace {
  private readonly next = new Map<string, number>();
  private readonly held = new Map<string, number>();
  reserve(channelId: string, now: Date, holder: string): Date | undefined {
    const at = now.getTime();
    const mine = this.held.get(holder);
    if (mine !== undefined) {
      if (at < mine) return new Date(mine);
      this.held.delete(holder);
      return undefined;
    }
    const free = this.next.get(channelId) ?? at;
    if (at >= free) {
      this.next.set(channelId, at + 1_000);
      return undefined;
    }
    this.held.set(holder, free);
    this.next.set(channelId, free + 1_000);
    return new Date(free);
  }
}

/** ADR-0140 §3: when a direct message is sent, decided when it leaves. */
describe('SendNoticeDirectMessage', () => {
  let clock: FakeClock;
  let logger: FakeAppLogger;
  let connected: boolean;
  let switchOn: boolean;
  let profile: AgentNoticeProfile | undefined;
  let notice: DirectMessageNotice | undefined;
  let lookup: SlackUserLookup;
  let sees: boolean;
  let ticket: TicketDigest | undefined;
  let outcome: SlackDirectPostOutcome;
  let sent: InMemorySlackDirectMessages;
  let posted: SlackDirectMessageRequest[];
  let send: SendNoticeDirectMessage;

  beforeEach(() => {
    clock = new FakeClock(NOW);
    logger = new FakeAppLogger();
    connected = true;
    switchOn = true;
    profile = { email: 'ada@corp.test', locale: 'en', notifications: { TICKET_ASSIGNED: { SLACK: true } } };
    notice = { id: NOTICE, kind: 'TICKET_ASSIGNED', ticketId: TICKET, ticketNumber: 'IBU-1042', productId: 'p', slaClock: null, slaDueAt: null, automation: null, subscription: null, maintenance: null, incident: null, personalData: null };
    lookup = { status: 'FOUND', userId: 'U0ADA' };
    sees = true;
    ticket = digest;
    outcome = { kind: 'POSTED', ts: '1.1', channelId: 'D0ADA' };
    posted = [];
    sent = new InMemorySlackDirectMessages();
    send = new SendNoticeDirectMessage({
      connected: () => connected,
      organizationSwitch: { isOn: () => Promise.resolve(switchOn) },
      profiles: { profileOf: () => Promise.resolve(profile === undefined ? None : Some(profile)) },
      notices: { noticeOf: () => Promise.resolve(notice), agentSeesTicket: () => Promise.resolve(sees) },
      users: { userOf: () => Promise.resolve(lookup) },
      tickets: { ticketOf: () => Promise.resolve(ticket) },
      sent,
      poster: { post: (request) => (posted.push(request), Promise.resolve(outcome)) },
      pace: new OneASecondPace(),
      defaultLocale: 'es',
      panelUrl: 'https://desk.example.com',
      clock,
      logger,
    });
  });

  it('posts the message to the Slack user, in the language of the agent, and logs nothing', async () => {
    expect(await send.execute(command, 'run1')).toEqual({ kind: 'DONE' });

    expect(posted).toHaveLength(1);
    expect(posted[0]?.slackUserId).toBe('U0ADA');
    expect(posted[0]?.text).toBe('IBU-1042 was assigned to you');
    expect(logger.lines()).toEqual([]);
  });

  it('sends nothing when the stored notice is of a kind the agent did not turn SLACK on for, whatever the event said', async () => {
    notice = { id: NOTICE, kind: 'CUSTOMER_MESSAGE', ticketId: TICKET, ticketNumber: 'IBU-1042', productId: 'p', slaClock: null, slaDueAt: null, automation: null, subscription: null, maintenance: null, incident: null, personalData: null };
    expect(await send.execute(command, 'run1')).toEqual({ kind: 'DONE' });
    expect(posted).toEqual([]);
  });

  it('uses the language of the installation while the agent never chose one', async () => {
    profile = { email: 'ada@corp.test', locale: null, notifications: { TICKET_ASSIGNED: { SLACK: true } } };

    await send.execute(command, 'run1');

    expect(posted[0]?.text).toBe('Te asignaron IBU-1042');
  });

  it.each([
    ['Slack is not connected', () => { connected = false; }, undefined],
    ['the organization has the switch off', () => { switchOn = false; }, 'ORGANIZATION_OFF'],
    ['the agent is unknown or deactivated', () => { profile = undefined; }, 'AGENT_UNAVAILABLE'],
    ['the agent never turned SLACK on for the kind', () => { profile = { email: 'a@b.test', locale: null, notifications: {} }; }, 'CHANNEL_OFF'],
    ['the agent turned SLACK off for the kind', () => { profile = { email: 'a@b.test', locale: null, notifications: { TICKET_ASSIGNED: { SLACK: false } } }; }, 'CHANNEL_OFF'],
    ['the agent turned SLACK on for another kind only', () => { profile = { email: 'a@b.test', locale: null, notifications: { SLA_BREACHED: { SLACK: true } } }; }, 'CHANNEL_OFF'],
    ['the notice is gone', () => { notice = undefined; }, 'NOTICE_GONE'],
    ['the agent has no Slack user', () => { lookup = { status: 'NOT_FOUND' }; }, 'NO_SLACK_USER'],
    ['the agent no longer sees the ticket', () => { sees = false; }, 'TICKET_NOT_VISIBLE'],
    ['the ticket is gone', () => { ticket = undefined; }, 'TICKET_GONE'],
  ] as const)('sends nothing and is done when %s', async (_why, arrange, reason) => {
    arrange();

    expect(await send.execute(command, 'run1')).toEqual({ kind: 'DONE' });

    expect(posted).toEqual([]);
    expect(logger.infos).toEqual(reason === undefined ? [] : [{ event: 'slack_direct_message_skipped', fields: { noticeId: NOTICE, recipientId: AGENT, reason } }]);
  });

  it('tells a notice about the agent without asking about a ticket', async () => {
    notice = { ...(notice as DirectMessageNotice), kind: 'AGENT_RENAMED', ticketId: null, ticketNumber: null, productId: null };
    sees = false;
    ticket = undefined;

    await send.execute({ ...command, kind: 'AGENT_RENAMED' }, 'run1');
    profile = { email: 'a@b.test', locale: 'en', notifications: { AGENT_RENAMED: { SLACK: true } } };
    await send.execute({ ...command, kind: 'AGENT_RENAMED' }, 'run2');

    expect(posted.map((request) => request.text)).toEqual(['Your display name changed']);
  });

  it('tries again later when Slack cannot say whether the agent has a user', async () => {
    lookup = { status: 'UNAVAILABLE' };

    expect(await send.execute(command, 'run1')).toEqual({ kind: 'RETRY' });
    expect(posted).toEqual([]);
  });

  it('waits for the slot of the Slack user (one message per second) and posts in it when it comes back', async () => {
    await send.execute(command, 'run1');

    const waiting = await send.execute({ ...command, noticeId: '00000000-0000-7000-8000-0000000000b2' }, 'run2');
    expect(waiting.kind).toBe('WAIT');
    expect(posted).toHaveLength(1);

    clock.advance({ seconds: 2 });
    expect(await send.execute({ ...command, noticeId: '00000000-0000-7000-8000-0000000000b2' }, 'run2')).toEqual({ kind: 'DONE' });
    expect(posted).toHaveLength(2);
  });

  it('waits as Slack asks on a 429', async () => {
    outcome = { kind: 'RATE_LIMITED', retryAfterSeconds: 30 };

    expect(await send.execute(command, 'run1')).toEqual({ kind: 'WAIT', until: new Date(NOW.getTime() + 30_000) });
  });

  it('tries again when Slack failed', async () => {
    outcome = { kind: 'UNAVAILABLE' };

    expect(await send.execute(command, 'run1')).toEqual({ kind: 'RETRY' });
  });

  it('logs a refusal with ids and drops it: the notice stays in the bell', async () => {
    outcome = { kind: 'REFUSED', code: 'channel_not_found' };

    expect(await send.execute(command, 'run1')).toEqual({ kind: 'DONE' });
    expect(logger.warnings).toEqual([{ event: 'slack_direct_message_refused', fields: { noticeId: NOTICE, recipientId: AGENT, slackUserId: 'U0ADA', code: 'channel_not_found' } }]);
  });

  it('never posts twice a message that may have arrived', async () => {
    outcome = { kind: 'UNCERTAIN' };

    expect(await send.execute(command, 'run1')).toEqual({ kind: 'DONE' });
    expect(posted).toHaveLength(1);
    expect(logger.warnings).toEqual([{ event: 'slack_direct_message_uncertain', fields: { noticeId: NOTICE, recipientId: AGENT, slackUserId: 'U0ADA' } }]);
  });

  // ADR-0191 S10: what is written down is what it takes to delete the message later.
  it('writes down the channel and ts of a message about a ticket, and of no other', async () => {
    await send.execute(command, 'run1');
    notice = { ...(notice as DirectMessageNotice), kind: 'AGENT_RENAMED', ticketId: null, ticketNumber: null, productId: null };
    profile = { email: 'a@b.test', locale: 'en', notifications: { AGENT_RENAMED: { SLACK: true } } };
    clock.advance({ seconds: 2 });
    await send.execute({ ...command, kind: 'AGENT_RENAMED' }, 'run2');

    expect(posted).toHaveLength(2);
    expect(await sent.ofTickets([TICKET])).toEqual([{ ticketId: TICKET, channelId: 'D0ADA', ts: '1.1' }]);
  });

  it('never sends a message again because it could not be written down', async () => {
    sent.failing = true;

    expect(await send.execute(command, 'run1')).toEqual({ kind: 'DONE' });

    expect(posted).toHaveLength(1);
    expect(logger.warnings).toEqual([{ event: 'slack_direct_message_not_recorded', fields: { noticeId: NOTICE, recipientId: AGENT, ticketId: TICKET, channelId: expect.any(String) as string, ts: expect.any(String) as string } }]);
  });

  it('logs ids only, never the e-mail, the subject or a name', async () => {
    outcome = { kind: 'REFUSED', code: 'user_disabled' };
    await send.execute(command, 'run1');
    switchOn = false;
    await send.execute(command, 'run2');

    const logged = JSON.stringify(logger.lines());
    for (const personal of ['ada@corp.test', 'Invoice', 'Ada']) expect(logged).not.toContain(personal);
  });
});
