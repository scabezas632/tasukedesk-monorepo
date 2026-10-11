import type { CustomerReplyChannel, OutboundReply, ReplyDeliveryOutcome } from '../../src/ticketing/application/ports/customer-reply.channel.js';

/**
 * A customer channel for tests: records every reply it was handed and answers the outcomes a test queued, one per call (`SENT` once the queue is empty).
 * A queued `Error` is thrown, as a channel that failed without an answer would. Like a real channel, it delivers a `deliveryId` at most once.
 */
export class FakeCustomerReplyChannel implements CustomerReplyChannel {
  readonly handed: OutboundReply[] = [];
  readonly delivered = new Set<string>();
  private readonly script: Array<ReplyDeliveryOutcome | Error> = [];

  answer(...outcomes: Array<ReplyDeliveryOutcome | Error>): void {
    this.script.push(...outcomes);
  }

  deliver(reply: OutboundReply): Promise<ReplyDeliveryOutcome> {
    this.handed.push(reply);
    const next = this.script.shift() ?? { kind: 'SENT' };
    if (next instanceof Error) return Promise.reject(next);
    if (next.kind === 'SENT') this.delivered.add(reply.deliveryId);
    return Promise.resolve(next);
  }
}
