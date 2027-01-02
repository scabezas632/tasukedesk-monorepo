import type { AppLogger } from '../../shared/application/app-logger.js';
import type { Clock } from '../../shared/kernel/clock.js';
import type { TenantId } from '../../shared/kernel/tenant-id.js';
import { composeDirectMessage } from './compose-direct-message.js';
import type { DirectMessageLocale } from './direct-message-copy.js';
import type { AgentNoticeProfiles } from './ports/agent-notice-profiles.js';
import type { NoticesForDirectMessage } from './ports/notice-for-direct-message.js';
import type { SlackDirectMessagePoster } from './ports/slack-direct-message-poster.js';
import type { SentDirectMessage, SlackDirectMessages } from './ports/slack-direct-messages.js';
import type { ChannelPace, TicketDigests } from './ports/slack-threads.js';
import type { SlackDirectMessageUsers } from './slack-direct-message-users.js';

/** The task that tells one stored notice to its agent as a Slack direct message (ADR-0140 §3). */
export const SEND_NOTICE_DIRECT_MESSAGE_TASK = 'slack.post-direct-message';

/** One pending task per notice in the organization (the scheduler's dedupe key is per tenant): a notice is told once. */
export const directMessageKeyOf = (noticeId: string): string => `slack-direct-message:${noticeId}`;

export interface DirectMessageCommand {
  readonly tenantId: TenantId;
  readonly noticeId: string;
  readonly recipientId: string;
  /** The kind the event named: the agent's switch for it is read before anything of the notice. */
  readonly kind: string;
}

/** `DONE`: nothing more to do (sent, or decided not to send). `WAIT`: run again at `until` (the pace, a 429). `RETRY`: Slack could not be reached. */
export type DirectMessageOutcome = { readonly kind: 'DONE' } | { readonly kind: 'WAIT'; readonly until: Date } | { readonly kind: 'RETRY' };

const DONE: DirectMessageOutcome = { kind: 'DONE' };
const RETRY: DirectMessageOutcome = { kind: 'RETRY' };

export interface SendNoticeDirectMessageDeps {
  /** ADR-0037: whether the installation has a Slack app connected; without one nothing is sent. */
  readonly connected: () => boolean;
  /** ADR-0140 §5: the organization's switch «Mensajes directos», read when each message leaves (never cached). */
  readonly organizationSwitch: { isOn(): Promise<boolean> };
  readonly profiles: AgentNoticeProfiles;
  readonly notices: NoticesForDirectMessage;
  readonly users: Pick<SlackDirectMessageUsers, 'userOf'>;
  /** The ticket's facts, with the customer's exact e-mail already replaced in the subject (ADR-0070 §6). */
  readonly tickets: Pick<TicketDigests, 'ticketOf'>;
  readonly poster: SlackDirectMessagePoster;
  /** ADR-0191 S10: what was sent about a ticket, so that it can be deleted. */
  readonly sent: Pick<SlackDirectMessages, 'record'>;
  /** One message per second per channel (ADR-0054 §8); here the channel is the Slack user's id. */
  readonly pace: ChannelPace;
  /** The language of an agent who never chose one in the panel: the installation's (`SLACK_LOCALE`). */
  readonly defaultLocale: DirectMessageLocale;
  /** `PUBLIC_URL`: the panel. */
  readonly panelUrl: string | undefined;
  readonly clock: Clock;
  readonly logger: AppLogger;
}

/**
 * ADR-0140 §3, §4: tells a stored notice to its agent as a Slack direct message. Everything is decided WHEN IT LEAVES, in this order, and nothing is sent (the task is
 * done, one line with ids) when a step fails: the organization turned the messages on and Slack is connected; the agent exists, is active and has `SLACK` on for the kind
 * (off by default); the notice still exists; the agent has a Slack user of the installation's workspace (`UNAVAILABLE` is tried again later); and, for a notice of a
 * ticket, they still see it (a message cannot be hidden afterwards). The message goes to the user's id at the channel's pace; a 429 waits as Slack asks, a refusal is
 * logged with ids and dropped (the notice stays in the bell), and a post that may have reached Slack unanswered (`UNCERTAIN`) is never repeated. It is never edited later.
 * Logs carry ids only: never the e-mail, the subject or any name.
 */
export class SendNoticeDirectMessage {
  constructor(private readonly deps: SendNoticeDirectMessageDeps) {}

  async execute(command: DirectMessageCommand, claimant: string): Promise<DirectMessageOutcome> {
    const { deps } = this;
    const { tenantId, noticeId, recipientId, kind } = command;
    const skip = (reason: string): DirectMessageOutcome => {
      deps.logger.info('slack_direct_message_skipped', { noticeId, recipientId, reason });
      return DONE;
    };
    if (!deps.connected()) return DONE;
    if (!(await deps.organizationSwitch.isOn())) return skip('ORGANIZATION_OFF');
    const profile = await deps.profiles.profileOf(recipientId);
    if (profile.isNone()) return skip('AGENT_UNAVAILABLE');
    const { email, locale, notifications } = profile.unwrap();
    if (notifications[kind]?.['SLACK'] !== true) return skip('CHANNEL_OFF');
    const notice = await deps.notices.noticeOf(recipientId, noticeId);
    if (notice === undefined) return skip('NOTICE_GONE');
    // The kind the stored notice has is what the agent chose for, whatever the event said.
    if (notice.kind !== kind && notifications[notice.kind]?.['SLACK'] !== true) return skip('CHANNEL_OFF');
    const lookup = await deps.users.userOf(tenantId, email);
    if (lookup.status === 'UNAVAILABLE') return RETRY;
    if (lookup.status === 'NOT_FOUND') return skip('NO_SLACK_USER');
    const slackUserId = lookup.userId;
    let ticket: Awaited<ReturnType<TicketDigests['ticketOf']>>;
    if (notice.ticketId !== null) {
      if (!(await deps.notices.agentSeesTicket(tenantId, recipientId, notice.ticketId))) return skip('TICKET_NOT_VISIBLE');
      ticket = await deps.tickets.ticketOf(notice.ticketId);
      if (ticket === undefined) return skip('TICKET_GONE');
    }
    const wait = deps.pace.reserve(slackUserId, deps.clock.now(), claimant);
    if (wait !== undefined) return { kind: 'WAIT', until: wait };
    const message = composeDirectMessage({ notice, ticket, locale: locale ?? deps.defaultLocale, panelUrl: deps.panelUrl });
    const outcome = await deps.poster.post({ slackUserId, text: message.text, blocks: message.blocks });
    switch (outcome.kind) {
      case 'POSTED':
        if (notice.ticketId !== null) await this.writeDown({ ticketId: notice.ticketId, channelId: outcome.channelId, ts: outcome.ts }, { noticeId, recipientId });
        return DONE;
      case 'RATE_LIMITED':
        return { kind: 'WAIT', until: new Date(deps.clock.now().getTime() + Math.max(1, outcome.retryAfterSeconds) * 1000) };
      case 'UNAVAILABLE':
        return RETRY;
      case 'UNCERTAIN':
        // Slack has no idempotency key: a message that may have arrived is never sent again (a missing one is better than a repeated one; the bell keeps the notice).
        deps.logger.warn('slack_direct_message_uncertain', { noticeId, recipientId, slackUserId });
        return DONE;
      case 'REFUSED':
        deps.logger.warn('slack_direct_message_refused', { noticeId, recipientId, slackUserId, code: outcome.code });
        return DONE;
    }
  }

  /** The message left: whatever fails here, the task is done, or it would be sent again. */
  private async writeDown(message: SentDirectMessage, ids: { readonly noticeId: string; readonly recipientId: string }): Promise<void> {
    try {
      await this.deps.sent.record(message, this.deps.clock.now());
    } catch {
      // With these a person can still find it in Slack once its ticket is erased.
      this.deps.logger.warn('slack_direct_message_not_recorded', { ...ids, ...message });
    }
  }
}
