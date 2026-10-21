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
import type { MessageRepository } from '../domain/message.repository.js';
import { CommonReplyCancelNotAllowedError } from '../domain/ticketing.errors.js';
import type { CommonReplyNotFoundError } from '../domain/ticketing.errors.js';
import { commonReplyTaskKeyOf, settleTaskOf } from './common-reply-task.js';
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
  readonly scheduler: Scheduler;
  readonly unitOfWork: UnitOfWork;
  readonly clock: Clock;
  readonly logger: AppLogger;
}

export type CancelCommonReplyError = CommonReplyNotFoundError | CommonReplyCancelNotAllowedError | ConcurrencyError;

/** How many times the write of the record is decided again on a fresh read after it lost the race on the version (the fan-out writes it too). */
const ATTEMPTS = 3;

/**
 * The one «Deshacer» of a common reply (ADR-0076 §5), its author's only (403 to anybody else of the help desk; 404 to whoever is not of it). ONE write, so the
 * request never waits for the replies:
 *
 * - The record is marked CANCELLED, conditional on its version, the fan-out task is cancelled and the settling task scheduled, in one unit of work. No reply
 *   is claimed after that: a delivery claims a held reply in one unit of work with a write on its record conditional on RELEASED, so the claim and this write
 *   conflict and only one commits (`CommonReplyHolds.claim`); a delivery after the undo withdraws its reply. A reply claimed BEFORE the undo committed is
 *   leaving: the answer shows it PREPARED with its live state (SENDING or SENT), never as cancelled, and the settling records what it became. A run of the
 *   fan-out writing a reply when the undo committed loses the race on the record and rolls that reply back.
 * - The settling (`SettleCommonReply`, a scheduled task) then withdraws each prepared reply and records what it found; the readback shows the outcomes as they
 *   settle (a prepared one stays PREPARED, with its live delivery state, until then).
 * - Idempotent: undoing again changes nothing but schedules the settling again if it is not pending, to settle what was left; a FAILED one has nothing to undo.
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
      const now = clock.now();
      const marked = reply.cancel(agentId, now);
      if (marked.isErr()) return marked;
      await scheduler.cancelByKey(commonReplyTaskKeyOf(id)); // safe again on a retry: false once nothing is pending under it
      if (reply.isWithdrawn) await scheduler.schedule(settleTaskOf(id, now)); // the same: one settling pending at a time
      return Ok(marked.unwrap());
    });
    if (cancelled.isErr()) return cancelled;
    this.deps.logger.info('common_reply_cancelled', { commonReplyId: id, prepared: cancelled.unwrap().preparedReplies().length });
    return Ok(await viewOf(this.deps.messages, cancelled.unwrap()));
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
