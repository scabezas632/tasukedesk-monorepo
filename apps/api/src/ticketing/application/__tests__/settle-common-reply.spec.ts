import { beforeEach, describe, expect, it } from 'vitest';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { None } from '../../../shared/kernel/result.js';
import type { Message } from '../../domain/message.js';
import { ReplyInCommonReplyError } from '../../domain/ticketing.errors.js';
import { SETTLE_COMMON_REPLY_TASK, settleTaskKeyOf } from '../common-reply-task.js';
import { REPLY_DELIVERY_ATTEMPTS } from '../deliver-reply.js';
import { DELIVER_REPLY_TASK } from '../reply-delivery-task.js';
import { ada, ADA, CommonReplyWorld, SECRET_BODY } from './common-reply.world.js';

const system = { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'reply-delivery' } as const;

/** ADR-0076 §5: after the undo (or the failure), each prepared reply is withdrawn and what it had become is recorded, outside the undo's request. */
describe('SettleCommonReply', () => {
  let world: CommonReplyWorld;
  let tickets: string[];
  let commonReplyId: string;

  beforeEach(async () => {
    world = new CommonReplyWorld();
    tickets = [await world.ticket(), await world.ticket(), await world.ticket()];
    await world.relate(tickets[0] as string, ...tickets.slice(1));
    ({ commonReplyId } = expectOk(await world.send().execute({ actor: ada, group: { kind: 'RELATED', ticketId: tickets[0] as string }, ticketIds: tickets, body: SECRET_BODY, bodyFormat: 'MARKDOWN' })));
    await world.run().execute({ tenantId: TEST_TENANT_ID, commonReplyId, closing: false });
  });

  const settle = () => world.settle().execute({ tenantId: TEST_TENANT_ID, commonReplyId });
  /** The undo as `CancelCommonReply` writes it: the record marked CANCELLED, nothing else. */
  const undo = async () => {
    const record = (await world.replies.findById(commonReplyId)).unwrap();
    expectOk(record.cancel(ADA, world.clock.now()));
    expectOk(await world.replies.save(record));
  };
  const results = () => world.replies.snapshotOf(commonReplyId)?.tickets.map((ticket) => ticket.result.status);
  const replyOf = async (ticketId: string): Promise<Message> => (await world.messages.findByTicket(ticketId)).find((message) => message.deliveryStatus !== undefined) as Message;
  /** Moves the reply of `ticketId` as the delivery would, before the undo. */
  const deliveryOf = async (ticketId: string, to: 'SENDING' | 'SENT' | 'FAILED') => {
    const reply = await replyOf(ticketId);
    expectOk(reply.startSending());
    if (to === 'SENT') expectOk(reply.markDelivered(world.contexts.create({ actor: system })));
    if (to === 'FAILED') expectOk(reply.markFailed('RECIPIENT_REJECTED', world.contexts.create({ actor: system })));
    expectOk(await world.messages.save(reply));
  };

  it('withdraws every reply still waiting, cancels its delivery task, and records CANCELLED', async () => {
    await undo();
    expect(await settle()).toEqual({ unsettled: 0 });
    expect(results()).toEqual(['CANCELLED', 'CANCELLED', 'CANCELLED']);
    for (const ticketId of tickets) expect((await replyOf(ticketId)).deliveryStatus).toBe('CANCELLED');
    expect(world.scheduler.pending().filter((task) => task.type === DELIVER_REPLY_TASK)).toEqual([]);
    expect(world.messages.outbox.filter((event) => event.type === 'ticketing.reply-cancelled').every((event) => event.correlationId === commonReplyId)).toBe(true);
  });

  it('records SENT only for a reply that had left, FAILED for one whose delivery failed, never SENT for it', async () => {
    await deliveryOf(tickets[0] as string, 'SENT');
    await deliveryOf(tickets[1] as string, 'FAILED');
    await undo();
    await settle();
    expect(results()).toEqual(['SENT', 'FAILED', 'CANCELLED']);
  });

  it('leaves a reply still being sent PREPARED («enviándose»), for a later run, and settles it once it left', async () => {
    await deliveryOf(tickets[0] as string, 'SENDING');
    await undo();
    expect(await settle()).toEqual({ unsettled: 1 });
    expect(results()).toEqual(['PREPARED', 'CANCELLED', 'CANCELLED']);
    const view = expectOk(await world.get().execute({ actor: ada, commonReplyId }));
    expect(view.tickets[0]).toMatchObject({ status: 'PREPARED', deliveryStatus: 'SENDING' });

    const leaving = await replyOf(tickets[0] as string);
    expectOk(leaving.markDelivered(world.contexts.create({ actor: system })));
    expectOk(await world.messages.save(leaving));
    expect(await settle()).toEqual({ unsettled: 0 });
    expect(results()).toEqual(['SENT', 'CANCELLED', 'CANCELLED']);
  });

  it('settles a reply that never leaves SENDING with the final state its own delivery gives it, scheduled again by that delivery', async () => {
    await deliveryOf(tickets[0] as string, 'SENDING');
    await undo();
    expect(await settle()).toEqual({ unsettled: 1 });
    world.scheduler.complete(settleTaskKeyOf(commonReplyId)); // the settling task completed: nothing pending waits on the reply
    expect(world.scheduler.pending().filter((task) => task.type === SETTLE_COMMON_REPLY_TASK)).toEqual([]);

    const stuck = await replyOf(tickets[0] as string);
    const outcome = await world.deliver().execute({ tenantId: TEST_TENANT_ID, messageId: stuck.id, attempt: REPLY_DELIVERY_ATTEMPTS + 1 }); // its last run
    expect(outcome).toEqual({ kind: 'COMPLETED' });
    expect((await replyOf(tickets[0] as string)).deliveryStatus).toBe('FAILED');
    expect(world.scheduler.pending().filter((task) => task.type === SETTLE_COMMON_REPLY_TASK)).toHaveLength(1);
    expect(await settle()).toEqual({ unsettled: 0 });
    expect(results()).toEqual(['FAILED', 'CANCELLED', 'CANCELLED']);
  });

  it('schedules no settling when a held reply of a common reply still RELEASED leaves', async () => {
    await deliveryOf(tickets[0] as string, 'SENDING');
    await world.deliver().execute({ tenantId: TEST_TENANT_ID, messageId: (await replyOf(tickets[0] as string)).id, attempt: 1 });
    expect((await replyOf(tickets[0] as string)).deliveryStatus).toBe('SENT');
    expect(world.scheduler.pending().filter((task) => task.type === SETTLE_COMMON_REPLY_TASK)).toEqual([]);
  });

  it('records MISSING a reply that is gone from the store', async () => {
    const first = await replyOf(tickets[0] as string);
    await undo();
    const findById = world.messages.findById.bind(world.messages);
    world.messages.findById = (id) => (id === first.id ? Promise.resolve(None) : findById(id));
    await settle();
    expect(results()).toEqual(['MISSING', 'CANCELLED', 'CANCELLED']);
  });

  it('records CANCELLED a reply already withdrawn before it ran; its author could not undo it alone on its ticket (ADR-0076 §5)', async () => {
    const first = await replyOf(tickets[0] as string);
    expectErr(await world.cancelReplyDelivery().execute({ actor: ada, ticketId: tickets[0] as string, messageId: first.id }), ReplyInCommonReplyError);
    expectOk(first.withdrawHeld(world.contexts.create({ actor: system })));
    expectOk(await world.messages.save(first));
    await undo();
    await settle();
    expect(results()).toEqual(['CANCELLED', 'CANCELLED', 'CANCELLED']);
  });

  it('reads again a reply its delivery claimed while it was being withdrawn, and leaves it for a later run', async () => {
    await undo();
    const first = await replyOf(tickets[0] as string);
    const save = world.messages.save.bind(world.messages);
    let claimed = false;
    world.messages.save = async (message) => {
      if (!claimed && message.id === first.id) {
        claimed = true;
        await deliveryOf(tickets[0] as string, 'SENDING'); // the delivery's claim wins the race on the version
      }
      return save(message);
    };
    expect(await settle()).toEqual({ unsettled: 1 });
    expect(results()).toEqual(['PREPARED', 'CANCELLED', 'CANCELLED']);
  });

  it('is idempotent and touches nothing of a common reply that was not withdrawn', async () => {
    expect(await settle()).toEqual({ unsettled: 0 });
    expect(results()).toEqual(['PREPARED', 'PREPARED', 'PREPARED']);
    await undo();
    await settle();
    const [events, snapshot] = [world.messages.outbox.length, world.replies.snapshotOf(commonReplyId)];
    await settle();
    expect(world.messages.outbox).toHaveLength(events);
    expect(world.replies.snapshotOf(commonReplyId)).toEqual(snapshot);
  });

  it('keeps the text out of its log lines (golden rule 7)', async () => {
    await undo();
    await settle();
    expect(world.logger.infos.map((line) => [line.event, line.fields])).toContainEqual(['common_reply_settled', { commonReplyId, cancelled: 3, sent: 0, failed: 0, missing: 0, unsettled: 0 }]);
    expect(JSON.stringify(world.logger.lines())).not.toContain('4242');
  });
});
