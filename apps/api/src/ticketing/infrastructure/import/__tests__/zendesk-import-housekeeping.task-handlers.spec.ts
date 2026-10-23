import { describe, expect, it } from 'vitest';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { PermanentHandlerError } from '../../../../shared/application/permanent-handler-error.js';
import type { ScheduledTaskRun } from '../../../../shared/application/scheduled-task-handler.js';
import { ZENDESK_IMPORT_CLEANUP_EVERY_MS, ZENDESK_IMPORT_CLEANUP_TASK, ZENDESK_IMPORT_SWEEP_TASK } from '../../../application/zendesk-import-housekeeping.js';
import type { ZendeskImportCleanupOutcome, ZendeskImportSweepOutcome } from '../../../application/zendesk-import-housekeeping.js';
import { ZendeskImportCleanupTaskHandler, ZendeskImportSweepTaskHandler } from '../zendesk-import-housekeeping.task-handlers.js';

const NOW = new Date('2026-10-23T12:00:00.000Z');
const runOf = (type: string, payload: Record<string, unknown> = {}): ScheduledTaskRun => ({ id: 't-1', type, tenantId: TEST_TENANT_ID, payload, attempt: 1, runAt: NOW });

/** ADR-0079 §4, §7: the scheduler's handlers of the housekeeping of the import, in the organization of each task. */
describe('the housekeeping task handlers of the Zendesk import', () => {
  it.each<[ZendeskImportSweepOutcome, unknown]>([
    [{ kind: 'IDLE' }, { kind: 'COMPLETED' }],
    [{ kind: 'WATCHING', next: new Date(NOW.getTime() + 60_000) }, { kind: 'RESCHEDULED', runAt: new Date(NOW.getTime() + 60_000) }],
  ])('sweeps the organization of the task and stops or comes back: %o', async (outcome, expected) => {
    const seen: string[] = [];
    const handler = new ZendeskImportSweepTaskHandler({ execute: ({ tenantId }) => (seen.push(tenantId), Promise.resolve(outcome)) });

    expect(handler.type).toBe(ZENDESK_IMPORT_SWEEP_TASK);
    expect(await handler.handle(runOf(ZENDESK_IMPORT_SWEEP_TASK))).toEqual(expected);
    expect(seen).toEqual([TEST_TENANT_ID]);
  });

  it.each([
    [{ deleted: 500, more: true, itemsLeft: true }, { kind: 'RESCHEDULED', runAt: NOW }],
    [{ deleted: 3, more: false, itemsLeft: true }, { kind: 'RESCHEDULED', runAt: new Date(NOW.getTime() + ZENDESK_IMPORT_CLEANUP_EVERY_MS) }],
    [{ deleted: 3, more: false, itemsLeft: false }, { kind: 'COMPLETED' }],
  ] as Array<[ZendeskImportCleanupOutcome, unknown]>)('cleans up and comes back at once, the next day, or not at all: %o', async (outcome, expected) => {
    const handler = new ZendeskImportCleanupTaskHandler({ execute: () => Promise.resolve(outcome) }, { now: () => NOW });

    expect(handler.type).toBe(ZENDESK_IMPORT_CLEANUP_TASK);
    expect(await handler.handle(runOf(ZENDESK_IMPORT_CLEANUP_TASK))).toEqual(expected);
  });

  it('fails for good a task with a payload it never schedules', async () => {
    await expect(new ZendeskImportSweepTaskHandler({ execute: () => Promise.resolve({ kind: 'IDLE' }) }).handle(runOf(ZENDESK_IMPORT_SWEEP_TASK, { runId: 'x' }))).rejects.toBeInstanceOf(PermanentHandlerError);
    await expect(new ZendeskImportCleanupTaskHandler({ execute: () => Promise.reject(new Error('unused')) }, { now: () => NOW }).handle(runOf(ZENDESK_IMPORT_CLEANUP_TASK, { a: 1 }))).rejects.toBeInstanceOf(PermanentHandlerError);
  });
});
