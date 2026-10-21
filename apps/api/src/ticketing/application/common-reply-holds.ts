import type { AppLogger } from '../../shared/application/app-logger.js';
import type { Scheduler } from '../../shared/application/scheduler.js';
import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { DomainContext } from '../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { CommonReplyStatus } from '../domain/common-reply.js';
import type { CommonReplyRepository } from '../domain/common-reply.repository.js';
import type { Message, ReplyHold } from '../domain/message.js';
import type { MessageRepository } from '../domain/message.repository.js';
import { ReplyDeliveryStateError } from '../domain/ticketing.errors.js';
import type { MessageNotFoundError } from '../domain/ticketing.errors.js';
import { commonReplyTaskKeyOf, settleTaskOf } from './common-reply-task.js';
import { moveReply } from './load-reply.js';

/** What the delivery of a held reply does: send it now, wait until an instant (without spending an attempt), or nothing (it was withdrawn). */
export type HoldDecision = { readonly kind: 'SEND' } | { readonly kind: 'WAIT'; readonly until: Date } | { readonly kind: 'WITHDRAWN' };

/** What the delivery gets: the reply claimed (SENDING, for the channel), a wait, or nothing to send (withdrawn, or no longer SCHEDULED: its author undid it). */
export type HeldClaim = { readonly kind: 'CLAIMED'; readonly message: Message } | { readonly kind: 'WAIT'; readonly until: Date } | { readonly kind: 'WITHDRAWN' } | { readonly kind: 'GONE' };

/** The record was no longer RELEASED when the claim wrote it: decided again, and thrown (for the runner to log and retry) once the attempts ran out. */
class NotReleased extends Error {
  constructor() {
    super('The common reply was no longer RELEASED when its reply was claimed');
    this.name = 'NotReleased';
  }
}

export interface CommonReplyHoldsDeps {
  readonly replies: CommonReplyRepository;
  readonly messages: MessageRepository;
  readonly scheduler: Scheduler;
  readonly unitOfWork: UnitOfWork;
  readonly logger: AppLogger;
}

/** How many times the decision is taken again on a fresh read after its write lost the race on a version (the fan-out and the undo write the record too). */
const ATTEMPTS = 3;

/**
 * The delivery-time check of a reply held by a common reply (ADR-0076 §5, decision of 2026-10-21: no customer receives a reply outside the joint send). The
 * delivery asks it before it claims the reply, so no reply of a common reply leaves unless its record was RELEASED, whatever the state of any other task:
 *
 * - RELEASED: it is sent at the shared instant, the record's `sendAt` (it waits for it, if its task came early).
 * - CANCELLED or FAILED: it is withdrawn (CANCELLED, as an undo) and the settling is scheduled. So the undo only has to mark the record: a reply whose delivery
 *   comes before the settling is never sent.
 * - PREPARING before its hold ends: it waits for the hold (the release moves it to the shared instant).
 * - PREPARING once its hold ended: the fan-out never released it. The common reply FAILS (its fan-out task cancelled), and the reply is withdrawn, never sent
 *   alone, so the agent can send it again. Failing races the release on the record's version: exactly one of them wins.
 *
 * Nothing here is an effect of a delivery: those follow `ReplyDelivered` only (golden rule 4), and a withdrawn reply had none.
 */
export class CommonReplyHolds {
  constructor(private readonly deps: CommonReplyHoldsDeps) {}

  /**
   * Decides, then claims a reply that may leave (`SCHEDULED → SENDING`) in ONE unit of work with a write on its record conditional on RELEASED, so the claim
   * and the undo (which writes the record too) conflict and exactly one of them commits: an undo first makes the claim decide again (and withdraw the reply);
   * a claim first makes the undo see the reply SENDING, never cancelled. The driver re-runs a unit of work that hit a write conflict, so the claims of one
   * record queue up on it instead of failing; the scheduler runs a few at a time per replica.
   */
  async claim(message: Message, ctx: DomainContext): Promise<HeldClaim> {
    const hold = message.heldBy as ReplyHold; // only a held reply comes here
    for (let attempt = 1; ; attempt += 1) {
      const decision = await this.decide(message, ctx);
      if (decision.kind !== 'SEND') return decision;
      const claimed = await this.deps.unitOfWork.run(async (): Promise<Result<Message, unknown>> => {
        if (!(await this.deps.replies.touchReleased(hold.commonReplyId))) return Err(new NotReleased());
        return moveReply(this.deps.messages, message.id, (reply) => Promise.resolve(reply.startSending()));
      });
      if (claimed.isOk()) return { kind: 'CLAIMED', message: claimed.unwrap() };
      const error = claimed.unwrapErr();
      if (error instanceof ReplyDeliveryStateError) return { kind: 'GONE' };
      if (!(error instanceof NotReleased) || attempt >= ATTEMPTS) throw error; // the version kept moving, or the message vanished: the runner retries
    }
  }

  /**
   * The delivery of a held reply ends (SENT or FAILED): `change` is applied and, in the same unit of work, the settling is scheduled unless a write on the
   * record proves it still RELEASED, so the outcome of a reply the settling found still SENDING is recorded as its delivery ends it; the settling never waits
   * on it.
   */
  async endDelivery<E>(messageId: string, hold: ReplyHold, now: Date, change: (message: Message) => Result<void, E>): Promise<Result<Message, E | MessageNotFoundError | ConcurrencyError>> {
    return this.deps.unitOfWork.run(async () => {
      const moved = await moveReply(this.deps.messages, messageId, (message) => Promise.resolve(change(message)));
      if (moved.isErr()) return moved;
      // A write, not a read: a read could come from a snapshot taken before an undo that committed meanwhile (and whose settling already found this reply
      // SENDING). The write conflicts with that undo, so either the record is still RELEASED when this commits, or the settling is scheduled again.
      if (!(await this.deps.replies.touchReleased(hold.commonReplyId))) await this.deps.scheduler.schedule(settleTaskOf(hold.commonReplyId, now));
      return moved;
    });
  }

  async decide(message: Message, ctx: DomainContext): Promise<HoldDecision> {
    const hold = message.heldBy;
    if (hold === undefined) return { kind: 'SEND' };
    for (let attempt = 1; ; attempt += 1) {
      const decided = await this.deps.unitOfWork.run(() => this.decideOnce(message, hold, ctx));
      if (decided.isOk()) {
        const { decision, failed } = decided.unwrap();
        if (failed) this.deps.logger.warn('common_reply_failed', { commonReplyId: hold.commonReplyId, messageId: message.id });
        return decision;
      }
      if (attempt >= ATTEMPTS) throw decided.unwrapErr(); // still racing: the delivery runs again
    }
  }

  private async decideOnce(message: Message, hold: ReplyHold, ctx: DomainContext): Promise<Result<{ decision: HoldDecision; failed: boolean }, ConcurrencyError>> {
    const { replies, scheduler } = this.deps;
    const found = await replies.findById(hold.commonReplyId);
    if (found.isNone()) throw new Error('The common reply that holds a reply is gone'); // never deleted: a broken store
    const record = found.unwrap();
    const now = ctx.now;
    if (record.status === CommonReplyStatus.RELEASED) {
      const due = record.toSnapshot().sendAt ?? now; // the shared instant: never earlier, whatever moved this reply (a release after its hold, «Enviar ahora»)
      return Ok({ decision: due.getTime() > now.getTime() ? { kind: 'WAIT', until: due } : { kind: 'SEND' }, failed: false });
    }
    let failed = false;
    if (record.status === CommonReplyStatus.PREPARING) {
      if (now.getTime() < hold.until.getTime()) return Ok({ decision: { kind: 'WAIT', until: hold.until }, failed: false });
      record.fail(now);
      const saved = await replies.save(record);
      if (saved.isErr()) return saved;
      await scheduler.cancelByKey(commonReplyTaskKeyOf(record.id));
      failed = true;
    }
    await scheduler.schedule(settleTaskOf(record.id, now));
    const withdrawn = await moveReply(this.deps.messages, message.id, (reply) => Promise.resolve(reply.withdrawHeld(ctx)));
    if (withdrawn.isErr()) {
      const error = withdrawn.unwrapErr();
      if (error instanceof ConcurrencyError) return Err(error); // the reply kept moving: decided again
      if (!(error instanceof ReplyDeliveryStateError)) throw error; // the reply vanished: a broken store
    }
    return Ok({ decision: { kind: 'WITHDRAWN' }, failed }); // or no longer SCHEDULED (its author undid it on its ticket): nothing left to withdraw
  }
}
