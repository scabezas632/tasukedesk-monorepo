import { describe, expect, it } from 'vitest';
import { PermanentHandlerError } from '../../../../shared/application/permanent-handler-error.js';
import type { ScheduledTaskRun } from '../../../../shared/application/scheduled-task-handler.js';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { NoteSlaNotice, NoteSlaNoticeCommand } from '../../../application/note-sla-notice.js';
import { SLA_NOTICE_TASK } from '../../../application/sla-notice-tasks.js';
import type { SlaNoticeOutcome } from '../../../domain/ticket.js';
import { SlaNoticeTaskHandler } from '../sla-notice.task-handler.js';

const TICKET = '00000000-0000-7000-8000-0000000000a1';

class StubNote {
  readonly commands: NoteSlaNoticeCommand[] = [];
  constructor(private readonly outcome: SlaNoticeOutcome) {}
  execute(command: NoteSlaNoticeCommand): Promise<SlaNoticeOutcome> {
    this.commands.push(command);
    return Promise.resolve(this.outcome);
  }
}

const run = (payload: Record<string, unknown>): ScheduledTaskRun => ({ id: 'task-1', type: SLA_NOTICE_TASK, tenantId: TEST_TENANT_ID, payload, attempt: 1, runAt: new Date('2026-10-15T15:00:00Z') });
const handlerOf = (note: StubNote) => new SlaNoticeTaskHandler(note as unknown as NoteSlaNotice);

describe('SlaNoticeTaskHandler (ticketing.sla-notice, ADR-0058 §5)', () => {
  it('asks the ticket about the notice of the task, in the task tenant, and completes', async () => {
    const note = new StubNote({ outcome: 'SENT' });
    expect(await handlerOf(note).handle(run({ ticketId: TICKET, clock: 'RESOLUTION', kind: 'BREACHED' }))).toEqual({ kind: 'COMPLETED' });
    expect(note.commands).toEqual([{ tenantId: TEST_TENANT_ID, ticketId: TICKET, notice: { clock: 'RESOLUTION', kind: 'BREACHED' } }]);
  });

  it('runs again at the instant the notice is due when it ran early, keeping its key', async () => {
    const dueAt = new Date('2026-10-15T16:00:00Z');
    expect(await handlerOf(new StubNote({ outcome: 'NOT_DUE', dueAt })).handle(run({ ticketId: TICKET, clock: 'FIRST_RESPONSE', kind: 'AT_RISK' }))).toEqual({ kind: 'RESCHEDULED', runAt: dueAt });
  });

  it('completes a stale task that changed nothing', async () => {
    expect(await handlerOf(new StubNote({ outcome: 'NONE' })).handle(run({ ticketId: TICKET, clock: 'FIRST_RESPONSE', kind: 'AT_RISK' }))).toEqual({ kind: 'COMPLETED' });
  });

  it.each([
    ['no ticket', { clock: 'RESOLUTION', kind: 'BREACHED' }],
    ['an unknown clock', { ticketId: TICKET, clock: 'TAKE', kind: 'BREACHED' }],
    ['an unknown kind', { ticketId: TICKET, clock: 'RESOLUTION', kind: 'LATE' }],
    ['an extra key', { ticketId: TICKET, clock: 'RESOLUTION', kind: 'BREACHED', email: 'x@example.test' }],
  ])('fails for good a payload with %s, which this code never schedules', async (_, payload) => {
    const note = new StubNote({ outcome: 'SENT' });
    await expect(handlerOf(note).handle(run(payload))).rejects.toBeInstanceOf(PermanentHandlerError);
    expect(note.commands).toEqual([]);
  });
});
