import { describe, expect, it, vi } from 'vitest';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { PermanentHandlerError } from '../../../../shared/application/permanent-handler-error.js';
import type { ScheduledTaskRun } from '../../../../shared/application/scheduled-task-handler.js';
import { TaskOutcome } from '../../../../shared/application/scheduled-task-handler.js';
import { SCAN_HELD_ATTACHMENTS_TASK } from '../../../application/scan-held-attachments.js';
import type { ScanHeldAttachments } from '../../../application/scan-held-attachments.js';
import { ScanHeldAttachmentsTaskHandler } from '../scan-held-attachments.task-handler.js';

const NOW = new Date('2027-01-01T12:00:00.000Z');
const runOf = (over: Partial<ScheduledTaskRun> = {}): ScheduledTaskRun => ({ id: 'task-1', type: SCAN_HELD_ATTACHMENTS_TASK, tenantId: TEST_TENANT_ID, payload: {}, attempt: 1, runAt: NOW, ...over });

describe('ScanHeldAttachmentsTaskHandler (ADR-0193 §3)', () => {
  const handlerOf = () => {
    const execute = vi.fn(() => Promise.resolve(TaskOutcome.completed()));
    return { handler: new ScanHeldAttachmentsTaskHandler({ execute } as unknown as ScanHeldAttachments), execute };
  };

  it('scans in the organization of the task, one run at a time, telling it since when it waits', async () => {
    const { handler, execute } = handlerOf();
    expect([handler.type, handler.concurrency]).toEqual(['ticketing.scan-held-attachments', 1]);
    await handler.handle(runOf());
    await handler.handle(runOf({ deferredSince: NOW }));
    expect(execute.mock.calls).toEqual([[TEST_TENANT_ID, undefined], [TEST_TENANT_ID, NOW]]);
  });

  it('refuses for good a payload it never schedules', async () => {
    const { handler, execute } = handlerOf();
    await expect(handler.handle(runOf({ payload: { attachmentId: 'x' } }))).rejects.toBeInstanceOf(PermanentHandlerError);
    expect(execute).not.toHaveBeenCalled();
  });
});
