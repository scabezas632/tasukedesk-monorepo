import { describe, expect, it } from 'vitest';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { PermanentHandlerError } from '../../../../shared/application/permanent-handler-error.js';
import type { ScheduledTaskRun } from '../../../../shared/application/scheduled-task-handler.js';
import { DELETE_DATA_FILE_TASK, PREPARE_DATA_FILE_TASK } from '../../../application/data-file-tasks.js';
import { DeleteDataFileTaskHandler, PrepareDataFileTaskHandler } from '../data-file.task-handlers.js';

const [TASK, REQUEST, FILE] = ['019a0000-0000-7000-8000-0000000000d1', '019a0000-0000-7000-8000-0000000000b1', '019a0000-0000-7000-8000-0000000000e1'];
const run = (type: string, payload: Record<string, unknown>, attempt = 1): ScheduledTaskRun => ({ id: TASK, type, tenantId: TEST_TENANT_ID, payload, attempt, runAt: new Date('2027-03-10T15:00:00.000Z') });

describe('the tasks of the file of a person (ADR-0191 §3)', () => {
  const asked: unknown[] = [];
  const execute = (command: unknown) => Promise.resolve(void asked.push(command));
  const handlers = [new PrepareDataFileTaskHandler({ execute }), new DeleteDataFileTaskHandler({ execute })] as const;
  const command = { tenantId: TEST_TENANT_ID, requestId: REQUEST, fileId: FILE };

  it('prepares it in the organization of the task, one at a time, and says which attempt is the last', async () => {
    const [prepare] = handlers;
    expect([prepare.type, prepare.concurrency]).toEqual([PREPARE_DATA_FILE_TASK, 1]);
    asked.length = 0;
    for (const attempt of [1, prepare.retry.maxAttempts]) expect(await prepare.handle(run(prepare.type, { requestId: REQUEST, fileId: FILE }, attempt))).toEqual({ kind: 'COMPLETED' });
    expect(asked).toEqual([{ ...command, attempt: 1, lastAttempt: false }, { ...command, attempt: 4, lastAttempt: true }]);
  });

  it('deletes it in the organization of the task', async () => {
    const [, remove] = handlers;
    expect(remove.type).toBe(DELETE_DATA_FILE_TASK);
    asked.length = 0;
    expect(await remove.handle(run(remove.type, { requestId: REQUEST, fileId: FILE }))).toEqual({ kind: 'COMPLETED' });
    expect(asked).toEqual([command]);
  });

  it('leaves what fails to the scheduler, which tries it again', async () => {
    const failing = { execute: () => Promise.reject(new Error('The store is away')) };
    for (const handler of [new PrepareDataFileTaskHandler(failing), new DeleteDataFileTaskHandler(failing)]) await expect(handler.handle(run(handler.type, { requestId: REQUEST, fileId: FILE }))).rejects.toThrow('The store is away');
  });

  it.each([
    ['no request', { fileId: FILE }],
    ['no file', { requestId: REQUEST, fileId: 'x' }],
    ['something else', { requestId: REQUEST, fileId: FILE, email: 'x' }],
  ])('fails for good a payload with %s', async (_, payload) => {
    for (const handler of handlers) await expect(handler.handle(run(handler.type, payload))).rejects.toBeInstanceOf(PermanentHandlerError);
  });
});
