import { beforeEach, describe, expect, it } from 'vitest';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { CommonReplyCancelNotAllowedError, CommonReplyNotFoundError } from '../../domain/ticketing.errors.js';
import { SEND_COMMON_REPLY_TASK, SETTLE_COMMON_REPLY_TASK, settleTaskKeyOf } from '../common-reply-task.js';
import { DELIVER_REPLY_TASK } from '../reply-delivery-task.js';
import type { ReplyToCustomer } from '../reply-to-customer.js';
import { ada, ADA, CommonReplyWorld, grace, SECRET_BODY, specialist, stranger, T0 } from './common-reply.world.js';

/** ADR-0076 §5: one undo for the whole common reply, its author's only, one write; the replies are withdrawn at their delivery or by the settling. */
describe('CancelCommonReply and GetCommonReply', () => {
  let world: CommonReplyWorld;
  let tickets: string[];
  let commonReplyId: string;

  beforeEach(async () => {
    world = new CommonReplyWorld();
    tickets = [await world.ticket(), await world.ticket(), await world.ticket()];
    await world.relate(tickets[0] as string, ...tickets.slice(1));
    ({ commonReplyId } = expectOk(await world.send().execute({ actor: ada, group: { kind: 'RELATED', ticketId: tickets[0] as string }, ticketIds: tickets, body: SECRET_BODY, bodyFormat: 'MARKDOWN' })));
  });

  const run = (reply?: Pick<ReplyToCustomer, 'execute'>) => world.run(reply).execute({ tenantId: TEST_TENANT_ID, commonReplyId, closing: false });
  const undo = (actor = ada) => world.cancel().execute({ actor, commonReplyId });
  const statuses = (view: { tickets: ReadonlyArray<{ status: string; deliveryStatus: string | null }> }) => view.tickets.map((ticket) => [ticket.status, ticket.deliveryStatus]);
  const deliveries = () => world.scheduler.pending().filter((task) => task.type === DELIVER_REPLY_TASK);
  const replyOf = async (ticketId: string) => (await world.messages.findByTicket(ticketId)).find((message) => message.deliveryStatus !== undefined);

  describe('who undoes it', () => {
    it('refuses another agent of the help desk (403) and tells anybody else it does not exist (404)', async () => {
      expectErr(await undo(grace), CommonReplyCancelNotAllowedError);
      for (const actor of [stranger, specialist]) expectErr(await undo(actor), CommonReplyNotFoundError);
      expectErr(await world.cancel().execute({ actor: ada, commonReplyId: 'not-an-id' }), CommonReplyNotFoundError);
      expect(world.replies.snapshotOf(commonReplyId)?.status).toBe('PREPARING');
    });
  });

  it('before the fan-out ran: cancels its task and every ticket, and the task then writes nothing', async () => {
    const view = expectOk(await undo());
    expect(view.status).toBe('CANCELLED');
    expect(statuses(view)).toEqual(tickets.map(() => ['CANCELLED', null]));
    expect(world.scheduler.tasks.find((task) => task.type === SEND_COMMON_REPLY_TASK)?.status).toBe('CANCELLED');
    await run();
    expect(world.messages.outbox).toEqual([]);
  });

  describe('one write, whatever the number of replies (the request never waits for them)', () => {
    it('marks the record CANCELLED and schedules the settling, touching no reply: they show PREPARED until they settle', async () => {
      await run();
      const saves = { messages: 0 };
      const save = world.messages.save.bind(world.messages);
      world.messages.save = (message) => ((saves.messages += 1), save(message));
      const view = expectOk(await undo());
      expect(view.status).toBe('CANCELLED');
      expect(statuses(view)).toEqual(tickets.map(() => ['PREPARED', 'SCHEDULED']));
      expect(saves.messages).toBe(0);
      expect(world.scheduler.pending().filter((task) => task.type === SETTLE_COMMON_REPLY_TASK)).toEqual([
        expect.objectContaining({ payload: { commonReplyId }, dedupeKey: settleTaskKeyOf(commonReplyId), runAt: world.clock.now() }),
      ]);
    });

    it('once released and before sendAt: no reply leaves, even when its delivery comes before the settling', async () => {
      await run();
      expectOk(await undo());
      world.clock.advance({ seconds: 10 }); // sendAt
      expect(await world.deliverDue()).toEqual(['COMPLETED', 'COMPLETED', 'COMPLETED']);
      expect(world.channel.handed).toEqual([]);
      expect(world.messages.outbox.filter((event) => event.type === 'ticketing.reply-delivered')).toEqual([]);
      for (const ticketId of tickets) expect((await replyOf(ticketId))?.deliveryStatus).toBe('CANCELLED');
    });

    it('settles the outcomes in the settling task, and the readback shows them', async () => {
      await run();
      expectOk(await undo());
      await world.settle().execute({ tenantId: TEST_TENANT_ID, commonReplyId });
      expect(statuses(expectOk(await world.get().execute({ actor: ada, commonReplyId })))).toEqual(tickets.map(() => ['CANCELLED', 'CANCELLED']));
      expect(deliveries()).toEqual([]);
    });
  });

  describe('sending it again after the undo, with its text and files (ADR-0076 §4)', () => {
    const sendWith = (attachmentIds: readonly string[]) => world.send().execute({ actor: ada, group: { kind: 'RELATED', ticketId: tickets[0] as string }, ticketIds: tickets, body: SECRET_BODY, bodyFormat: 'MARKDOWN', attachmentIds });
    const prepared = async (id: string) => statuses(expectOk(await world.get().execute({ actor: ada, commonReplyId: id })));

    it.each([
      ['before the fan-out ran', false, false],
      ['after the fan-out, before the settling', true, false],
      ['after the settling', true, true],
    ])('takes the same files %s: the fan-out copies them, so the uploads stay pending', async (_, ran, settled) => {
      const file = await world.upload(tickets[0] as string);
      const first = expectOk(await sendWith([file])).commonReplyId;
      const runOf = (id: string) => world.run().execute({ tenantId: TEST_TENANT_ID, commonReplyId: id, closing: false });
      if (ran) await runOf(first);
      expectOk(await world.cancel().execute({ actor: ada, commonReplyId: first }));
      if (settled) await world.settle().execute({ tenantId: TEST_TENANT_ID, commonReplyId: first });
      expect((await world.attachments.findById(file)).unwrap().toSnapshot().state).toBe('PENDING');

      const second = expectOk(await sendWith([file])).commonReplyId;
      await runOf(second);

      expect(await prepared(second)).toEqual(tickets.map(() => ['PREPARED', 'SCHEDULED']));
      const copies = world.replies.snapshotOf(second)?.tickets.map((ticket) => ticket.attachmentIds[0]);
      for (const [index, ticketId] of tickets.entries()) {
        const reply = (await world.messages.findByTicket(ticketId)).find((message) => message.heldBy?.commonReplyId === second);
        expect(reply?.attachmentIds).toEqual([copies?.[index]]);
      }
    });
  });

  describe('the write of the undo races the fan-out on the record version', () => {
    /** The repository whose save loses the race `times` times: each time another writer saved the record first. */
    const racing = (times: number) => {
      let lost = 0;
      const saves = { count: 0 };
      const replies = Object.create(world.replies) as typeof world.replies;
      replies.save = async (reply) => {
        saves.count += 1;
        if (lost < times) {
          lost += 1;
          expectOk(await world.replies.save((await world.replies.findById(commonReplyId)).unwrap())); // the fan-out wrote it meanwhile
        }
        return world.replies.save(reply);
      };
      return { replies, saves };
    };

    it('decides again on a fresh read and succeeds, cancelling the fan-out task and scheduling one settling whatever the retries', async () => {
      const { replies, saves } = racing(1);
      const view = expectOk(await world.cancel({ replies }).execute({ actor: ada, commonReplyId }));
      expect(view.status).toBe('CANCELLED');
      expect(saves.count).toBe(2);
      expect(world.replies.snapshotOf(commonReplyId)?.status).toBe('CANCELLED');
      expect(world.scheduler.tasks.filter((task) => task.type === SEND_COMMON_REPLY_TASK).map((task) => task.status)).toEqual(['CANCELLED']);
      expect(world.scheduler.pending().filter((task) => task.type === SETTLE_COMMON_REPLY_TASK)).toHaveLength(1);
    });

    it('answers ConcurrencyError once every attempt lost, and leaves the record as the fan-out wrote it', async () => {
      const { replies, saves } = racing(3);
      expectErr(await world.cancel({ replies }).execute({ actor: ada, commonReplyId }), ConcurrencyError);
      expect(saves.count).toBe(3);
      expect(world.replies.snapshotOf(commonReplyId)?.status).toBe('PREPARING');
    });
  });

  it('is idempotent: an undo again writes nothing, and schedules the settling again only once the first one finished', async () => {
    await run();
    expectOk(await undo());
    const version = world.replies.snapshotOf(commonReplyId)?.version;
    expectOk(await undo());
    expect(world.replies.snapshotOf(commonReplyId)?.version).toBe(version);
    expect(world.scheduler.pending().filter((task) => task.type === SETTLE_COMMON_REPLY_TASK)).toHaveLength(1);
    world.scheduler.complete(settleTaskKeyOf(commonReplyId));
    expectOk(await undo());
    expect(world.scheduler.pending().filter((task) => task.type === SETTLE_COMMON_REPLY_TASK)).toHaveLength(1);
  });

  describe('GetCommonReply', () => {
    it('tells the help desk the progress, each ticket with its result and its reply, and the shared sendAt', async () => {
      const before = expectOk(await world.get().execute({ actor: grace, commonReplyId: commonReplyId.toUpperCase() }));
      expect(before).toMatchObject({ id: commonReplyId, status: 'PREPARING', sendAt: null, authorId: ADA, body: SECRET_BODY, group: { kind: 'RELATED', ticketId: tickets[0] } });
      expect(statuses(before)).toEqual(tickets.map(() => ['PENDING', null]));
      await run();
      const after = expectOk(await world.get().execute({ actor: ada, commonReplyId }));
      expect(after.sendAt).toEqual(new Date(T0.getTime() + 10_000));
      expect(statuses(after)).toEqual(tickets.map(() => ['PREPARED', 'SCHEDULED']));
      expect(after.tickets.map((ticket) => ticket.ticketId)).toEqual(tickets);
    });

    it('tells anybody outside the help desk that it does not exist', async () => {
      for (const actor of [stranger, specialist]) expectErr(await world.get().execute({ actor, commonReplyId }), CommonReplyNotFoundError);
      expectErr(await world.get().execute({ actor: ada, commonReplyId: '00000000-0000-7000-8000-0000000000fe' }), CommonReplyNotFoundError);
    });
  });
});
