import { notificationsEventSchemas, NOTIFICATIONS_AGENT_NOTIFIED } from '@tasuke/contracts';
import type { EventEnvelope } from '../../../shared/application/event-envelope.js';
import type { EventHandler } from '../../../shared/application/event-handler.js';
import { PermanentHandlerError } from '../../../shared/application/permanent-handler-error.js';
import type { Scheduler } from '../../../shared/application/scheduler.js';
import type { Clock } from '../../../shared/kernel/clock.js';
import { directMessageKeyOf, SEND_NOTICE_DIRECT_MESSAGE_TASK } from '../../application/send-notice-direct-message.js';

export interface SlackDirectMessageNoticesDeps {
  readonly scheduler: Scheduler;
  /** ADR-0037: whether the installation has a Slack app connected; without one nothing is scheduled. */
  readonly connected: () => boolean;
  readonly clock: Clock;
}

/**
 * ADR-0140 §3: every personal notice stored (`notifications.agent-notified`: ids and the kind) schedules ONE task that may tell it to its agent as a Slack direct message.
 * Whether it goes out (the organization's switch, the agent's preference, their Slack user, what they still see) is decided when the task runs, never here: this handler
 * reads nothing but the event. Scheduled inside this consumer's inbox transaction under the notice's key, so a redelivered event schedules nothing more. Without a Slack
 * app nothing is scheduled (ADR-0037).
 */
export class SlackDirectMessageNotices implements EventHandler {
  /** Part of the inbox key. Never rename it. */
  readonly consumer = 'slack-direct-messages';
  readonly eventTypes = [NOTIFICATIONS_AGENT_NOTIFIED];

  constructor(private readonly deps: SlackDirectMessageNoticesDeps) {}

  async handle(event: EventEnvelope): Promise<void> {
    if (event.type !== NOTIFICATIONS_AGENT_NOTIFIED) throw new PermanentHandlerError(`${event.type} is not a notice the Slack direct messages follow`, 'UNSUPPORTED_EVENT');
    const parsed = notificationsEventSchemas[NOTIFICATIONS_AGENT_NOTIFIED].safeParse(event.payload);
    if (!parsed.success) throw new PermanentHandlerError(`The payload of ${event.type} breaks its contract`, 'INVALID_PAYLOAD'); // never echoes it
    if (!this.deps.connected()) return;
    const { noticeId, recipientId, kind } = parsed.data;
    await this.deps.scheduler.schedule({
      type: SEND_NOTICE_DIRECT_MESSAGE_TASK,
      payload: { noticeId, recipientId, kind },
      runAt: this.deps.clock.now(),
      dedupeKey: directMessageKeyOf(noticeId),
    });
  }
}
