import { describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { expectOk } from '../../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { PermanentHandlerError } from '../../../../shared/application/permanent-handler-error.js';
import type { SettleCommonReply } from '../../../application/settle-common-reply.js';
import { SETTLE_COMMON_REPLY_TASK } from '../../../application/common-reply-task.js';
import { ada, ADA, CommonReplyWorld, SECRET_BODY } from '../../../application/__tests__/common-reply.world.js';
import { SETTLE_BACKSTOP_MS, SETTLE_RECHECK_MS, SettleCommonReplyTaskHandler } from '../settle-common-reply.task-handler.js';

const RECORD = '00000000-0000-7000-8000-0000000000f9';
const T0 = new Date('2026-10-21T12:00:00.000Z');
const system = { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'reply-delivery' } as const;

describe('SettleCommonReplyTaskHandler', () => {
  const clock = new FakeClock(T0);
  const taskRun = (payload: Record<string, unknown>, deferredSince?: Date) => ({ id: 't', type: SETTLE_COMMON_REPLY_TASK, tenantId: TEST_TENANT_ID, payload, attempt: 1, runAt: clock.now(), ...(deferredSince === undefined ? {} : { deferredSince }) });
  const handler = (settle: Pick<SettleCommonReply, 'execute'>, logger = new FakeAppLogger()) => new SettleCommonReplyTaskHandler(settle, clock, logger);
  const answering = (unsettled: number, calls: string[] = []) => ({ execute: (command: { commonReplyId: string }) => (calls.push(command.commonReplyId), Promise.resolve({ unsettled })) });

  it('settles the record and completes once nothing is left', async () => {
    const calls: string[] = [];
    expect(await handler(answering(0, calls)).handle(taskRun({ commonReplyId: RECORD.toUpperCase() }))).toEqual({ kind: 'COMPLETED' });
    expect(calls).toEqual([RECORD]);
  });

  it('looks again later, spending no attempt, while a reply is still being sent', async () => {
    expect(await handler(answering(1)).handle(taskRun({ commonReplyId: RECORD }))).toEqual({ kind: 'DEFERRED', until: new Date(clock.now().getTime() + SETTLE_RECHECK_MS) });
    const within = new Date(clock.now().getTime() - SETTLE_BACKSTOP_MS + 1);
    expect((await handler(answering(1)).handle(taskRun({ commonReplyId: RECORD }, within))).kind).toBe('DEFERRED');
  });

  it('stops past the worst-case life of a delivery, leaving a reply that never resolved as it is and saying so (ids only)', async () => {
    const logger = new FakeAppLogger();
    const since = new Date(clock.now().getTime() - SETTLE_BACKSTOP_MS);
    expect(await handler(answering(1), logger).handle(taskRun({ commonReplyId: RECORD }, since))).toEqual({ kind: 'COMPLETED' });
    expect(logger.warnings.map((line) => [line.event, line.fields])).toEqual([['common_reply_settle_stopped', { commonReplyId: RECORD, unsettled: 1 }]]);
  });

  it('settles, as a backstop, a reply whose delivery ended without scheduling the settling (its task died before the end)', async () => {
    const world = new CommonReplyWorld();
    const tickets = [await world.ticket(), await world.ticket()];
    await world.relate(tickets[0] as string, tickets[1] as string);
    const { commonReplyId } = expectOk(await world.send().execute({ actor: ada, bodyFormat: 'MARKDOWN', group: { kind: 'RELATED', ticketId: tickets[0] as string }, ticketIds: tickets, body: SECRET_BODY }));
    await world.run().execute({ tenantId: TEST_TENANT_ID, commonReplyId, closing: false });
    const replyOf = async (ticketId: string) => (await world.messages.findByTicket(ticketId)).find((message) => message.deliveryStatus !== undefined)!;
    const leaving = await replyOf(tickets[0] as string);
    expectOk(leaving.startSending());
    expectOk(await world.messages.save(leaving));
    const record = (await world.replies.findById(commonReplyId)).unwrap();
    expectOk(record.cancel(ADA, world.clock.now()));
    expectOk(await world.replies.save(record));

    const settling = handler(world.settle());
    expect((await settling.handle(taskRun({ commonReplyId }))).kind).toBe('DEFERRED');
    const ended = await replyOf(tickets[0] as string);
    expectOk(ended.markFailed('RETRIES_EXHAUSTED', world.contexts.create({ actor: system }))); // its delivery gave up, outside endDelivery
    expectOk(await world.messages.save(ended));
    expect(await settling.handle(taskRun({ commonReplyId }, clock.now()))).toEqual({ kind: 'COMPLETED' });
    expect(world.replies.snapshotOf(commonReplyId)?.tickets.map((ticket) => ticket.result.status)).toEqual(['FAILED', 'CANCELLED']);
  });

  it.each([{}, { commonReplyId: 'IBU-1042' }, { commonReplyId: RECORD, body: 'x' }])('fails for good a payload it never schedules: %o', async (payload) => {
    await expect(handler(answering(0)).handle(taskRun(payload))).rejects.toBeInstanceOf(PermanentHandlerError);
  });
});
