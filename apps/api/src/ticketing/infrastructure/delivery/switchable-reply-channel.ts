import type { CustomerReplyChannel, OutboundReply, ReplyDeliveryOutcome } from '../../application/ports/customer-reply.channel.js';

/**
 * The customer channel `DeliverReply` holds (golden rule 1): the e-mail adapter plugs its own in when its module starts (ADR-0048 §8), so ticketing never
 * imports the e-mail context. Until then (an installation without it, a test), the fallback answers (`NotConfiguredReplyChannel`: replies wait).
 */
export class SwitchableReplyChannel implements CustomerReplyChannel {
  private current: CustomerReplyChannel;

  constructor(fallback: CustomerReplyChannel) {
    this.current = fallback;
  }

  use(channel: CustomerReplyChannel): void {
    this.current = channel;
  }

  deliver(reply: OutboundReply): Promise<ReplyDeliveryOutcome> {
    return this.current.deliver(reply);
  }
}
