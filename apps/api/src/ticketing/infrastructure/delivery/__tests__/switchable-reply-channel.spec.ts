import { describe, expect, it } from 'vitest';
import type { CustomerReplyChannel, OutboundReply } from '../../../application/ports/customer-reply.channel.js';
import { SwitchableReplyChannel } from '../switchable-reply-channel.js';

const reply = { deliveryId: 'd' } as OutboundReply;
const channel = (kind: 'SENT' | 'UNAVAILABLE'): CustomerReplyChannel => ({ deliver: () => Promise.resolve(kind === 'SENT' ? { kind } : { kind }) });

describe('SwitchableReplyChannel (the customer channel the e-mail adapter plugs in, ADR-0048 §8)', () => {
  it('waits with the channel of an installation without e-mail until a channel is plugged in, then delivers through it', async () => {
    const switchable = new SwitchableReplyChannel(channel('UNAVAILABLE'));
    expect(await switchable.deliver(reply)).toEqual({ kind: 'UNAVAILABLE' });
    switchable.use(channel('SENT'));
    expect(await switchable.deliver(reply)).toEqual({ kind: 'SENT' });
  });
});
