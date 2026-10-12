import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryScheduler } from '../../../../test/in-memory/in-memory-scheduler.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { None, Some } from '../../../shared/kernel/result.js';
import type { MailboxCursorStore, MailboxSyncState } from '../ports/mailbox-cursor.store.js';
import { pollKeyOf, POLL_MAILBOX_TASK } from '../poll-task.js';
import { StartMailboxPolling } from '../start-mailbox-polling.js';

const MAILBOX = '00000000-0000-7000-8000-0000000000e1';

describe('StartMailboxPolling (ADR-0048 §2: a connected mailbox is read from now on)', () => {
  it('reads from where the mailbox is now and wakes its poller at once, replacing a paused one', async () => {
    const clock = new FakeClock(new Date('2026-10-12T10:00:00.000Z'));
    const scheduler = new InMemoryScheduler(new FakeIdGenerator());
    const states = new Map<string, MailboxSyncState>();
    const cursors: MailboxCursorStore = {
      get: (id) => Promise.resolve(states.has(id) ? Some(states.get(id) as MailboxSyncState) : None),
      save: (id, state) => { states.set(id, state); return Promise.resolve(); },
      lastSyncOf: () => Promise.resolve(new Map()),
    };
    await scheduler.schedule({ type: POLL_MAILBOX_TASK, payload: { mailboxId: MAILBOX }, runAt: new Date('2026-10-12T11:00:00.000Z'), dedupeKey: pollKeyOf(MAILBOX) });
    await new StartMailboxPolling(cursors, scheduler, clock).execute({ tenantId: TEST_TENANT_ID, mailboxId: MAILBOX, cursor: '4242' });
    expect(states.get(MAILBOX)).toEqual({ cursor: '4242', lastSyncAt: clock.now() });
    expect(scheduler.pending().map((task) => [task.type, task.payload, task.runAt])).toEqual([[POLL_MAILBOX_TASK, { mailboxId: MAILBOX }, clock.now()]]);
  });
});
