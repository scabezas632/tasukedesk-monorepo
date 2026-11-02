import type { AppLogger } from '../../shared/application/app-logger.js';
import type { EventRecorder } from '../../shared/application/event-recorder.js';
import { counter } from '../../shared/application/metrics.js';
import type { Metrics } from '../../shared/application/metrics.js';
import { TaskOutcome } from '../../shared/application/scheduled-task-handler.js';
import type { ScheduleTask } from '../../shared/application/scheduler.js';
import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { DomainContext, DomainContextFactory } from '../../shared/kernel/domain-context.js';
import { eventOf } from '../../shared/kernel/event-factory.js';
import { Ok } from '../../shared/kernel/result.js';
import type { TenantId } from '../../shared/kernel/tenant-id.js';
import type { SignatureAttachment } from '../domain/signature-attachment.js';
import type { ExpirableSignatureTotals, SignatureAttachmentRepository } from '../domain/signature-attachment.repository.js';
import type { SignatureFileStore } from './ports/signature-file.store.js';
import type { SignatureFilesInUseReader } from './ports/signature-files-in-use.reader.js';
import type { SignatureFileRetentionPolicy, SignatureFileRetentionReader } from './ports/signature-file-retention.reader.js';

const DAY_MS = 86_400_000;

/** The scheduler task that purges the detached signature files whose retention ran out (ADR-0072 §7, ADR-0087 §5). Empty payload: it works on its organization. */
export const EXPIRE_SIGNATURE_ATTACHMENTS_TASK = 'products.expire-signature-attachments';
/** ADR-0072 §9: detached files of one product's signature were purged, one event per product and run. */
export const SIGNATURE_ATTACHMENTS_EXPIRED = 'products.signature-attachments-expired';
/** How many files one run purges before it lets another task run (it is rescheduled at once when there are more). */
export const SIGNATURE_EXPIRY_BATCH = 100;

/** ADR-0072 §9: the signature files deleted under the retention policy. No label: nothing of a file, a product or an organization. */
export const SIGNATURE_ATTACHMENTS_EXPIRED_TOTAL = counter(
  'tasuke_signature_attachments_expired_total',
  'Detached product signature files whose retention ran out and whose content and name were deleted (ADR-0072, ADR-0087).',
  {},
);

/**
 * The daily purge of the organization's detached signature files, due at `now`: one per organization at a time (dedupe key), so scheduling it again while one
 * is pending or running changes nothing. Scheduled when a file leaves a signature and when the retention is saved; then it reschedules itself.
 */
export const expireSignatureAttachmentsTaskOf = (now: Date): ScheduleTask => ({
  type: EXPIRE_SIGNATURE_ATTACHMENTS_TASK,
  payload: {},
  runAt: now,
  dedupeKey: EXPIRE_SIGNATURE_ATTACHMENTS_TASK,
});

/** ADR-0072 §7, assumption A1: the instant before which a detached file's retention is over, counted from its detachment whatever the tickets' start mode. */
const cutoffOf = (policy: Pick<SignatureFileRetentionPolicy, 'days'>, now: Date): Date => new Date(now.getTime() - policy.days * DAY_MS);

/** Whether a claimed file is due under the policy saved now. Nothing is due before the first save (§10), and a file in a signature never is. */
const isStillDue = (file: SignatureAttachment, policy: SignatureFileRetentionPolicy, now: Date): boolean =>
  policy.configured && file.detachedAt !== null && file.detachedAt < cutoffOf(policy, now);

/**
 * ADR-0072 §10: what a run of the purge with `days` would delete at `now`, for the preview the organization's administrator confirms before saving the retention.
 * The days asked, not the saved ones (the administrator sees the count before saving); the same cutoff and the same count as the purge, so a file an unsent reply
 * shows (decision D3) is not promised. It is a count of now: a file left out goes by the next run once its reply has left, as every file due later does.
 */
export class CountExpirableSignatureFiles {
  constructor(
    private readonly files: Pick<SignatureAttachmentRepository, 'countExpirable'>,
    private readonly inUse: SignatureFilesInUseReader,
  ) {}

  async count(days: number, now: Date): Promise<ExpirableSignatureTotals> {
    return this.files.countExpirable(cutoffOf({ days }, now), await this.inUse.filesInUnsentReplies());
  }
}

export interface ExpireSignatureAttachmentsDeps {
  readonly files: SignatureAttachmentRepository;
  readonly fileStore: Pick<SignatureFileStore, 'open' | 'delete'>;
  readonly inUse: SignatureFilesInUseReader;
  readonly retention: SignatureFileRetentionReader;
  readonly events: EventRecorder;
  readonly unitOfWork: UnitOfWork;
  readonly contexts: DomainContextFactory;
  readonly logger: AppLogger;
  readonly metrics: Metrics;
  /** Files per run (tests use small ones). */
  readonly batch?: number;
}

/**
 * ADR-0072 §7-§10 for the files a product's signature dropped (ADR-0087 §5, decision S1): the same shape as `ExpireAttachments` of ticketing. A file still in
 * a signature is never touched; a detached one goes once the organization's «Conservar los adjuntos» days have passed since its detachment. The policy is
 * read on every run; until an administrator saved it the run only reports (`signature_attachments_expiry_previewed`) and deletes nothing.
 *
 * Decision D3: a file an unsent reply shows is not due yet. It is left out of the count and of what a run claims, without taking a place in the batch, so it never
 * starves the others nor makes the task run again at once; it is asked again right before deleting, and a claim it lost that way is given back. The next run
 * after the reply left takes it.
 *
 * Once saved it first finishes the files a run claimed and did not finish (`EXPIRING`), then claims the files due (conditional: a claim another run won is
 * skipped), and per product reads the policy again right before deleting: a file the policy saved now no longer makes due is given back, unless it is a
 * leftover whose bytes a run that died already deleted. The bytes go first, then the rows are marked `EXPIRED` (no name, no SHA-256) and
 * `products.signature-attachments-expired` is recorded in ONE unit of work, so the event is recorded at least once and never for a file still in the store.
 * A purged file reads as expired (410 ATTACHMENT_EXPIRED, as a ticket's file): the panel shows the image's alt label, and an e-mail gets none (e-mails already
 * sent keep theirs).
 */
export class ExpireSignatureAttachments {
  private readonly batch: number;

  constructor(private readonly deps: ExpireSignatureAttachmentsDeps) {
    this.batch = deps.batch ?? SIGNATURE_EXPIRY_BATCH;
  }

  async execute(tenantId: TenantId): Promise<TaskOutcome> {
    const { files, retention, logger, metrics } = this.deps;
    const ctx = this.deps.contexts.create({ actor: { type: 'SYSTEM', tenantId, reason: 'attachment-retention' } });
    const tomorrow = new Date(ctx.now.getTime() + DAY_MS);
    const policy = await retention.policyFor(tenantId, null);
    const cutoff = cutoffOf(policy, ctx.now);
    const inUse = await this.deps.inUse.filesInUnsentReplies();
    if (!policy.configured) {
      const preview = await files.countExpirable(cutoff, inUse);
      logger.info('signature_attachments_expiry_previewed', { count: preview.count, bytes: preview.bytes });
      return TaskOutcome.rescheduled(tomorrow);
    }
    const totals = { count: 0, bytes: 0 };
    const leftovers = await files.findExpiring(this.batch);
    await this.finish(leftovers, ctx, totals, { leftovers: true });
    let full = leftovers.length === this.batch;
    if (!full) {
      const due = await files.findExpirable(cutoff, this.batch, inUse);
      await this.finish(await this.claimed(due), ctx, totals, { leftovers: false });
      full = due.length === this.batch;
    }
    logger.info('signature_attachments_expired', { count: totals.count, bytes: totals.bytes });
    if (totals.count > 0) metrics.increment(SIGNATURE_ATTACHMENTS_EXPIRED_TOTAL, {}, totals.count);
    return TaskOutcome.rescheduled(full ? ctx.now : tomorrow);
  }

  /** The files this run claimed; one another run claimed first is skipped. */
  private async claimed(files: readonly SignatureAttachment[]): Promise<SignatureAttachment[]> {
    const mine: SignatureAttachment[] = [];
    for (const file of files) if (await this.deps.files.claimForExpiry(file.id)) mine.push(file);
    return mine;
  }

  /** Whether the store still holds the bytes of the file; the stream opened to learn it is closed at once, unread. */
  private async contentRemains(file: SignatureAttachment, ctx: DomainContext): Promise<boolean> {
    const opened = await this.deps.fileStore.open(ctx.tenantId, file.id, file.type);
    if (opened.isNone()) return false;
    await opened.unwrap().content[Symbol.asyncIterator]().return?.();
    return true;
  }

  /** Per product: gives back what is no longer due, deletes the bytes of the rest, then marks them expired and records the event in one unit of work. */
  private async finish(files: readonly SignatureAttachment[], ctx: DomainContext, totals: { count: number; bytes: number }, claims: { readonly leftovers: boolean }): Promise<void> {
    const { files: rows, fileStore, retention, events, unitOfWork, logger } = this.deps;
    const byProduct = new Map<string, SignatureAttachment[]>();
    for (const file of files) byProduct.set(file.productId, [...(byProduct.get(file.productId) ?? []), file]);
    for (const [productId, claimed] of byProduct) {
      // ADR-0072 §10: read again right before deleting; an administrator may have saved another policy since the claim.
      const policy = await retention.policyFor(ctx.tenantId, productId);
      const inUse = await this.deps.inUse.filesInUnsentReplies();
      const group: SignatureAttachment[] = [];
      for (const file of claimed) {
        if ((isStillDue(file, policy, ctx.now) && !inUse.has(file.id)) || (claims.leftovers && !(await this.contentRemains(file, ctx)))) group.push(file);
        else if (await rows.releaseExpiryClaim(file.id)) logger.info('signature_attachment_expiry_released', { tenant: ctx.tenantId, attachment: file.id });
      }
      if (group.length === 0) continue;
      for (const file of group) await fileStore.delete(ctx.tenantId, file.id);
      let expired: SignatureAttachment[] = [];
      await unitOfWork.run(async () => {
        expired = []; // the work may run again after a transient error
        for (const file of group) if (await rows.markExpired(file.id, ctx.now)) expired.push(file);
        if (expired.length > 0) {
          const payload = { productId, attachmentIds: expired.map((file) => file.id), count: expired.length, bytes: expired.reduce((sum, file) => sum + file.size, 0) };
          await events.record([eventOf(SIGNATURE_ATTACHMENTS_EXPIRED, { type: 'Product', id: productId, productId }, payload, ctx)]);
        }
        return Ok(undefined);
      });
      totals.count += expired.length;
      totals.bytes += expired.reduce((sum, file) => sum + file.size, 0);
    }
  }
}
