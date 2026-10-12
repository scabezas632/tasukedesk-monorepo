import type { Scheduler } from '../../shared/application/scheduler.js';
import type { Clock } from '../../shared/kernel/clock.js';
import type { MailboxConnected } from './mailbox-connection.js';
import type { MailboxCursorStore } from './ports/mailbox-cursor.store.js';
import { pollKeyOf, pollTaskOf } from './poll-task.js';

/**
 * A mailbox was connected (ADR-0048 §2): its poller reads from where the mailbox is now (mail that arrived before the connection is not imported) and is woken
 * at once. A poller paused while the mailbox was disconnected is replaced (a running one keeps running and reads the new token on its next run).
 */
export class StartMailboxPolling {
  constructor(
    private readonly cursors: MailboxCursorStore,
    private readonly scheduler: Scheduler,
    private readonly clock: Clock,
  ) {}

  async execute(connected: MailboxConnected): Promise<void> {
    const now = this.clock.now();
    await this.cursors.save(connected.mailboxId, { cursor: connected.cursor, lastSyncAt: now });
    await this.scheduler.cancelByKey(pollKeyOf(connected.mailboxId));
    await this.scheduler.schedule(pollTaskOf(connected.mailboxId, now));
  }
}
