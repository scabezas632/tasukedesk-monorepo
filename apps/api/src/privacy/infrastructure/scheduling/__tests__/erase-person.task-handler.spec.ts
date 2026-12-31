import { describe, expect, it } from 'vitest';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { PermanentHandlerError } from '../../../../shared/application/permanent-handler-error.js';
import type { ScheduledTaskRun } from '../../../../shared/application/scheduled-task-handler.js';
import { ERASE_PERSON_TASK } from '../../../application/erasure-running.js';
import type { RunErasureCommand } from '../../../application/erasure-running.js';
import { ErasePersonTaskHandler } from '../erase-person.task-handler.js';

const [TASK, REQUEST] = ['019a0000-0000-7000-8000-0000000000d1', '019a0000-0000-7000-8000-0000000000b1'];
const START = '2027-03-11T15:00:00.000Z';

describe('ErasePersonTaskHandler (privacy.erase-person, ADR-0191 §4)', () => {
  const asked: RunErasureCommand[] = [];
  const handler = new ErasePersonTaskHandler({ execute: (command) => Promise.resolve(void asked.push(command)) });
  const run = (payload: Record<string, unknown>, attempt = 1): ScheduledTaskRun => ({ id: TASK, type: ERASE_PERSON_TASK, tenantId: TEST_TENANT_ID, payload, attempt, runAt: new Date(START) });

  it('erases in the organization of the task, and says which attempt is the last', async () => {
    for (const attempt of [1, 3, 4]) expect(await handler.handle(run({ requestId: REQUEST, startsAt: START }, attempt))).toEqual({ kind: 'COMPLETED' });
    const command = { tenantId: TEST_TENANT_ID, taskId: TASK, requestId: REQUEST, startsAt: new Date(START) };
    expect(asked).toEqual([false, false, true].map((lastAttempt) => ({ ...command, lastAttempt })));
  });

  it('leaves what fails to the scheduler, which tries it again', async () => {
    const failing = new ErasePersonTaskHandler({ execute: () => Promise.reject(new Error('The store is away')) });
    await expect(failing.handle(run({ requestId: REQUEST, startsAt: START }))).rejects.toThrow('The store is away');
  });

  it.each([
    ['no request', { startsAt: START }],
    ['no start', { requestId: REQUEST, startsAt: 'soon' }],
    ['something else', { requestId: REQUEST, startsAt: START, email: 'x' }],
  ])('fails for good a payload with %s', async (_, payload) => {
    await expect(handler.handle(run(payload))).rejects.toBeInstanceOf(PermanentHandlerError);
  });
});
