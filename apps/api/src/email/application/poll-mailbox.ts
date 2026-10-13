import type { AppLogger } from '../../shared/application/app-logger.js';
import { NOOP_METRICS } from '../../shared/application/metrics.js';
import type { Metrics } from '../../shared/application/metrics.js';
import type { Clock } from '../../shared/kernel/clock.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { Result } from '../../shared/kernel/result.js';
import type { TenantId } from '../../shared/kernel/tenant-id.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { SupportMailbox } from '../domain/support-mailbox.js';
import type { SupportMailboxRepository } from '../domain/support-mailbox.repository.js';
import type { MailboxCursorStore } from './ports/mailbox-cursor.store.js';
import type { Mailbox, MailboxAccess, MailboxChanges, MailboxFailure } from './ports/mailbox.js';
import type { InboundContext, ProcessInboundEmail } from './process-inbound-email.js';
import { MAILBOX_POLL_DURATION } from './email-intake.metrics.js';

/** ADR-0048 §2: when the provider no longer keeps the changes since the cursor, the inbox of the last 7 days that was not processed is read. No further back. */
export const RESYNC_DAYS = 7;
/** How long the poller of a mailbox that is not connected waits before it looks again (a reconnection wakes it at once). */
export const POLL_PAUSE_MS = 3_600_000;
/** How long it waits when the provider is unavailable and did not say until when. */
const UNAVAILABLE_WAIT_MS = 60_000;

/** What the run decided: read again at `at`; pause until `until` (no attempt spent); stop for good (the mailbox is gone). */
export type PollOutcome = { readonly kind: 'NEXT'; readonly at: Date } | { readonly kind: 'PAUSED'; readonly until: Date } | { readonly kind: 'STOPPED' };

export interface PollMailboxDeps {
  readonly mailboxes: SupportMailboxRepository;
  readonly cursors: MailboxCursorStore;
  readonly mailbox: Mailbox;
  readonly process: Pick<ProcessInboundEmail, 'execute'>;
  readonly contexts: DomainContextFactory;
  readonly clock: Clock;
  readonly logger: AppLogger;
  /** The operational metrics (SP-14): how long each poll took, by result. Without it, none. */
  readonly metrics?: Metrics;
  /** `GMAIL_POLL_INTERVAL_SECONDS`, in milliseconds. */
  readonly intervalMs: number;
}

/**
 * One run of the poller of a mailbox (ADR-0048 §2), a recurring task of the scheduler per mailbox (one runner at a time holds it). It reads the changes since
 * its cursor (or, when the provider no longer keeps them, the unprocessed inbox of the last 7 days: mail older than that and never processed is NOT read,
 * the resync is bounded), hands each message over in order and only then moves the cursor, so a run that stops halfway is read again (intake is idempotent).
 * A revoked grant disconnects the mailbox (the panel asks to reconnect); a mailbox that is not connected, or a provider that is unavailable, pauses the task
 * without spending its attempts.
 */
export class PollMailbox {
  constructor(private readonly deps: PollMailboxDeps) {}

  async execute(run: { readonly tenantId: TenantId; readonly mailboxId: string }): Promise<PollOutcome> {
    const started = this.deps.clock.now().getTime();
    const outcome = await this.poll(run);
    (this.deps.metrics ?? NOOP_METRICS).observe(MAILBOX_POLL_DURATION, (this.deps.clock.now().getTime() - started) / 1000, { result: outcome.kind });
    return outcome;
  }

  private async poll(run: { readonly tenantId: TenantId; readonly mailboxId: string }): Promise<PollOutcome> {
    const { mailboxes, cursors, clock, logger } = this.deps;
    const id = canonicalUuid(run.mailboxId);
    const found = id === undefined ? undefined : await mailboxes.findById(id);
    if (found === undefined || found.isNone()) return { kind: 'STOPPED' };
    const mailbox = found.unwrap();
    const now = clock.now();
    const refreshToken = mailbox.refreshToken;
    if (!mailbox.isConnected || refreshToken === null) return { kind: 'PAUSED', until: new Date(now.getTime() + POLL_PAUSE_MS) };
    const access: MailboxAccess = { tenantId: run.tenantId, mailboxId: mailbox.id, refreshToken };

    const changes = await this.changesOf(access, mailbox.id);
    if (changes.isErr()) return this.failed(changes.unwrapErr(), mailbox, run.tenantId);
    const context = await this.contextOf(run.tenantId, access, mailbox);
    for (const change of changes.unwrap().changes) {
      const handled = await this.deps.process.execute(context, change.providerMessageId);
      if (handled.isErr()) return this.failed(handled.unwrapErr(), mailbox, run.tenantId);
    }
    await cursors.save(mailbox.id, { cursor: changes.unwrap().cursor, lastSyncAt: now });
    if (changes.unwrap().changes.length > 0) logger.info('mailbox_polled', { mailboxId: mailbox.id, messages: changes.unwrap().changes.length });
    return { kind: 'NEXT', at: new Date(now.getTime() + this.deps.intervalMs) };
  }

  /** The changes since the cursor; the cursor is where the mailbox is now the first time; a cursor the provider forgot is the bounded resync. */
  private async changesOf(access: MailboxAccess, mailboxId: string): Promise<Result<MailboxChanges, MailboxFailure>> {
    const saved = await this.deps.cursors.get(mailboxId);
    let cursor: string;
    if (saved.isSome()) cursor = saved.unwrap().cursor;
    else {
      const started = await this.deps.mailbox.start(access);
      if (started.isErr()) return started;
      cursor = started.unwrap().cursor;
    }
    const changes = await this.deps.mailbox.changesSince(access, cursor);
    if (changes.isOk() || changes.unwrapErr().kind !== 'CURSOR_EXPIRED') return changes;
    this.deps.logger.warn('mailbox_resynchronized', { mailboxId, days: RESYNC_DAYS });
    return this.deps.mailbox.recent(access, RESYNC_DAYS);
  }

  private async contextOf(tenantId: TenantId, access: MailboxAccess, mailbox: SupportMailbox): Promise<InboundContext> {
    const routes = (await this.deps.mailboxes.list()).map((each) => ({ mailboxId: each.id, productId: each.productId, addresses: each.addresses() }));
    return { tenantId, access, mailboxId: mailbox.id, mailboxAddress: mailbox.address, routes };
  }

  private async failed(failure: MailboxFailure, mailbox: SupportMailbox, tenantId: TenantId): Promise<PollOutcome> {
    const now = this.deps.clock.now();
    if (failure.kind === 'REVOKED') {
      const ctx = this.deps.contexts.create({ actor: { type: 'SYSTEM', tenantId, reason: 'mailbox-poller' } });
      if (mailbox.disconnect('REVOKED', ctx)) {
        const saved = await this.deps.mailboxes.save(mailbox);
        if (saved.isErr()) throw saved.unwrapErr(); // somebody changed it meanwhile: the next run looks again
        this.deps.logger.warn('mailbox_disconnected', { mailboxId: mailbox.id, reason: 'REVOKED' });
      }
      return { kind: 'PAUSED', until: new Date(now.getTime() + POLL_PAUSE_MS) };
    }
    if (failure.kind === 'UNAVAILABLE') return { kind: 'PAUSED', until: failure.retryAt ?? new Date(now.getTime() + UNAVAILABLE_WAIT_MS) };
    // CURSOR_EXPIRED of the resync itself, or a NOT_FOUND where none is expected: read again in a minute.
    return { kind: 'PAUSED', until: new Date(now.getTime() + UNAVAILABLE_WAIT_MS) };
  }
}
