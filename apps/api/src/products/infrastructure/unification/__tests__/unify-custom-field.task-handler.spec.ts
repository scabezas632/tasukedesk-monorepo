import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { PermanentHandlerError } from '../../../../shared/application/permanent-handler-error.js';
import type { ScheduledTaskRun } from '../../../../shared/application/scheduled-task-handler.js';
import { ScheduledTaskHandlerRegistry } from '../../../../shared/infrastructure/scheduling/scheduled-task-handler-registry.js';
import type { RunCustomFieldUnification, UnificationRunOutcome } from '../../../application/custom-field-unification-run.js';
import { UNIFY_CUSTOM_FIELD_TASK } from '../../../application/custom-field-unification-run.js';
import { UnifyCustomFieldTaskHandler } from '../unify-custom-field.task-handler.js';

const UNIFICATION = '00000000-0000-7000-8000-00000000c0f1';
const clock = new FakeClock(new Date('2026-11-24T10:00:00.000Z'));
const runOf = (payload: Record<string, unknown>): ScheduledTaskRun => ({ id: 'task-1', type: UNIFY_CUSTOM_FIELD_TASK, tenantId: TEST_TENANT_ID, payload, attempt: 1, runAt: clock.now() });
const handlerAnswering = (outcome: UnificationRunOutcome | Error) => {
  const calls: unknown[] = [];
  const run = { execute: (command: unknown) => (calls.push(command), outcome instanceof Error ? Promise.reject(outcome) : Promise.resolve(outcome)) } as unknown as RunCustomFieldUnification;
  return { handler: new UnifyCustomFieldTaskHandler(run, clock), calls };
};

describe('UnifyCustomFieldTaskHandler (ADR-0120 §5 «Unificar»)', () => {
  it('runs the unification of the task in its tenant and runs again at once while work remains', async () => {
    const { handler, calls } = handlerAnswering('MORE');
    expect(await handler.handle(runOf({ unificationId: UNIFICATION.toUpperCase() }))).toEqual({ kind: 'RESCHEDULED', runAt: clock.now() });
    expect(calls).toEqual([{ tenantId: TEST_TENANT_ID, unificationId: UNIFICATION }]);
  });

  it.each(['DONE', 'GONE'] as const)('completes when the run answers %s', async (outcome) => {
    expect(await handlerAnswering(outcome).handler.handle(runOf({ unificationId: UNIFICATION }))).toEqual({ kind: 'COMPLETED' });
  });

  it('lets a failure of the run reach the scheduler, which retries it with the policy of the type', async () => {
    const { handler } = handlerAnswering(new Error('store down'));
    await expect(handler.handle(runOf({ unificationId: UNIFICATION }))).rejects.toThrow('store down');
    expect(handler.retry.maxAttempts).toBeGreaterThan(4);
  });

  it.each([[{}], [{ unificationId: 'x' }], [{ unificationId: UNIFICATION, productId: UNIFICATION }]])('fails for good a payload this code never schedules: %j', async (payload) => {
    await expect(handlerAnswering('DONE').handler.handle(runOf(payload))).rejects.toBeInstanceOf(PermanentHandlerError);
  });

  it('is a valid registration: its type, its retry policy and one run at a time in a runner', () => {
    const { handler } = handlerAnswering('DONE');
    new ScheduledTaskHandlerRegistry().register(handler);
    expect(handler.type).toBe('products.unify-custom-field');
    expect(handler.concurrency).toBe(1);
  });
});
