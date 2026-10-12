import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryMessageRepository } from '../../../../test/in-memory/in-memory-message.repository.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { Err } from '../../../shared/kernel/result.js';
import { Message } from '../../domain/message.js';
import { ReplyDeliveryStateError } from '../../domain/ticketing.errors.js';
import { moveReply } from '../load-reply.js';

const TICKET = '00000000-0000-7000-8000-0000000000a1';
const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const ADA = '00000000-0000-7000-8000-0000000000e1';

/** `moveReply`: the move of a reply that lost the race on its version is decided again on a fresh read (ADR-0008: cancel and send race, exactly one wins). */
describe('moveReply (a move of a reply decided again after it lost the race on the version)', () => {
  let messages: InMemoryMessageRepository;
  let replyId: string;
  const clock = new FakeClock(new Date('2026-06-01T12:00:00.000Z'));
  const contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
  const ctx = () => contexts.create({ actor: { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADA, tenantAdmin: false, memberships: [], teamIds: [] } });

  /** The store answers a conflict to the next `times` saves, after letting `meanwhile` change the stored reply as a concurrent writer would. */
  const conflictOnNextSaves = (times: number, meanwhile: (stored: Message) => void = () => undefined): void => {
    const save = messages.save.bind(messages);
    let left = times;
    messages.save = async (message) => {
      if (left === 0) return save(message);
      left -= 1;
      const stored = (await messages.findById(message.id)).unwrap();
      meanwhile(stored);
      expectOk(await save(stored)); // the winner's write moves the version
      return Err(new ConcurrencyError('Message', message.id));
    };
  };

  beforeEach(async () => {
    messages = new InMemoryMessageRepository();
    const reply = expectOk(Message.scheduleReply({ ticketId: TICKET, productId: PRODUCT, agentId: ADA, body: 'x', signature: null, senderName: 'Ada', sendAt: clock.now() }, ctx()));
    expectOk(await messages.save(reply));
    replyId = reply.id;
  });

  it('answers what the winner did when a cancel loses to the scheduler\'s claim: the fresh read is SENDING, nothing is cancelled', async () => {
    conflictOnNextSaves(1, (stored) => expectOk(stored.startSending()));

    const cancelled = await moveReply(messages, replyId, (message) => Promise.resolve(message.cancelDelivery(ADA, ctx())));

    expect(expectErr(cancelled, ReplyDeliveryStateError).status).toBe('SENDING');
    expect((await messages.findById(replyId)).unwrap().deliveryStatus).toBe('SENDING');
  });

  it('decides again and wins when the write that beat it left the reply as it was', async () => {
    conflictOnNextSaves(2);

    const cancelled = await moveReply(messages, replyId, (message) => Promise.resolve(message.cancelDelivery(ADA, ctx())));

    expect(expectOk(cancelled).deliveryStatus).toBe('CANCELLED');
    expect((await messages.findById(replyId)).unwrap().deliveryStatus).toBe('CANCELLED');
  });

  it('gives up with the conflict after three attempts, having changed nothing itself', async () => {
    conflictOnNextSaves(3);

    expectErr(await moveReply(messages, replyId, (message) => Promise.resolve(message.cancelDelivery(ADA, ctx()))), ConcurrencyError);
    expect((await messages.findById(replyId)).unwrap().deliveryStatus).toBe('SCHEDULED');
  });
});
