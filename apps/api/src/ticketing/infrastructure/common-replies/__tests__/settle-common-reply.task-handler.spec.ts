import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { PermanentHandlerError } from '../../../../shared/application/permanent-handler-error.js';
import { SETTLE_COMMON_REPLY_TASK } from '../../../application/common-reply-task.js';
import { SETTLE_AGAIN_AFTER_MS, SettleCommonReplyTaskHandler } from '../settle-common-reply.task-handler.js';

const RECORD = '00000000-0000-7000-8000-0000000000f9';
const T0 = new Date('2026-10-21T12:00:00.000Z');

describe('SettleCommonReplyTaskHandler', () => {
  const clock = new FakeClock(T0);
  const taskRun = (payload: Record<string, unknown>) => ({ id: 't', type: SETTLE_COMMON_REPLY_TASK, tenantId: TEST_TENANT_ID, payload, attempt: 1, runAt: T0 });
  const handlerAnswering = (unsettled: number, calls: string[] = []) =>
    new SettleCommonReplyTaskHandler({ execute: (command) => (calls.push(command.commonReplyId), Promise.resolve({ unsettled })) }, clock);

  it('settles the record and completes once nothing is left', async () => {
    const calls: string[] = [];
    expect(await handlerAnswering(0, calls).handle(taskRun({ commonReplyId: RECORD.toUpperCase() }))).toEqual({ kind: 'COMPLETED' });
    expect(calls).toEqual([RECORD]);
  });

  it('pauses, spending no attempt, while a reply is still being sent', async () => {
    expect(await handlerAnswering(1).handle(taskRun({ commonReplyId: RECORD }))).toEqual({ kind: 'DEFERRED', until: new Date(T0.getTime() + SETTLE_AGAIN_AFTER_MS) });
  });

  it.each([{}, { commonReplyId: 'IBU-1042' }, { commonReplyId: RECORD, body: 'x' }])('fails for good a payload it never schedules: %o', async (payload) => {
    await expect(handlerAnswering(0).handle(taskRun(payload))).rejects.toBeInstanceOf(PermanentHandlerError);
  });
});
