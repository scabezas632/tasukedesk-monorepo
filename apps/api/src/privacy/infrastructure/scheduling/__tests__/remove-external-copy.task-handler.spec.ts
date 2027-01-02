import { describe, expect, it } from 'vitest';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { PermanentHandlerError } from '../../../../shared/application/permanent-handler-error.js';
import type { ScheduledTaskRun } from '../../../../shared/application/scheduled-task-handler.js';
import { REMOVE_EXTERNAL_COPY_TASK } from '../../../application/external-copies-removing.js';
import type { RemovalContinuing, RemoveExternalCopyCommand } from '../../../application/external-copies-removing.js';
import { RemoveExternalCopyTaskHandler } from '../remove-external-copy.task-handler.js';

const [TASK, REMOVAL] = ['019a0000-0000-7000-8000-0000000000d1', '019a0000-0000-7000-8000-0000000000c1'];
const LATER = new Date('2027-03-10T15:05:00.000Z');

describe('RemoveExternalCopyTaskHandler (privacy.remove-external-copy, ADR-0191 §7)', () => {
  const asked: RemoveExternalCopyCommand[] = [];
  const handlerOf = (next?: RemovalContinuing) => new RemoveExternalCopyTaskHandler({ execute: (command) => (asked.push(command), Promise.resolve(next)) });
  const run = (payload: Record<string, unknown>, more: Partial<ScheduledTaskRun> = {}): ScheduledTaskRun => ({ id: TASK, type: REMOVE_EXTERNAL_COPY_TASK, tenantId: TEST_TENANT_ID, payload, attempt: 1, runAt: new Date('2027-03-10T15:00:00.000Z'), ...more });

  it('removes that copy in the organization of the task, and says which attempt is the last of almost a day', async () => {
    const handler = handlerOf();
    for (const attempt of [1, 7, 8, 9]) expect(await handler.handle(run({ removalId: REMOVAL, round: 2 }, { attempt }))).toEqual({ kind: 'COMPLETED' });
    expect(asked.splice(0)).toEqual([false, false, true, true].map((lastAttempt) => ({ tenantId: TEST_TENANT_ID, removalId: REMOVAL, round: 2, lastAttempt, waitingSince: undefined })));
    expect(handler.retry.delaysMs).toHaveLength(7);
    expect(handler.retry.delaysMs.reduce((sum, ms) => sum + ms, 0) / 3_600_000).toBeGreaterThan(20);
    expect(handler.retry.maxAttempts).toBeGreaterThan(8); // a runner that dies in the last one leaves others to write down how it ended
  });

  it('waits until the service says, and the next time it goes on from where it was and knows since when it waits', async () => {
    const position = { at: 'page-2', known: ['a'] };
    const since = new Date('2027-03-10T15:00:01.000Z');
    const payload = { removalId: REMOVAL, round: 1, since: since.toISOString(), position };
    expect(await handlerOf({ at: LATER, since, position }).handle(run({ removalId: REMOVAL, round: 1 }))).toEqual({ kind: 'RESCHEDULED', runAt: LATER, payload });
    expect(await handlerOf({ at: LATER, since }).handle(run(payload))).toEqual({ kind: 'RESCHEDULED', runAt: LATER, payload: { removalId: REMOVAL, round: 1, since: payload.since } });
    expect(asked.splice(0)).toMatchObject([{ waitingSince: undefined, position: undefined }, { waitingSince: new Date(payload.since), position }]);
  });

  it('leaves what fails to the scheduler, which tries it again', async () => {
    const failing = new RemoveExternalCopyTaskHandler({ execute: () => Promise.reject(new Error('The service is away')) });
    await expect(failing.handle(run({ removalId: REMOVAL, round: 1 }))).rejects.toThrow('The service is away');
  });

  it.each([
    ['no copy', { round: 1 }],
    ['a copy that is not an id', { removalId: 'x', round: 1 }],
    ['no round', { removalId: REMOVAL, round: '1' }],
    ['something else', { removalId: REMOVAL, round: 1, email: 'x' }],
    ['a position nobody wrote', { removalId: REMOVAL, round: 1, since: LATER.toISOString(), position: { at: 2 } }],
    ['a wait without its date', { removalId: REMOVAL, round: 1, since: 'x' }],
  ])('fails for good a payload with %s', async (_, payload) => {
    await expect(handlerOf().handle(run(payload))).rejects.toBeInstanceOf(PermanentHandlerError);
  });
});
