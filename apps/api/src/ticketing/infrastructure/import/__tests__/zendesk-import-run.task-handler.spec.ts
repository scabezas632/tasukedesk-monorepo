import { describe, expect, it, vi } from 'vitest';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { PermanentHandlerError } from '../../../../shared/application/permanent-handler-error.js';
import { TaskOutcome } from '../../../../shared/application/scheduled-task-handler.js';
import type { ScheduledTaskRun } from '../../../../shared/application/scheduled-task-handler.js';
import { ZENDESK_IMPORT_RUN_CONCURRENCY, ZENDESK_IMPORT_RUN_RETRY_POLICY, ZENDESK_IMPORT_RUN_TASK, zendeskImportRunTaskOf } from '../../../application/zendesk-import-run-task.js';
import { ZendeskImportRunTaskHandler } from '../zendesk-import-run.task-handler.js';

const RUN = '00000000-0000-7000-8000-0000000000a1';
const taskRun = (overrides: Partial<ScheduledTaskRun> = {}): ScheduledTaskRun => ({ id: 't-1', type: ZENDESK_IMPORT_RUN_TASK, tenantId: TEST_TENANT_ID, payload: { runId: RUN }, attempt: 1, runAt: new Date(), ...overrides });

/** ADR-0079 §4, §9: the scheduler's handler of `ticketing.zendesk-import-run`. */
describe('ZendeskImportRunTaskHandler', () => {
  const engine = () => ({ advance: vi.fn(() => Promise.resolve(TaskOutcome.rescheduled(new Date(0)))), giveUp: vi.fn(() => Promise.resolve()) });

  it('declares its type, its own cap of one run per process and its retry policy', () => {
    const handler = new ZendeskImportRunTaskHandler(engine());
    expect(handler).toMatchObject({ type: ZENDESK_IMPORT_RUN_TASK, concurrency: ZENDESK_IMPORT_RUN_CONCURRENCY, retry: ZENDESK_IMPORT_RUN_RETRY_POLICY });
    expect(ZENDESK_IMPORT_RUN_CONCURRENCY).toBe(1);
  });

  it('advances the run of its payload in its tenant, with the start of a pause streak, and answers what the batch answered', async () => {
    const batch = engine();
    const since = new Date('2026-10-23T11:00:00Z');

    expect(await new ZendeskImportRunTaskHandler(batch).handle(taskRun({ payload: { runId: RUN.toUpperCase() }, deferredSince: since }))).toEqual(TaskOutcome.rescheduled(new Date(0)));

    expect(batch.advance).toHaveBeenCalledWith({ runId: RUN, tenantId: TEST_TENANT_ID, deferredSince: since });
  });

  it('is scheduled with the run id as its payload and dedupe key', () => {
    expect(zendeskImportRunTaskOf(RUN, new Date(0))).toEqual({ type: ZENDESK_IMPORT_RUN_TASK, payload: { runId: RUN }, runAt: new Date(0), dedupeKey: `${ZENDESK_IMPORT_RUN_TASK}:${RUN}` });
  });

  it.each([
    ['no run id', {}],
    ['a run id that is not one', { runId: 'jane@acme.example.com' }],
    ['something more than the run id', { runId: RUN, mapping: {} }],
  ])('fails for good a payload with %s, without echoing it', async (_label, payload) => {
    const failure = await new ZendeskImportRunTaskHandler(engine()).handle(taskRun({ payload })).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(PermanentHandlerError);
    expect(String((failure as Error).message)).not.toContain('jane');
  });

  it('lets a fault go to the retry policy, and fails the run once the last attempt faulted', async () => {
    const batch = engine();
    batch.advance.mockRejectedValue(new Error('database down'));
    const handler = new ZendeskImportRunTaskHandler(batch);

    await expect(handler.handle(taskRun({ attempt: 1 }))).rejects.toThrow('database down');
    expect(batch.giveUp).not.toHaveBeenCalled();

    expect(await handler.handle(taskRun({ attempt: ZENDESK_IMPORT_RUN_RETRY_POLICY.maxAttempts }))).toEqual(TaskOutcome.completed());
    expect(batch.giveUp).toHaveBeenCalledWith({ runId: RUN, tenantId: TEST_TENANT_ID });
  });

  it('lets the last fault go to the runner when even failing the run faults', async () => {
    const batch = engine();
    batch.advance.mockRejectedValue(new Error('database down'));
    batch.giveUp.mockRejectedValue(new Error('still down'));

    await expect(new ZendeskImportRunTaskHandler(batch).handle(taskRun({ attempt: ZENDESK_IMPORT_RUN_RETRY_POLICY.maxAttempts }))).rejects.toThrow('database down');
  });
});
