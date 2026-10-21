import { beforeEach, describe, expect, it } from 'vitest';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { Err } from '../../../shared/kernel/result.js';
import { CommonReplyCancelNotAllowedError, CommonReplyNotFoundError, ReplyCancelNotAllowedError } from '../../domain/ticketing.errors.js';
import { SEND_COMMON_REPLY_TASK } from '../common-reply-task.js';
import type { CancelReplyDelivery } from '../cancel-reply-delivery.js';
import { DELIVER_REPLY_TASK } from '../reply-delivery-task.js';
import type { ReplyToCustomer } from '../reply-to-customer.js';
import { ada, ADA, CommonReplyWorld, grace, SECRET_BODY, specialist, stranger, T0 } from './common-reply.world.js';

/** ADR-0076 §5: one undo for the whole common reply, its author's only; a reply that already left is reported, never taken back. */
describe('CancelCommonReply and GetCommonReply', () => {
  let world: CommonReplyWorld;
  let tickets: string[];
  let commonReplyId: string;

  beforeEach(async () => {
    world = new CommonReplyWorld();
    tickets = [await world.ticket(), await world.ticket(), await world.ticket()];
    await world.relate(tickets[0] as string, ...tickets.slice(1));
    ({ commonReplyId } = expectOk(await world.send().execute({ actor: ada, group: { kind: 'RELATED', ticketId: tickets[0] as string }, ticketIds: tickets, body: SECRET_BODY })));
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

  it('once released and before sendAt: one undo cancels every reply and its delivery, and nothing leaves', async () => {
    await run();
    expect(deliveries()).toHaveLength(3);
    const view = expectOk(await undo());
    expect(statuses(view)).toEqual(tickets.map(() => ['CANCELLED', 'CANCELLED']));
    expect(deliveries()).toEqual([]);
    expect(world.messages.outbox.filter((event) => event.type === 'ticketing.reply-cancelled')).toHaveLength(3);
    expect(world.messages.outbox.filter((event) => event.type === 'ticketing.reply-cancelled').every((event) => event.correlationId === commonReplyId)).toBe(true);
  });

  it('while preparing: cancels the held replies and the pending tickets, and a run afterwards writes nothing more', async () => {
    const inner = world.replyToCustomer();
    let calls = 0;
    await expect(run({ execute: (command) => ((calls += 1), calls === 2 ? Promise.reject(new Error('mongo went away')) : inner.execute(command)) })).rejects.toThrow();
    expect(deliveries().map((task) => task.runAt)).toEqual([new Date(T0.getTime() + 3_600_000)]); // held
    const view = expectOk(await undo());
    expect(statuses(view)).toEqual([
      ['CANCELLED', 'CANCELLED'],
      ['CANCELLED', null],
      ['CANCELLED', null],
    ]);
    await run();
    expect(world.messages.outbox.filter((event) => event.type === 'ticketing.reply-scheduled')).toHaveLength(1);
    expect(deliveries()).toEqual([]);
  });

  it('reports SENT a reply that had already left (an e-mail is not taken back) and cancels the others', async () => {
    await run();
    const left = (await replyOf(tickets[1] as string))!;
    expectOk(left.startSending());
    expectOk(left.markDelivered(world.contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'reply-delivery' } })));
    expectOk(await world.messages.save(left));
    const view = expectOk(await undo());
    expect(statuses(view)).toEqual([
      ['CANCELLED', 'CANCELLED'],
      ['SENT', 'SENT'],
      ['CANCELLED', 'CANCELLED'],
    ]);
  });

  it('records CANCELLED a reply its author had already undone on its ticket', async () => {
    await run();
    const first = (await replyOf(tickets[0] as string))!;
    expectOk(await world.cancelReplyDelivery().execute({ actor: ada, ticketId: tickets[0] as string, messageId: first.id }));
    expect(statuses(expectOk(await undo()))[0]).toEqual(['CANCELLED', 'CANCELLED']);
  });

  it('is idempotent, and an undo again settles what an earlier one could not decide', async () => {
    await run();
    const real = world.cancelReplyDelivery();
    let refuseFirst = true;
    const flaky: Pick<CancelReplyDelivery, 'execute'> = {
      execute: (command) => (refuseFirst ? ((refuseFirst = false), Promise.resolve(Err(new ReplyCancelNotAllowedError()))) : real.execute(command)),
    };
    const first = expectOk(await world.cancel(flaky).execute({ actor: ada, commonReplyId }));
    expect(statuses(first)).toEqual([
      ['PREPARED', 'SCHEDULED'],
      ['CANCELLED', 'CANCELLED'],
      ['CANCELLED', 'CANCELLED'],
    ]);
    expect(world.logger.warnings.map((line) => line.fields)).toEqual([{ commonReplyId, messageId: first.tickets[0]?.messageId, code: 'REPLY_CANCEL_NOT_ALLOWED' }]);
    const again = expectOk(await undo());
    expect(statuses(again)).toEqual(tickets.map(() => ['CANCELLED', 'CANCELLED']));
    const events = world.messages.outbox.length;
    expect(statuses(expectOk(await undo()))).toEqual(statuses(again));
    expect(world.messages.outbox).toHaveLength(events);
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
