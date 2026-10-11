import { Logger } from '@nestjs/common';
import type { Clock } from '../../../shared/kernel/clock.js';
import type { CustomerReplyChannel, OutboundReply, ReplyDeliveryOutcome } from '../../application/ports/customer-reply.channel.js';

/** How long a reply waits before it asks again whether a channel exists. */
export const NOT_CONFIGURED_WAIT_MS = 60_000;

/**
 * The customer channel of an installation that has no mailbox yet (the e-mail adapter is SP-4, ADR-0048): every reply to an e-mail ticket waits, SENDING,
 * without spending its attempts (`UNAVAILABLE`), and leaves once a channel exists. Replies on widget and API tickets never reach a channel. It logs each
 * wait with ids only (golden rule 7), so an operator sees why replies do not leave.
 */
export class NotConfiguredReplyChannel implements CustomerReplyChannel {
  private readonly logger = new Logger(NotConfiguredReplyChannel.name);

  constructor(private readonly clock: Clock) {}

  deliver(reply: OutboundReply): Promise<ReplyDeliveryOutcome> {
    this.logger.warn(`reply_channel_not_configured messageId=${reply.deliveryId} productId=${reply.productId}`);
    return Promise.resolve({ kind: 'UNAVAILABLE', until: new Date(this.clock.now().getTime() + NOT_CONFIGURED_WAIT_MS) });
  }
}
