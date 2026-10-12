import { describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { PollOutcome } from '../../../application/poll-mailbox.js';
import { POLL_MAILBOX_TASK } from '../../../application/poll-task.js';
import { PollMailboxTaskHandler } from '../poll-mailbox.task-handler.js';

const MAILBOX = '00000000-0000-7000-8000-0000000000e1';
const clock = new FakeClock(new Date('2026-10-12T10:00:00.000Z'));
const run = (payload: Record<string, unknown>) => ({ id: 't', type: POLL_MAILBOX_TASK, tenantId: TEST_TENANT_ID, payload, attempt: 1, runAt: clock.now() });

describe('PollMailboxTaskHandler (ADR-0006, ADR-0048 §2)', () => {
  it.each<[PollOutcome, unknown]>([
    [{ kind: 'NEXT', at: new Date('2026-10-12T10:00:15.000Z') }, { kind: 'RESCHEDULED', runAt: new Date('2026-10-12T10:00:15.000Z') }],
    [{ kind: 'PAUSED', until: new Date('2026-10-12T11:00:00.000Z') }, { kind: 'DEFERRED', until: new Date('2026-10-12T11:00:00.000Z') }],
    [{ kind: 'STOPPED' }, { kind: 'COMPLETED' }],
  ])('turns %j into the outcome of the task', async (outcome, expected) => {
    const handler = new PollMailboxTaskHandler({ execute: () => Promise.resolve(outcome) }, clock, new FakeAppLogger());
    expect(await handler.handle(run({ mailboxId: MAILBOX }))).toEqual(expected);
  });

  it('never dies of a fault of a run: it logs it with ids only and waits a minute', async () => {
    const logger = new FakeAppLogger();
    const handler = new PollMailboxTaskHandler({ execute: () => Promise.reject(new TypeError('boom jane@example.org')) }, clock, logger);
    expect(await handler.handle(run({ mailboxId: MAILBOX }))).toEqual({ kind: 'DEFERRED', until: new Date('2026-10-12T10:01:00.000Z') });
    expect(logger.errors).toEqual([{ event: 'mailbox_poll_failed', fields: { mailboxId: MAILBOX, fault: 'TypeError' } }]);
  });

  it('fails for good a payload it never schedules', async () => {
    const handler = new PollMailboxTaskHandler({ execute: () => Promise.resolve({ kind: 'STOPPED' }) }, clock, new FakeAppLogger());
    await expect(handler.handle(run({ mailboxId: 'nope' }))).rejects.toThrow(/without a mailbox id/);
  });
});
