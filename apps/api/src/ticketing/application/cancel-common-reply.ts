import type { AppLogger } from '../../shared/application/app-logger.js';
import type { Scheduler } from '../../shared/application/scheduler.js';
import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { Clock } from '../../shared/kernel/clock.js';
import { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { CommonReply } from '../domain/common-reply.js';
import type { CommonReplyRepository } from '../domain/common-reply.repository.js';
import { DeliveryStatus } from '../domain/message.js';
import type { MessageRepository } from '../domain/message.repository.js';
import { CommonReplyCancelNotAllowedError, ReplyDeliveryStateError } from '../domain/ticketing.errors.js';
import type { CommonReplyNotFoundError } from '../domain/ticketing.errors.js';
import type { CancelReplyDelivery } from './cancel-reply-delivery.js';
import { commonReplyTaskKeyOf } from './common-reply-task.js';
import { loadCommonReplyOf, viewOf } from './get-common-reply.js';
import type { CommonReplyView } from './get-common-reply.js';

export interface CancelCommonReplyCommand {
  readonly actor: ActorRef;
  readonly commonReplyId: string;
  readonly correlationId?: string;
}

export interface CancelCommonReplyDeps {
  readonly replies: CommonReplyRepository;
  readonly messages: MessageRepository;
  readonly cancelReply: Pick<CancelReplyDelivery, 'execute'>;
  readonly scheduler: Scheduler;
  readonly unitOfWork: UnitOfWork;
  readonly clock: Clock;
  readonly logger: AppLogger;
}

export type CancelCommonReplyError = CommonReplyNotFoundError | CommonReplyCancelNotAllowedError | ConcurrencyError;

/** How many times a write of the record is decided again on a fresh read after it lost the race on the version (the fan-out writes it too). */
const ATTEMPTS = 3;

/**
 * The one «Deshacer» of a common reply (ADR-0076 §5), its author's only (403 to anybody else of the help desk; 404 to whoever is not of it).
 *
 * 1. The record is marked CANCELLED, conditional on its version, and the fan-out task is cancelled: from then on no run writes another reply, and a run that was
 *    writing one when the undo committed loses the race on the record and rolls that reply back.
 * 2. Every reply written (held while preparing, or released) is undone through `CancelReplyDelivery`, as its author would on its ticket: each one races its own
 *    delivery on the message, so one that already left is told apart and recorded SENT (an e-mail cannot be taken back, ADR-0008). Effects follow
 *    `ReplyDelivered` only (golden rule 4), so a cancelled reply left nothing to revert.
 * 3. What each undo found is recorded. Idempotent: undoing again settles what a failed earlier undo left, and changes nothing else.
 */
export class CancelCommonReply {
  constructor(private readonly deps: CancelCommonReplyDeps) {}

  async execute(command: CancelCommonReplyCommand): Promise<Result<CommonReplyView, CancelCommonReplyError>> {
    const { replies, scheduler, clock } = this.deps;
    const loaded = await loadCommonReplyOf(replies, command.actor, command.commonReplyId);
    if (loaded.isErr()) return loaded;
    const id = loaded.unwrap().id;
    if (command.actor.type !== 'AGENT' || command.actor.agentId !== loaded.unwrap().authorId) return Err(new CommonReplyCancelNotAllowedError());
    const agentId = command.actor.agentId;

    const cancelled = await this.write(id, async (reply) => {
      const marked = reply.cancel(agentId, clock.now());
      if (marked.isErr()) return marked;
      await scheduler.cancelByKey(commonReplyTaskKeyOf(id));
      return Ok(marked.unwrap());
    });
    if (cancelled.isErr()) return cancelled;

    const outcomes = new Map<string, 'CANCELLED' | 'SENT'>();
    for (const { ticketId, messageId } of cancelled.unwrap().preparedReplies()) {
      const outcome = await this.undo(command, ticketId, messageId, id);
      if (outcome !== undefined) outcomes.set(ticketId, outcome);
    }
    const settled = await this.write(id, (reply) => {
      let changed = false;
      for (const [ticketId, outcome] of outcomes) changed = reply.settle(ticketId, outcome) || changed;
      return Promise.resolve(Ok(changed));
    });
    if (settled.isErr()) return settled;
    this.deps.logger.info('common_reply_cancelled', { commonReplyId: id, cancelled: [...outcomes.values()].filter((o) => o === 'CANCELLED').length, sent: [...outcomes.values()].filter((o) => o === 'SENT').length });
    return Ok(await viewOf(this.deps.messages, settled.unwrap()));
  }

  /** Undoes one reply as its author: CANCELLED, SENT when it had already left the queue, `undefined` when it could not be decided (left for an undo again). */
  private async undo(command: CancelCommonReplyCommand, ticketId: string, messageId: string, commonReplyId: string): Promise<'CANCELLED' | 'SENT' | undefined> {
    const result = await this.deps.cancelReply.execute({ actor: command.actor, ticketId, messageId, correlationId: command.correlationId ?? commonReplyId });
    if (result.isOk()) return 'CANCELLED';
    const error = result.unwrapErr();
    if (!(error instanceof ReplyDeliveryStateError)) {
      this.deps.logger.warn('common_reply_undo_undecided', { commonReplyId, messageId, code: error.code });
      return undefined;
    }
    const found = await this.deps.messages.findById(messageId);
    return found.isSome() && found.unwrap().deliveryStatus === DeliveryStatus.CANCELLED ? 'CANCELLED' : 'SENT'; // undone on its ticket already, or it left
  }

  /** Applies `change` to a fresh read and saves it, in a unit of work, again on a fresh read when the save lost the race on the version. */
  private async write<E>(id: string, change: (reply: CommonReply) => Promise<Result<boolean, E>>): Promise<Result<CommonReply, E | ConcurrencyError>> {
    for (let attempt = 1; ; attempt += 1) {
      const outcome = await this.deps.unitOfWork.run(async (): Promise<Result<CommonReply, E | ConcurrencyError>> => {
        const found = await this.deps.replies.findById(id);
        if (found.isNone()) throw new Error('A common reply that was there is gone'); // never deleted
        const reply = found.unwrap();
        const changed = await change(reply);
        if (changed.isErr()) return changed;
        if (!changed.unwrap()) return Ok(reply);
        const saved = await this.deps.replies.save(reply);
        return saved.isErr() ? saved : Ok(reply);
      });
      if (outcome.isOk() || !(outcome.unwrapErr() instanceof ConcurrencyError) || attempt >= ATTEMPTS) return outcome;
    }
  }
}
