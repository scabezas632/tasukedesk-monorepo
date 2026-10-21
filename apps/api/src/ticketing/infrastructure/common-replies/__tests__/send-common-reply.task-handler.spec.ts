import { describe, expect, it } from 'vitest';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { PermanentHandlerError } from '../../../../shared/application/permanent-handler-error.js';
import { SEND_COMMON_REPLY_TASK } from '../../../application/common-reply-task.js';
import { SEND_COMMON_REPLY_RETRY_POLICY } from '../../../application/run-common-reply.js';
import { SendCommonReplyTaskHandler } from '../send-common-reply.task-handler.js';

const RECORD = '00000000-0000-7000-8000-0000000000f9';
const T0 = new Date('2026-10-21T12:00:00.000Z');

describe('SendCommonReplyTaskHandler', () => {
  const calls: Array<{ commonReplyId: string; closing: boolean }> = [];
  const handler = new SendCommonReplyTaskHandler({ execute: (command) => Promise.resolve(void calls.push({ commonReplyId: command.commonReplyId, closing: command.closing })) });
  const taskRun = (payload: Record<string, unknown>, attempt = 1) => ({ id: 't', type: SEND_COMMON_REPLY_TASK, tenantId: TEST_TENANT_ID, payload, attempt, runAt: T0 });

  it('runs the fan-out of the record, the last allowed run being the closing one', async () => {
    await handler.handle(taskRun({ commonReplyId: RECORD.toUpperCase() }));
    await handler.handle(taskRun({ commonReplyId: RECORD }, SEND_COMMON_REPLY_RETRY_POLICY.maxAttempts));
    expect(calls).toEqual([
      { commonReplyId: RECORD, closing: false },
      { commonReplyId: RECORD, closing: true },
    ]);
    expect(handler.retry).toBe(SEND_COMMON_REPLY_RETRY_POLICY);
    expect(SEND_COMMON_REPLY_RETRY_POLICY.maxAttempts).toBe(4);
  });

  it.each([{}, { commonReplyId: 'IBU-1042' }, { commonReplyId: RECORD, body: 'x' }])('fails for good a payload it never schedules: %o', async (payload) => {
    await expect(handler.handle(taskRun(payload))).rejects.toBeInstanceOf(PermanentHandlerError);
  });
});
