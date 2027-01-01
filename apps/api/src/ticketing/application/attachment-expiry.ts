import type { AppLogger } from '../../shared/application/app-logger.js';
import type { EventRecorder } from '../../shared/application/event-recorder.js';
import { counter } from '../../shared/application/metrics.js';
import type { Metrics } from '../../shared/application/metrics.js';
import { TaskOutcome } from '../../shared/application/scheduled-task-handler.js';
import type { ScheduleTask } from '../../shared/application/scheduler.js';
import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { DomainContext, DomainContextFactory } from '../../shared/kernel/domain-context.js';
import { eventOf } from '../../shared/kernel/event-factory.js';
import { Err, None, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import type { TenantId } from '../../shared/kernel/tenant-id.js';
import { AttachmentRetentionStart } from '../domain/attachment.js';
import type { Attachment } from '../domain/attachment.js';
import type { AttachmentRepository, ExpirableTotals } from '../domain/attachment.repository.js';
import type { CommonReplyRepository } from '../domain/common-reply.repository.js';
import type { MessageRepository } from '../domain/message.repository.js';
import { excerptOf } from '../domain/ticket.js';
import type { RetentionStartedTicket, TicketRepository } from '../domain/ticket.repository.js';
import type { TicketAlreadyExistsError } from '../domain/ticketing.errors.js';
import type { AttachmentStore } from './ports/attachment.store.js';
import { NO_TEXT } from './receive-email.js';
import type { AttachmentRetentionPolicy, AttachmentRetentionReader } from './ports/attachment-retention.reader.js';

const DAY_MS = 86_400_000;
/** Tickets per page of the walk over the resolved ones: each page is one count of their files. */
const TICKET_PAGE = 500;

/** The two values that decide which files expire (ADR-0072 §5, §6). */
export interface AttachmentExpiryPolicy {
  readonly days: number;
  readonly startsFrom: AttachmentRetentionStart;
}

/**
 * ADR-0072 §7: the instant before which a file's retention is over: `now` minus the days of the policy. The ONE place it is computed, for the preview the
 * administrator confirms and for the expiry that deletes, so they cannot disagree.
 */
export const expiryCutoffOf = (policy: Pick<AttachmentExpiryPolicy, 'days'>, now: Date): Date => new Date(now.getTime() - policy.days * DAY_MS);

/**
 * ADR-0072 §7, §10: how many `LINKED` files, and how many bytes, have outlived the policy at `now`. `UPLOADED`: one count of the files uploaded before the
 * cutoff. `TICKET_RESOLVED`: the walk over the tickets whose retention started before the cutoff, a page at a time, summing the files of each page. Those of a
 * ticket whose data are frozen outlive it (ADR-0191 §5).
 */
export class ExpirableAttachmentsCounter {
  constructor(
    private readonly tickets: Pick<TicketRepository, 'findRetentionStartedBefore' | 'findFrozenIds'>,
    private readonly attachments: Pick<AttachmentRepository, 'countExpirable'>,
    private readonly ticketPage = TICKET_PAGE,
  ) {}

  async count(policy: AttachmentExpiryPolicy, now: Date): Promise<ExpirableTotals> {
    const cutoff = expiryCutoffOf(policy, now);
    switch (policy.startsFrom) {
      case AttachmentRetentionStart.UPLOADED:
        return this.attachments.countExpirable({ mode: AttachmentRetentionStart.UPLOADED, uploadedBefore: cutoff, except: await this.tickets.findFrozenIds() });
      case AttachmentRetentionStart.TICKET_RESOLVED:
        return this.countOfResolvedTickets(cutoff);
    }
  }

  private async countOfResolvedTickets(cutoff: Date): Promise<ExpirableTotals> {
    let totals: ExpirableTotals = { count: 0, bytes: 0 };
    let after: RetentionStartedTicket | undefined;
    for (;;) {
      const page = await this.tickets.findRetentionStartedBefore(cutoff, this.ticketPage, after);
      if (page.length === 0) return totals;
      const files = await this.attachments.countExpirable({ mode: AttachmentRetentionStart.TICKET_RESOLVED, ticketIds: page.map((ticket) => ticket.id) });
      totals = { count: totals.count + files.count, bytes: totals.bytes + files.bytes };
      if (page.length < this.ticketPage) return totals;
      after = page.at(-1);
    }
  }
}

/** The scheduler task that expires the files whose retention ran out (ADR-0072 §7). Its payload is empty: it works on the organization it runs in. */
export const EXPIRE_ATTACHMENTS_TASK = 'ticketing.expire-attachments';
/** ADR-0072 §9: the files of one ticket expired, one event per ticket and run. */
export const ATTACHMENTS_EXPIRED = 'ticketing.attachments-expired';
/** How many files one run expires before it lets another task run (it is rescheduled at once when there are more). */
export const EXPIRY_BATCH = 100;

/** ADR-0072 §9: the files deleted under the retention policy. No label: nothing of a file, a ticket or an organization. */
export const ATTACHMENTS_EXPIRED_TOTAL = counter('tasuke_attachments_expired_total', 'Attachments whose retention ran out and whose content and name were deleted (ADR-0072).', {});

/**
 * The daily expiry of the organization, due at `now`: one per organization at a time (dedupe key), so scheduling it again while one is pending or running
 * changes nothing. Scheduled when the organization gets a file (an upload, a received e-mail) and when its retention is saved; then it reschedules itself.
 */
export const expireTaskOf = (now: Date): ScheduleTask => ({ type: EXPIRE_ATTACHMENTS_TASK, payload: {}, runAt: now, dedupeKey: EXPIRE_ATTACHMENTS_TASK });

export interface ExpireAttachmentsDeps {
  readonly tickets: Pick<TicketRepository, 'findRetentionStartedBefore' | 'findFrozenIds' | 'findById' | 'save'>;
  readonly attachments: AttachmentRepository;
  readonly messages: Pick<MessageRepository, 'findByTicket' | 'save'>;
  /** The records of the common replies (ADR-0076 §4), which outlive their files and name them by their sources. */
  readonly commonReplies: Pick<CommonReplyRepository, 'findHoldingFiles' | 'save'>;
  readonly store: AttachmentStore;
  readonly retention: AttachmentRetentionReader;
  readonly events: EventRecorder;
  readonly unitOfWork: UnitOfWork;
  readonly contexts: DomainContextFactory;
  readonly logger: AppLogger;
  readonly metrics: Metrics;
  /** Files per run (tests use small ones). */
  readonly batch?: number;
  /** Tickets per page of the walk over the resolved ones. */
  readonly ticketPage?: number;
}

/**
 * ADR-0072 §7, §9, §10: deletes the files of the organization whose retention ran out. The policy is read on every run. Until an administrator saved it the
 * run only reports (`attachments_expiry_previewed`, the same count the panel previews) and deletes nothing. Once saved it first finishes the files a run
 * claimed and did not finish (`EXPIRING`), then claims the files due by the SAME cutoff as the preview (`LINKED → EXPIRING`, conditional: a claim another
 * run won is skipped), deletes their bytes (idempotent; in both stores during a change of store) and marks them `EXPIRED` without name nor SHA-256.
 *
 * Deleting is irreversible, so it is never broader than the policy saved NOW (§10): right before the bytes of a ticket's files go, the policy and the ticket
 * are read again and each claimed file is checked against them. One that is no longer due (the period was lengthened, the mode changed, the ticket was
 * reopened or its data frozen, or a run that died claimed it under an older policy) is given back (`EXPIRING → LINKED`) instead. A leftover of a run that died is given back
 * only while the store still holds its bytes: when that run already deleted them, the expiry is finished, since a linked file without content could never
 * be downloaded.
 *
 * The marks of the files of one ticket and its `ticketing.attachments-expired` are written in ONE unit of work, after the bytes are gone: a run that dies
 * before it commits leaves `EXPIRING` rows, which the next run deletes again (idempotent), marks and records. So the event is recorded at least once and
 * never for a file still in the store. It answers when to run again: at once when a batch was full, else in a day.
 *
 * Decision D1 (ADR-0072 §8): that same unit of work takes the files' references out of the bodies of their ticket and the records of common replies, so the name leaves the body when it leaves the
 * row. The whole thread is read, because a reply undone before still names a file it let go, and a later e-mail quotes one. A body that cannot be written (another writer saved the message
 * first) rolls the unit of work back: the rows stay `EXPIRING`, and the next run finds their bytes gone, then rewrites and marks them. Rewriting is idempotent
 * and a claim given back never gets here. A reply still waiting to leave keeps its failure on delivery (`ATTACHMENTS_EXPIRED`), its state untouched.
 */
export class ExpireAttachments {
  private readonly counter: ExpirableAttachmentsCounter;
  private readonly batch: number;
  private readonly ticketPage: number;

  constructor(private readonly deps: ExpireAttachmentsDeps) {
    this.batch = deps.batch ?? EXPIRY_BATCH;
    this.ticketPage = deps.ticketPage ?? TICKET_PAGE;
    this.counter = new ExpirableAttachmentsCounter(deps.tickets, deps.attachments, this.ticketPage);
  }

  async execute(tenantId: TenantId): Promise<TaskOutcome> {
    const { retention, attachments, logger, metrics } = this.deps;
    const ctx = this.deps.contexts.create({ actor: { type: 'SYSTEM', tenantId, reason: 'attachment-retention' } });
    const tomorrow = new Date(ctx.now.getTime() + DAY_MS);
    // ADR-0072 §5: one value per organization today; the product is in the port for the exceptions it may get.
    const policy = await retention.policyFor(tenantId, null);
    if (!policy.configured) {
      const preview = await this.counter.count(policy, ctx.now);
      logger.info('attachments_expiry_previewed', { count: preview.count, bytes: preview.bytes });
      return TaskOutcome.rescheduled(tomorrow);
    }
    const totals = { count: 0, bytes: 0 };
    const leftovers = await attachments.findExpiring(this.batch);
    await this.finish(leftovers, ctx, totals, { leftovers: true });
    const full = leftovers.length === this.batch || (await this.expireDue(policy, ctx, totals));
    logger.info('attachments_expired', { count: totals.count, bytes: totals.bytes });
    if (totals.count > 0) metrics.increment(ATTACHMENTS_EXPIRED_TOTAL, {}, totals.count);
    return TaskOutcome.rescheduled(full ? ctx.now : tomorrow);
  }

  /** Claims and expires up to a batch of the files due; true when the batch was full (there may be more). */
  private async expireDue(policy: AttachmentExpiryPolicy, ctx: DomainContext, totals: { count: number; bytes: number }): Promise<boolean> {
    const cutoff = expiryCutoffOf(policy, ctx.now);
    if (policy.startsFrom === AttachmentRetentionStart.UPLOADED) {
      const except = await this.deps.tickets.findFrozenIds();
      const due = await this.deps.attachments.findExpirable({ mode: AttachmentRetentionStart.UPLOADED, uploadedBefore: cutoff, except }, this.batch);
      await this.finish(await this.claimed(due), ctx, totals, { leftovers: false });
      return due.length === this.batch;
    }
    let left = this.batch;
    let after: RetentionStartedTicket | undefined;
    for (;;) {
      const page = await this.deps.tickets.findRetentionStartedBefore(cutoff, this.ticketPage, after);
      if (page.length === 0) return false;
      const due = await this.deps.attachments.findExpirable({ mode: AttachmentRetentionStart.TICKET_RESOLVED, ticketIds: page.map((ticket) => ticket.id) }, left);
      await this.finish(await this.claimed(due), ctx, totals, { leftovers: false });
      left -= due.length;
      if (left === 0) return true;
      if (page.length < this.ticketPage) return false;
      after = page.at(-1);
    }
  }

  /** Whether the store still holds the bytes of the file; the stream opened to learn it is closed at once, unread. */
  private async contentRemains(file: Attachment, ctx: DomainContext): Promise<boolean> {
    const content = await this.deps.store.open({ tenantId: ctx.tenantId, attachmentId: file.id });
    if (content.isNone()) return false;
    await content.unwrap()[Symbol.asyncIterator]().return?.();
    return true;
  }

  /** The files this run claimed (`LINKED → EXPIRING`); one another run claimed first is skipped. */
  private async claimed(files: readonly Attachment[]): Promise<Attachment[]> {
    const mine: Attachment[] = [];
    for (const file of files) if (await this.deps.attachments.claimForExpiry(file.id)) mine.push(file);
    return mine;
  }

  /**
   * Per ticket: gives back the claimed files the policy saved now no longer makes due, deletes the bytes of the others, then marks them expired and records
   * the event in one unit of work. `leftovers`: claims of a run that died, which may have deleted their bytes already; a fresh claim of this run has not.
   */
  private async finish(files: readonly Attachment[], ctx: DomainContext, totals: { count: number; bytes: number }, claims: { readonly leftovers: boolean }): Promise<void> {
    const { attachments, store, tickets, events, unitOfWork, retention, logger } = this.deps;
    const byTicket = new Map<string, Attachment[]>();
    for (const file of files) {
      const ticketId = file.toSnapshot().ticketId;
      if (ticketId === null) throw new Error('A linked attachment always has a ticket'); // only a contact's pending upload has none (ADR-0111 §1)
      byTicket.set(ticketId, [...(byTicket.get(ticketId) ?? []), file]);
    }
    for (const [ticketId, claimed] of byTicket) {
      // ADR-0072 §10: read again right before deleting; an administrator may have saved another policy, or an agent reopened the ticket, since the claim.
      const policy = await retention.policyFor(ctx.tenantId, null);
      const ticket = await tickets.findById(ticketId);
      const retentionStartsAt = ticket.isSome() ? ticket.unwrap().toSnapshot().retentionStartsAt : null;
      const frozen = ticket.isSome() && ticket.unwrap().frozen;
      const group: Attachment[] = [];
      for (const file of claimed) {
        if ((!frozen && isStillDue(file, policy, retentionStartsAt, ctx.now)) || (claims.leftovers && !(await this.contentRemains(file, ctx)))) group.push(file);
        else if (await attachments.releaseExpiryClaim(file.id)) logger.info('attachment_expiry_released', { tenant: ctx.tenantId, attachment: file.id });
      }
      if (group.length === 0) continue;
      for (const file of group) await store.delete({ tenantId: ctx.tenantId, attachmentId: file.id });
      const productId = ticket.isSome() ? ticket.unwrap().productId : null;
      const { startsFrom } = policy;
      let expired: Attachment[] = [];
      const outcome = await unitOfWork.run(async (): Promise<Result<void, ConcurrencyError | TicketAlreadyExistsError>> => {
        expired = []; // the work may run again after a transient error
        const forgot = await this.forgetFiles(ticketId, group, ctx);
        if (forgot.isErr()) return forgot;
        for (const file of group) if (await attachments.markExpired(file.id, ctx.now)) expired.push(file);
        if (expired.length > 0) {
          const payload = { ticketId, attachmentIds: expired.map((file) => file.id), count: expired.length, bytes: expired.reduce((sum, file) => sum + file.size, 0), startsFrom };
          await events.record([eventOf(ATTACHMENTS_EXPIRED, { type: 'Ticket', id: ticketId, productId }, payload, ctx)]);
        }
        return Ok(undefined);
      });
      if (outcome.isErr()) {
        logger.warn('attachment_expiry_body_conflict', { tenant: ctx.tenantId, ticket: ticketId });
        continue; // rolled back: the rows stay claimed, and the next run finishes them
      }
      totals.count += expired.length;
      totals.bytes += expired.reduce((sum, file) => sum + file.size, 0);
    }
  }

  /**
   * Decision D1: every message of the ticket stops naming `files`, by reference or by marker, and the excerpt follows a body it came from; only what changed is
   * written. The names are the files' own and the labels their markers were registered with, since a later message quotes them without registering any.
   */
  private async forgetFiles(ticketId: string, files: readonly Attachment[], ctx: DomainContext): Promise<Result<void, ConcurrencyError | TicketAlreadyExistsError>> {
    const ids = new Set(files.map((file) => file.id));
    const thread = await this.deps.messages.findByTicket(ticketId);
    const names = new Set([...files.flatMap((file) => file.toSnapshot().filename ?? []), ...thread.flatMap((message) => message.fileMarkerLabels(ids))]);
    const rewritten: Array<{ before: string; after: string }> = [];
    for (const message of thread) {
      const before = message.toSnapshot().body;
      const outcome = message.forgetFiles(ids, names);
      if (outcome === 'UNREADABLE') this.deps.logger.warn('attachment_expiry_body_unreadable', { tenant: ctx.tenantId, message: message.id });
      if (outcome !== 'CHANGED') continue;
      const saved = await this.deps.messages.save(message);
      if (saved.isErr()) return Err(saved.unwrapErr());
      rewritten.push({ before, after: message.toSnapshot().body });
    }
    const followed = await this.excerptFollows(ticketId, rewritten);
    if (followed.isErr()) return followed;
    return this.forgetInCommonReplies(ids, ctx);
  }

  private async excerptFollows(ticketId: string, rewritten: ReadonlyArray<{ before: string; after: string }>): Promise<Result<void, ConcurrencyError | TicketAlreadyExistsError>> {
    const found = rewritten.length === 0 ? None : await this.deps.tickets.findById(ticketId);
    if (found.isNone()) return Ok(undefined);
    const ticket = found.unwrap();
    const moved = rewritten.filter(({ before, after }) => ticket.excerptFollows(before, excerptOf(after) === '' ? NO_TEXT : after)).length > 0;
    return moved ? this.deps.tickets.save(ticket) : Ok(undefined);
  }

  private async forgetInCommonReplies(ids: ReadonlySet<string>, ctx: DomainContext): Promise<Result<void, ConcurrencyError>> {
    for (const record of await this.deps.commonReplies.findHoldingFiles([...ids])) {
      const outcome = record.forgetFiles(ids);
      if (outcome === 'UNREADABLE') this.deps.logger.warn('attachment_expiry_body_unreadable', { tenant: ctx.tenantId, commonReply: record.id });
      if (outcome !== 'CHANGED') continue;
      const saved = await this.deps.commonReplies.save(record);
      if (saved.isErr()) return saved;
    }
    return Ok(undefined);
  }
}

/** ADR-0072 §7, §10: whether a claimed file is due under the policy saved now, by the same cutoff as the preview. Nothing is due before the first save. */
function isStillDue(file: Attachment, policy: AttachmentRetentionPolicy, retentionStartsAt: Date | null, now: Date): boolean {
  if (!policy.configured) return false;
  const cutoff = expiryCutoffOf(policy, now);
  switch (policy.startsFrom) {
    case AttachmentRetentionStart.UPLOADED:
      return file.toSnapshot().uploadedAt < cutoff;
    case AttachmentRetentionStart.TICKET_RESOLVED:
      return retentionStartsAt !== null && retentionStartsAt < cutoff;
  }
}
