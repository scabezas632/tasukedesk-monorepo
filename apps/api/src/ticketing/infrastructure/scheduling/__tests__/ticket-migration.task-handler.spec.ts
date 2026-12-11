import { describe, expect, it, vi } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { PermanentHandlerError } from '../../../../shared/application/permanent-handler-error.js';
import type { ScheduledTaskRun } from '../../../../shared/application/scheduled-task-handler.js';
import { TicketMigrationTaskHandler } from '../ticket-migration.task-handler.js';

const MIGRATION = '00000000-0000-7000-8000-0000000000a9';
const clock = new FakeClock(new Date('2026-12-11T12:00:00.000Z'));
const runOf = (payload: Record<string, unknown>): ScheduledTaskRun => ({ id: 't-1', type: 'ticketing.migrate-tickets', tenantId: TEST_TENANT_ID, payload, attempt: 1, runAt: clock.now() });

describe('TicketMigrationTaskHandler (ADR-0142 §5)', () => {
  it('runs the pass of its payload in the tenant of the task, and ends the task when the pass is complete', async () => {
    const execute = vi.fn().mockResolvedValue({ complete: true });
    expect(await new TicketMigrationTaskHandler({ execute }, clock).handle(runOf({ migrationId: MIGRATION.toUpperCase() }))).toEqual({ kind: 'COMPLETED' });
    expect(execute).toHaveBeenCalledWith({ tenantId: TEST_TENANT_ID, migrationId: MIGRATION });
  });

  it('runs again at once when the pass stopped at its page budget', async () => {
    const handler = new TicketMigrationTaskHandler({ execute: vi.fn().mockResolvedValue({ complete: false }) }, clock);
    expect(await handler.handle(runOf({ migrationId: MIGRATION }))).toEqual({ kind: 'RESCHEDULED', runAt: clock.now() });
  });

  it('lets a fault through, for the retry policy', async () => {
    const handler = new TicketMigrationTaskHandler({ execute: vi.fn().mockRejectedValue(new Error('down')) }, clock);
    await expect(handler.handle(runOf({ migrationId: MIGRATION }))).rejects.toThrow('down');
  });

  it.each([[{}], [{ migrationId: 'not-an-id' }], [{ migrationId: MIGRATION, extra: 1 }], [{ migrationId: 7 }]])('fails for good on a payload this code never schedules (%j)', async (payload) => {
    const execute = vi.fn();
    await expect(new TicketMigrationTaskHandler({ execute }, clock).handle(runOf(payload))).rejects.toBeInstanceOf(PermanentHandlerError);
    expect(execute).not.toHaveBeenCalled();
  });
});
