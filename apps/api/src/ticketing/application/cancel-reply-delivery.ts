import type { Scheduler } from '../../shared/application/scheduler.js';
import type { MessageBodyFormat } from '../../shared/kernel/message-body.js';
import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { MessageRepository } from '../domain/message.repository.js';
import type { TicketRepository } from '../domain/ticket.repository.js';
import { ReplyCancelNotAllowedError } from '../domain/ticketing.errors.js';
import type { MessageNotFoundError, ReplyDeliveryStateError, ReplyInCommonReplyError, TicketNotFoundError } from '../domain/ticketing.errors.js';
import { loadReplyOf, moveReply } from './load-reply.js';
import { deliveryKeyOf } from './reply-delivery-task.js';
import type { TicketAccessPolicy } from './ticket-access.policy.js';

export interface CancelReplyDeliveryCommand {
  readonly actor: ActorRef;
  readonly ticketId: string;
  readonly messageId: string;
  readonly correlationId?: string;
}

export interface CancelReplyDeliveryDeps {
  readonly tickets: TicketRepository;
  readonly messages: MessageRepository;
  readonly access: TicketAccessPolicy;
  readonly scheduler: Scheduler;
  readonly unitOfWork: UnitOfWork;
  readonly contexts: DomainContextFactory;
}

export type CancelReplyDeliveryError = TicketNotFoundError | MessageNotFoundError | ReplyCancelNotAllowedError | ReplyInCommonReplyError | ReplyDeliveryStateError | ConcurrencyError;

/**
 * The undo (ADR-0008, docs/04): the author of a reply cancels it while it is `SCHEDULED`. Cancel and send race on the same conditional update (the message
 * version): the scheduler's claim and this cancel cannot both win, and the loser decides again on what the winner left. The pending delivery task is
 * cancelled in the same unit of work (the handler would find the reply CANCELLED anyway). The text comes back for the author to edit and send again. A reply
 * a common reply holds is refused (`ReplyInCommonReplyError`, ADR-0076 §5): its undo is the common reply's.
 */
export class CancelReplyDelivery {
  constructor(private readonly deps: CancelReplyDeliveryDeps) {}

  async execute(command: CancelReplyDeliveryCommand): Promise<Result<{ messageId: string; body: string; bodyFormat: MessageBodyFormat }, CancelReplyDeliveryError>> {
    const { messages, scheduler, unitOfWork, contexts } = this.deps;
    const found = await loadReplyOf(this.deps, command.actor, command.ticketId, command.messageId);
    if (found.isErr()) return found;
    const { message: reply } = found.unwrap();
    if (command.actor.type !== 'AGENT') return Err(new ReplyCancelNotAllowedError());
    const agentId = command.actor.agentId;
    const ctx = contexts.create({ actor: command.actor, correlationId: command.correlationId });
    return unitOfWork.run(async (): Promise<Result<{ messageId: string; body: string; bodyFormat: MessageBodyFormat }, CancelReplyDeliveryError>> => {
      const cancelled = await moveReply(messages, reply.id, (message) => Promise.resolve(message.cancelDelivery(agentId, ctx)));
      if (cancelled.isErr()) return cancelled;
      await scheduler.cancelByKey(deliveryKeyOf(reply.id));
      const { body, bodyFormat } = cancelled.unwrap().toSnapshot();
      return Ok({ messageId: reply.id, body, bodyFormat }); // ADR-0087 §4: the author edits it again in the format it was written in
    });
  }
}
