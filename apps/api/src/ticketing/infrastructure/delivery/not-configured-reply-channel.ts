import type { Clock } from '../../../shared/kernel/clock.js';
import type { CustomerReplyChannel, ReplyDeliveryOutcome } from '../../application/ports/customer-reply.channel.js';

/** How long a reply waits before it asks again whether a channel exists. */
export const NOT_CONFIGURED_WAIT_MS = 60_000;

/**
 * The customer channel of an installation that has no mailbox yet (the e-mail adapter is SP-4, ADR-0048): every reply to an e-mail ticket waits, SENDING,
 * without spending its attempts (`UNAVAILABLE`), and leaves once a channel exists. Replies on widget and API tickets never reach a channel. It logs
 * nothing itself: `DeliverReply` marks the reply as waiting (the panel shows it) and warns an operator once an hour per reply, with ids only.
 */
export class NotConfiguredReplyChannel implements CustomerReplyChannel {
  constructor(private readonly clock: Clock) {}

  deliver(): Promise<ReplyDeliveryOutcome> {
    return Promise.resolve({ kind: 'UNAVAILABLE', until: new Date(this.clock.now().getTime() + NOT_CONFIGURED_WAIT_MS) });
  }
}
