import { beforeEach, describe, expect, it } from 'vitest';
import { expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { Err } from '../../../shared/kernel/result.js';
import type { Message } from '../../domain/message.js';
import { SEND_COMMON_REPLY_TASK, SETTLE_COMMON_REPLY_TASK } from '../common-reply-task.js';
import { DeliverReply } from '../deliver-reply.js';
import type { ReplyToCustomer } from '../reply-to-customer.js';
import { COMMON_REPLY_HOLD_MS } from '../run-common-reply.js';
import { ada, ADA, CommonReplyWorld, SECRET_BODY, T0 } from './common-reply.world.js';

const at = (ms: number): Date => new Date(T0.getTime() + ms);

/** ADR-0076 §5 and the decision of 2026-10-21: a reply of a common reply leaves with the others, once released, or never. */
describe('the delivery of a reply held by a common reply (CommonReplyHolds)', () => {
  let world: CommonReplyWorld;
  let tickets: string[];
  let commonReplyId: string;

  beforeEach(async () => {
    world = new CommonReplyWorld();
    tickets = [await world.ticket(), await world.ticket(), await world.ticket()];
    await world.relate(tickets[0] as string, ...tickets.slice(1));
    ({ commonReplyId } = expectOk(await world.send().execute({ actor: ada, group: { kind: 'RELATED', ticketId: tickets[0] as string }, ticketIds: tickets, body: SECRET_BODY, bodyFormat: 'MARKDOWN' })));
  });

  const record = () => world.replies.snapshotOf(commonReplyId);
  const run = (reply?: Pick<ReplyToCustomer, 'execute'>, closing = false) => world.run(reply).execute({ tenantId: TEST_TENANT_ID, commonReplyId, closing });
  const replyOf = async (ticketId: string): Promise<Message | undefined> => (await world.messages.findByTicket(ticketId)).find((message) => message.deliveryStatus !== undefined);
  const delivered = () => world.messages.outbox.filter((event) => event.type === 'ticketing.reply-delivered');
  /** The undo as `CancelCommonReply` writes it: the record marked CANCELLED, no reply touched. */
  const undo = async () => {
    const cancelled = (await world.replies.findById(commonReplyId)).unwrap();
    expectOk(cancelled.cancel(ADA, world.clock.now()));
    expectOk(await world.replies.save(cancelled));
  };
  /** A fan-out that writes the first reply and then dies on every run, closing run included (it never releases). */
  const dyingAfterFirst = (): Pick<ReplyToCustomer, 'execute'> => {
    const inner = world.replyToCustomer();
    return { execute: (command) => (command.ticketId === tickets[0] ? inner.execute(command) : Promise.reject(new Error('mongo went away'))) };
  };

  it('sends every reply at the shared instant once released, through ReplyDelivered (golden rule 4)', async () => {
    await run();
    world.clock.advance({ seconds: 10 });
    expect(await world.deliverDue()).toEqual(['COMPLETED', 'COMPLETED', 'COMPLETED']);
    expect(world.channel.handed.map((reply) => reply.ticketId)).toEqual(tickets);
    expect(delivered()).toHaveLength(3);
  });

  it('makes a reply whose delivery comes early wait for the shared instant, spending no attempt', async () => {
    await run();
    const first = (await replyOf(tickets[0] as string))!;
    const outcome = await world.deliver().execute({ tenantId: TEST_TENANT_ID, messageId: first.id, attempt: 1 });
    expect(outcome).toEqual({ kind: 'DEFERRED', until: at(10_000) });
    expect(world.channel.handed).toEqual([]);
  });

  it('makes a reply wait for the end of its hold while the common reply is still preparing (its author sent it now on its ticket)', async () => {
    await expect(run(dyingAfterFirst())).rejects.toThrow();
    const first = (await replyOf(tickets[0] as string))!;
    expectOk(first.sendNow(ADA, world.contexts.create({ actor: ada })));
    expectOk(await world.messages.save(first));
    const outcome = await world.deliver().execute({ tenantId: TEST_TENANT_ID, messageId: first.id, attempt: 1 });
    expect(outcome).toEqual({ kind: 'DEFERRED', until: at(COMMON_REPLY_HOLD_MS) });
    expect(world.channel.handed).toEqual([]);
    expect(record()?.status).toBe('PREPARING');
  });

  it('throws an Error with a message, for the runner to log, when the record keeps refusing the claim', async () => {
    await run();
    const replies = Object.create(world.replies) as typeof world.replies;
    replies.touchReleased = () => Promise.resolve(false); // as if every claim lost to a write that left it RELEASED
    const first = (await replyOf(tickets[0] as string))!;
    world.clock.advance({ seconds: 10 });
    const claimed = world.holds({ replies }).claim(first, world.contexts.create({ actor: ada }));
    await expect(claimed).rejects.toBeInstanceOf(Error);
    await expect(claimed).rejects.toThrow(/RELEASED/);
  });

  it('refuses to move a held reply when the delivery was wired without the holds, instead of skipping its settling', async () => {
    await run();
    const first = (await replyOf(tickets[0] as string))!;
    expectOk(first.startSending());
    expectOk(await world.messages.save(first));
    const { tickets: ticketRepo, messages, channel, contexts, logger, attachments, store } = world;
    const unwired = new DeliverReply({ tickets: ticketRepo, messages, channel, contexts, logger, attachments, store });
    await expect(unwired.execute({ tenantId: TEST_TENANT_ID, messageId: first.id, attempt: 1 })).rejects.toThrow(/holds/);
  });

  describe('a hold that expires without a release (decision of 2026-10-21)', () => {
    beforeEach(async () => {
      await expect(run(dyingAfterFirst())).rejects.toThrow();
      world.clock.advance({ milliseconds: COMMON_REPLY_HOLD_MS });
    });

    it('withdraws the reply instead of sending it alone, and FAILS the common reply for the agent to send again', async () => {
      expect(await world.deliverDue()).toEqual(['COMPLETED']);
      expect(world.channel.handed).toEqual([]);
      expect(delivered()).toEqual([]);
      expect((await replyOf(tickets[0] as string))?.deliveryStatus).toBe('CANCELLED');
      expect(record()).toMatchObject({ status: 'FAILED', failedAt: world.clock.now(), sendAt: null });
      expect(record()?.tickets.map((ticket) => ticket.result.status)).toEqual(['PREPARED', 'CANCELLED', 'CANCELLED']);
      expect(world.scheduler.tasks.filter((task) => task.type === SEND_COMMON_REPLY_TASK).map((task) => task.status)).toEqual(['CANCELLED']);
      expect(world.scheduler.pending().filter((task) => task.type === SETTLE_COMMON_REPLY_TASK)).toHaveLength(1);
      expect(world.logger.warnings.map((line) => [line.event, line.fields])).toContainEqual(['common_reply_failed', { commonReplyId, messageId: (await replyOf(tickets[0] as string))?.id }]);
    });

    it('leaves nothing for a late closing run to release: the record is no longer preparing', async () => {
      await world.deliverDue();
      await run(dyingAfterFirst(), true);
      expect(record()?.status).toBe('FAILED');
      expect(world.channel.handed).toEqual([]);
    });

    it('settles the withdrawn reply as CANCELLED', async () => {
      await world.deliverDue();
      await world.settle().execute({ tenantId: TEST_TENANT_ID, commonReplyId });
      expect(record()?.tickets.map((ticket) => ticket.result)).toEqual([
        { status: 'CANCELLED', messageId: (await replyOf(tickets[0] as string))?.id },
        { status: 'CANCELLED', messageId: null },
        { status: 'CANCELLED', messageId: null },
      ]);
    });

    it('decides again when the failure lost the race on the record: a release that won sends the reply with the others', async () => {
      const replies = Object.create(world.replies) as typeof world.replies;
      let raced = false;
      replies.save = async (reply) => {
        if (!raced) {
          raced = true;
          await run(world.replyToCustomer(), true); // the closing run released what was written, just before
        }
        return world.replies.save(reply);
      };
      const first = (await replyOf(tickets[0] as string))!;
      const holds = world.holds({ replies });
      const decision = await holds.decide(first, world.contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'reply-delivery' } }));
      expect(record()?.status).toBe('RELEASED');
      expect(decision).toEqual({ kind: 'WAIT', until: new Date(world.clock.now().getTime() + 10_000) });
    });

    it('throws for the delivery to run again when every attempt lost the race', async () => {
      const replies = Object.create(world.replies) as typeof world.replies;
      replies.save = (reply) => Promise.resolve(Err(new ConcurrencyError('CommonReply', reply.id)));
      const holds = world.holds({ replies });
      const first = (await replyOf(tickets[0] as string))!;
      await expect(holds.decide(first, world.contexts.create({ actor: ada }))).rejects.toBeInstanceOf(ConcurrencyError);
      expect(record()?.status).toBe('PREPARING');
      expect(first.deliveryStatus).toBe('SCHEDULED');
    });
  });

  describe('a common reply that was undone', () => {
    it('withdraws a reply whose delivery comes before the settling, so nothing is sent', async () => {
      await run();
      await undo();
      world.clock.advance({ seconds: 10 });
      expect(await world.deliverDue()).toEqual(['COMPLETED', 'COMPLETED', 'COMPLETED']);
      expect(world.channel.handed).toEqual([]);
      expect(delivered()).toEqual([]);
      expect(world.messages.outbox.filter((event) => event.type === 'ticketing.reply-cancelled')).toHaveLength(3);
    });

    it('withdraws a held reply whose hold expires after the undo, and the record stays CANCELLED (not FAILED)', async () => {
      await expect(run(dyingAfterFirst())).rejects.toThrow();
      await undo();
      world.clock.advance({ milliseconds: COMMON_REPLY_HOLD_MS });
      expect(await world.deliverDue()).toEqual(['COMPLETED']);
      expect(world.channel.handed).toEqual([]);
      expect(record()?.status).toBe('CANCELLED');
    });
  });
});
