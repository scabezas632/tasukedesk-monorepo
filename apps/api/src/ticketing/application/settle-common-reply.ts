import type { AppLogger } from '../../shared/application/app-logger.js';
import type { Scheduler } from '../../shared/application/scheduler.js';
import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { DomainContext, DomainContextFactory } from '../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Ok } from '../../shared/kernel/result.js';
import type { TenantId } from '../../shared/kernel/tenant-id.js';
import type { CommonReply, CommonReplySettlement } from '../domain/common-reply.js';
import type { CommonReplyRepository } from '../domain/common-reply.repository.js';
import { DeliveryStatus } from '../domain/message.js';
import type { MessageRepository } from '../domain/message.repository.js';
import { ReplyDeliveryStateError } from '../domain/ticketing.errors.js';
import { moveReply } from './load-reply.js';
import { deliveryKeyOf } from './reply-delivery-task.js';

export interface SettleCommonReplyDeps {
  readonly replies: CommonReplyRepository;
  readonly messages: MessageRepository;
  readonly scheduler: Scheduler;
  readonly unitOfWork: UnitOfWork;
  readonly contexts: DomainContextFactory;
  readonly logger: AppLogger;
}

export interface SettleCommonReplyCommand {
  readonly tenantId: TenantId;
  readonly commonReplyId: string;
}

/** How many times a write is decided again on a fresh read after it lost the race on a version. */
const ATTEMPTS = 3;

/**
 * The settling of a common reply that was undone or failed (ADR-0076 §5), run by the `ticketing.settle-common-reply` task, outside the request of the undo: one
 * prepared reply at a time is withdrawn (CANCELLED, its delivery task cancelled) and the record says what each withdrawal found. A reply that had left is SENT
 * (an e-mail cannot be taken back, ADR-0008), one whose delivery failed for good is FAILED, one that is gone is MISSING. One still SENDING is left PREPARED,
 * shown «enviándose»: its delivery ends it within its attempts (SENT, or FAILED once they run out) and then schedules the settling again
 * (`CommonReplyHolds.endDelivery`), which records that final state. Answers how many are left so.
 *
 * It only reports and tidies: no reply of the record can leave meanwhile, since its delivery finds the record withdrawn (`CommonReplyHolds`).
 */
export class SettleCommonReply {
  constructor(private readonly deps: SettleCommonReplyDeps) {}

  async execute(command: SettleCommonReplyCommand): Promise<{ readonly unsettled: number }> {
    const found = await this.deps.replies.findById(command.commonReplyId);
    if (found.isNone()) {
      this.deps.logger.warn('common_reply_missing', { commonReplyId: command.commonReplyId });
      return { unsettled: 0 };
    }
    const record = found.unwrap();
    if (!record.isWithdrawn) return { unsettled: 0 }; // never scheduled for one that is not: nothing to settle
    const ctx = this.deps.contexts.create({ actor: { type: 'SYSTEM', tenantId: command.tenantId, reason: 'common-reply' }, correlationId: record.id });
    const outcomes = new Map<string, CommonReplySettlement>();
    for (const { ticketId, messageId } of record.preparedReplies()) {
      const outcome = await this.withdraw(messageId, ctx);
      if (outcome !== undefined) outcomes.set(ticketId, outcome);
    }
    const settled = await this.record(record.id, outcomes);
    const counts = Object.fromEntries(['CANCELLED', 'SENT', 'FAILED', 'MISSING'].map((outcome) => [outcome.toLowerCase(), [...outcomes.values()].filter((each) => each === outcome).length]));
    const unsettled = settled.preparedReplies().length;
    this.deps.logger.info('common_reply_settled', { commonReplyId: record.id, ...counts, unsettled });
    return { unsettled };
  }

  /** Withdraws one prepared reply and says what it found: `undefined` while it is still being sent (or kept moving), for a later run. */
  private async withdraw(messageId: string, ctx: DomainContext): Promise<CommonReplySettlement | undefined> {
    const { messages, scheduler, unitOfWork } = this.deps;
    for (let attempt = 1; attempt <= ATTEMPTS; attempt += 1) {
      const found = await messages.findById(messageId);
      if (found.isNone()) return 'MISSING';
      const message = found.unwrap();
      switch (message.deliveryStatus) {
        case DeliveryStatus.SENT:
          return 'SENT';
        case DeliveryStatus.FAILED:
          return 'FAILED';
        case DeliveryStatus.CANCELLED:
          return 'CANCELLED';
        case DeliveryStatus.SENDING:
          return undefined;
        default:
          break;
      }
      if (message.heldBy === undefined) return 'FAILED'; // resent by an agent on its ticket after it failed: no longer the common reply's
      const withdrawn = await unitOfWork.run(async () => {
        const moved = await moveReply(messages, messageId, (reply) => Promise.resolve(reply.withdrawHeld(ctx)));
        if (moved.isErr()) return moved;
        await scheduler.cancelByKey(deliveryKeyOf(messageId));
        return Ok(undefined);
      });
      if (withdrawn.isOk()) return 'CANCELLED';
      const error = withdrawn.unwrapErr();
      if (!(error instanceof ReplyDeliveryStateError) && !(error instanceof ConcurrencyError)) throw error; // the reply vanished meanwhile: a broken store
      // its delivery claimed it, or it kept moving: read it again
    }
    return undefined;
  }

  /** Records the outcomes on a fresh read, again when the save lost the race on the version; throws for the scheduler past the attempts. */
  private async record(id: string, outcomes: ReadonlyMap<string, CommonReplySettlement>): Promise<CommonReply> {
    for (let attempt = 1; ; attempt += 1) {
      const saved = await this.deps.unitOfWork.run(async () => {
        const found = await this.deps.replies.findById(id);
        if (found.isNone()) throw new Error('A common reply that was there is gone'); // never deleted
        const record = found.unwrap();
        let changed = false;
        for (const [ticketId, outcome] of outcomes) changed = record.settle(ticketId, outcome) || changed;
        if (!changed) return Ok(record);
        const written = await this.deps.replies.save(record);
        return written.isErr() ? written : Ok(record);
      });
      if (saved.isOk()) return saved.unwrap();
      if (attempt >= ATTEMPTS) throw saved.unwrapErr();
    }
  }
}
