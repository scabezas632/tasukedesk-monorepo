import type { AgentActors } from '../../shared/application/agent-actors.js';
import type { AppLogger } from '../../shared/application/app-logger.js';
import type { RetryPolicy } from '../../shared/application/scheduled-task-handler.js';
import type { Scheduler } from '../../shared/application/scheduler.js';
import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { Clock } from '../../shared/kernel/clock.js';
import { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { TenantId } from '../../shared/kernel/tenant-id.js';
import { Attachment, AttachmentState } from '../domain/attachment.js';
import type { AttachmentLimitsConfig } from '../domain/attachment.js';
import { MEDIA_TYPE_OF } from '../domain/attachment-type.js';
import type { AttachmentRepository } from '../domain/attachment.repository.js';
import { CommonReplyStatus } from '../domain/common-reply.js';
import type { CommonReply, CommonReplyTicket } from '../domain/common-reply.js';
import type { CommonReplyRepository } from '../domain/common-reply.repository.js';
import type { MessageRepository } from '../domain/message.repository.js';
import { expireTaskOf } from './attachment-expiry.js';
import { moveReply } from './load-reply.js';
import { purgeTaskOf } from './pending-attachments-purge.js';
import type { AttachmentStore } from './ports/attachment.store.js';
import type { ReplySettingsDirectory } from './ports/reply-settings.directory.js';
import { deliveryKeyOf, deliveryTaskOf } from './reply-delivery-task.js';
import type { ReplyToCustomer, ReplyToCustomerError } from './reply-to-customer.js';

/**
 * How long a reply of a common reply is held at most (ADR-0076 §5): its delivery task waits this long after it was written, and the release brings it forward
 * to the shared instant. Only a fan-out that died for good, closing run included, leaves it there: then its delivery finds the record never released, and
 * (decision of 2026-10-21) the reply is withdrawn, never sent alone, and the common reply FAILS for the agent to send again (`CommonReplyHolds`). The
 * fan-out's retries take a couple of minutes at most, far less than this.
 */
export const COMMON_REPLY_HOLD_MS = 60 * 60 * 1000;

/** Three runs that write the replies, 10 and 30 seconds apart, then one closing run at once that writes no more replies and releases the ones written. */
export const SEND_COMMON_REPLY_ATTEMPTS = 3;
export const SEND_COMMON_REPLY_RETRY_POLICY: RetryPolicy = { maxAttempts: SEND_COMMON_REPLY_ATTEMPTS + 1, delaysMs: [10_000, 30_000, 0] };

/** The code a ticket is left out with when the fan-out failed three times before its turn: the closing run releases what was written. */
export const NOT_PROCESSED = 'NOT_PROCESSED';

/** The code a ticket is left out with when the author can no longer act (deactivated): what `ReplyToCustomer` answers to an agent out of the help desk. */
export const REPLY_NOT_ALLOWED = 'REPLY_NOT_ALLOWED';

export interface RunCommonReplyDeps {
  readonly replies: CommonReplyRepository;
  readonly reply: Pick<ReplyToCustomer, 'execute'>;
  readonly actors: AgentActors;
  readonly messages: MessageRepository;
  readonly settings: ReplySettingsDirectory;
  readonly attachments: AttachmentRepository;
  readonly store: AttachmentStore;
  readonly limits: AttachmentLimitsConfig;
  readonly scheduler: Scheduler;
  readonly unitOfWork: UnitOfWork;
  readonly clock: Clock;
  readonly logger: AppLogger;
}

export interface RunCommonReplyCommand {
  readonly tenantId: TenantId;
  readonly commonReplyId: string;
  /** The closing run: it writes no more replies, leaves the tickets still pending out (`NOT_PROCESSED`) and releases the ones written. */
  readonly closing: boolean;
}

/**
 * Whether `ReplyToCustomer` refused THIS ticket for good (it is gone, closed, its mailbox read-only, a file is not available, the author may not reply on it),
 * so the ticket is left out with the code; or it failed for a reason that is not about the ticket and may pass (a lost race on the record or the reply, the
 * reply settings of the product not readable now), so the run throws and the scheduler runs it again. Every code is classified here, none by default.
 */
function isRefusalOfTheTicket(error: ReplyToCustomerError): boolean {
  switch (error.code) {
    case 'TICKET_NOT_FOUND':
    case 'REPLY_NOT_ALLOWED':
    case 'MAILBOX_READ_ONLY':
    case 'REPLY_MARK_NOT_APPLICABLE':
    case 'TICKET_NOT_MODIFIABLE':
    case 'INVALID_MESSAGE_DATA':
    case 'ATTACHMENT_NOT_FOUND':
    case 'ATTACHMENT_NOT_AVAILABLE':
    case 'TOO_MANY_ATTACHMENTS':
    case 'ATTACHMENT_TOO_LARGE':
      return true;
    case 'REPLY_SETTINGS_UNAVAILABLE':
    case 'CONCURRENT_MODIFICATION':
      return false;
    default: {
      const unclassified: never = error;
      return unclassified;
    }
  }
}

/** The common reply was undone while this run worked: nothing more is written. */
class Stopped {}

type Prepared = 'DONE' | 'STOPPED' | { readonly skip: string };

/**
 * The fan-out of a common reply (ADR-0076 §4-5, decision of 2026-10-21: all its replies leave together), run by the `ticketing.send-common-reply` task.
 *
 * - One ticket at a time, as the author is NOW (golden rule 9): its own copies of the files are made first, then its reply is written by `ReplyToCustomer` (the
 *   only path to the customer, golden rule 1) HELD, and the ticket is recorded PREPARED in that same unit of work. A refusal (the author left the help desk,
 *   the ticket was closed meanwhile, a file is gone) records the ticket SKIPPED with the error's code, in a unit of work of its own; the others go on.
 * - When none is pending, the release: ONE instant for all, the end of preparation plus the product's undo window (one product per group), and every prepared
 *   reply is made due then and its delivery task moved there, with the record RELEASED, in one unit of work. The effects still follow each `ReplyDelivered`
 *   (golden rule 4).
 * - Idempotent and safe against the undo: a ticket with a result is passed by, the record's version orders every write, and once the record is CANCELLED nothing
 *   more is written (a reply written by a run that lost the race on the record is rolled back with it). A failure that is not about a ticket throws, and the
 *   scheduler runs it all again; the closing run releases what was written.
 */
export class RunCommonReply {
  constructor(private readonly deps: RunCommonReplyDeps) {}

  async execute(command: RunCommonReplyCommand): Promise<void> {
    const found = await this.deps.replies.findById(command.commonReplyId);
    if (found.isNone()) {
      this.deps.logger.warn('common_reply_missing', { commonReplyId: command.commonReplyId });
      return;
    }
    const record = found.unwrap();
    if (record.status !== CommonReplyStatus.PREPARING) return;
    const pending = record.pendingTicketIds();
    const actor = pending.length === 0 || command.closing ? undefined : await this.deps.actors.actorOf(command.tenantId, record.authorId);
    for (const ticketId of pending) {
      const outcome: Prepared = command.closing ? { skip: NOT_PROCESSED } : actor === undefined || actor.isNone() ? { skip: REPLY_NOT_ALLOWED } : await this.prepare(command, record, ticketId, actor.unwrap());
      if (outcome === 'STOPPED') return;
      if (outcome !== 'DONE' && (await this.recordSkip(record.id, ticketId, outcome.skip)) === 'STOPPED') return;
    }
    await this.release(record.id);
  }

  /** Copies the files of `ticketId`, then writes its held reply and records it PREPARED in one unit of work. */
  private async prepare(command: RunCommonReplyCommand, record: CommonReply, ticketId: string, actor: ActorRef): Promise<Prepared> {
    const ticket = record.ticket(ticketId) as CommonReplyTicket; // one of its own pending tickets
    const copies = await this.copyFiles(command.tenantId, record, ticket);
    if (copies.isErr()) return { skip: copies.unwrapErr() };
    const heldUntil = new Date(this.deps.clock.now().getTime() + COMMON_REPLY_HOLD_MS);
    const outcome = await this.deps.unitOfWork.run(async (): Promise<Result<void, ReplyToCustomerError | Stopped>> => {
      const fresh = await this.load(record.id);
      if (fresh.isWithdrawn) return Err(new Stopped());
      if (fresh.ticket(ticketId)?.result.status !== 'PENDING' || fresh.status !== CommonReplyStatus.PREPARING) return Ok(undefined); // another run did it
      const heldBy = { commonReplyId: fresh.id, until: heldUntil };
      const written = await this.deps.reply.execute({ actor, ticketId, body: fresh.body, attachmentIds: copies.unwrap(), heldBy, correlationId: fresh.id });
      if (written.isErr()) return written;
      fresh.prepare(ticketId, written.unwrap().messageId);
      return this.deps.replies.save(fresh);
    });
    if (outcome.isOk()) return 'DONE';
    const error = outcome.unwrapErr();
    if (error instanceof Stopped) return 'STOPPED';
    if (!isRefusalOfTheTicket(error)) throw error; // a fault, not an answer about this ticket: the scheduler runs it all again
    return { skip: error.code };
  }

  /**
   * The ticket's own copies of the files (ADR-0076 §4): pending uploads of the author on that ticket, under the ids fixed in the record, so a run that starts
   * again finds the copies it made. Retry-safe in any order of failure: the row of a copy and the cleanup that deletes a copy nobody linked (ADR-0049 §1) are
   * written first, in one unit of work, so bytes never exist that no row names; then the bytes, which a store replaces when an id is written again, so a run
   * after a failure in between writes them again. The row takes the size and hash of its source, and the bytes kept must match them. Err: the code to skip with.
   */
  private async copyFiles(tenantId: TenantId, record: CommonReply, ticket: CommonReplyTicket): Promise<Result<string[], string>> {
    const sources = record.sourceAttachmentIds;
    if (sources.length === 0) return Ok([]);
    const { attachments, store, scheduler, limits, clock, unitOfWork } = this.deps;
    const made = new Map((await attachments.findByIds(ticket.attachmentIds)).map((attachment) => [attachment.id, attachment.toSnapshot()]));
    const originals = new Map((await attachments.findByIds(sources)).map((attachment) => [attachment.id, attachment.toSnapshot()]));
    for (const [index, copyId] of ticket.attachmentIds.entries()) {
      if (made.get(copyId)?.state === AttachmentState.LINKED) continue; // its reply was written: so were its bytes
      const source = originals.get(sources[index] as string);
      if (source === undefined || (source.state !== AttachmentState.PENDING && source.state !== AttachmentState.LINKED)) return Err('ATTACHMENT_NOT_AVAILABLE');
      if (!made.has(copyId)) {
        const now = clock.now();
        const copy = Attachment.upload(
          { id: copyId, ticketId: ticket.ticketId, agentId: record.authorId, filename: source.filename, type: source.type, size: source.size, sha256: source.sha256, scanStatus: source.scanStatus, uploadedAt: now },
          limits,
        );
        if (copy.isErr()) return Err(copy.unwrapErr().code);
        await unitOfWork.run(async () => {
          await attachments.add(copy.unwrap());
          await scheduler.schedule(purgeTaskOf(now));
          await scheduler.schedule(expireTaskOf(now));
          return Ok(undefined);
        });
      }
      const bytes = await store.open({ tenantId, attachmentId: source.id });
      if (bytes.isNone()) return Err('ATTACHMENT_NOT_AVAILABLE'); // the copy's row, without bytes, is purged with the pending uploads
      const stored = await store.put({ tenantId, attachmentId: copyId }, bytes.unwrap(), { contentType: MEDIA_TYPE_OF[source.type] });
      if (stored.sha256 !== source.sha256 || stored.size !== source.size) throw new Error('The copy of a file does not match its source'); // a broken store: retried
    }
    return Ok([...ticket.attachmentIds]);
  }

  /** Records `ticketId` SKIPPED with `code`, in a unit of work of its own (the reply's was rolled back). */
  private async recordSkip(id: string, ticketId: string, code: string): Promise<'DONE' | 'STOPPED'> {
    const outcome = await this.retryOnConflict(async () => {
      const fresh = await this.load(id);
      if (fresh.isWithdrawn) return Ok('STOPPED' as const);
      if (!fresh.skip(ticketId, code)) return Ok('DONE' as const);
      const saved = await this.deps.replies.save(fresh);
      return saved.isErr() ? saved : Ok('DONE' as const);
    });
    if (outcome === 'DONE') this.deps.logger.info('common_reply_ticket_skipped', { commonReplyId: id, ticketId, code });
    return outcome;
  }

  /**
   * Every ticket was processed: the prepared replies leave together at the end of the product's undo window from now. Each one is made due then and its delivery
   * task moved there, in ONE unit of work with the record RELEASED, so the undo finds either all of them held or all of them released. A reply that is no longer
   * SCHEDULED (its author undid it on its ticket) is left as it is.
   */
  private async release(id: string): Promise<void> {
    const { messages, scheduler, settings, clock } = this.deps;
    const released = await this.retryOnConflict(async (): Promise<Result<number | undefined, ConcurrencyError>> => {
      const fresh = await this.load(id);
      if (fresh.status !== CommonReplyStatus.PREPARING || fresh.pendingTicketIds().length > 0) return Ok(undefined); // undone, released, or another run is at it
      const product = await settings.replySettingsFor(fresh.productId);
      if (product.isNone()) throw new Error('The reply settings of the product of a common reply are not there'); // a broken directory: retried
      const now = clock.now();
      const sendAt = new Date(now.getTime() + product.unwrap().undoWindowSeconds * 1000);
      const prepared = fresh.preparedReplies();
      fresh.release(sendAt, now);
      for (const { messageId } of prepared) {
        const moved = await moveReply(messages, messageId, (message) => Promise.resolve(message.releaseAt(sendAt)));
        if (moved.isErr()) {
          if (moved.unwrapErr() instanceof ConcurrencyError) return Err(moved.unwrapErr() as ConcurrencyError);
          continue; // undone on its ticket, or already leaving: nothing to move
        }
        if (await scheduler.cancelByKey(deliveryKeyOf(messageId))) await scheduler.schedule(deliveryTaskOf(messageId, sendAt));
      }
      const saved = await this.deps.replies.save(fresh);
      return saved.isErr() ? saved : Ok(prepared.length);
    });
    if (released !== undefined) this.deps.logger.info('common_reply_released', { commonReplyId: id, replies: released });
  }

  private async load(id: string): Promise<CommonReply> {
    const found = await this.deps.replies.findById(id);
    if (found.isNone()) throw new Error('A common reply that was there is gone'); // never deleted: a broken store
    return found.unwrap();
  }

  /** Runs `work` in a unit of work, again on a fresh read when it lost the race on the record's version (three times), then throws for the scheduler. */
  private async retryOnConflict<T>(work: () => Promise<Result<T, ConcurrencyError>>): Promise<T> {
    for (let attempt = 1; ; attempt += 1) {
      const outcome = await this.deps.unitOfWork.run(work);
      if (outcome.isOk()) return outcome.unwrap();
      if (attempt >= 3) throw outcome.unwrapErr();
    }
  }
}
