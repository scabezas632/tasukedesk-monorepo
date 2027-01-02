import type { Scheduler } from '../../shared/application/scheduler.js';
import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { MessageRepository } from '../domain/message.repository.js';
import type { TicketRepository } from '../domain/ticket.repository.js';
import { ReplySendNowNotAllowedError, TicketNotModifiableError } from '../domain/ticketing.errors.js';
import type { MessageNotFoundError, ReplyDeliveryStateError, TicketNotFoundError } from '../domain/ticketing.errors.js';
import { loadReplyOf, moveReply } from './load-reply.js';
import { deliveryKeyOf, deliveryTaskOf } from './reply-delivery-task.js';
import type { TicketAccessPolicy } from './ticket-access.policy.js';

export interface SendReplyNowCommand {
  readonly actor: ActorRef;
  readonly ticketId: string;
  readonly messageId: string;
  readonly correlationId?: string;
}

export interface SendReplyNowDeps {
  readonly tickets: TicketRepository;
  readonly messages: MessageRepository;
  readonly access: TicketAccessPolicy;
  readonly scheduler: Scheduler;
  readonly unitOfWork: UnitOfWork;
  readonly contexts: DomainContextFactory;
}

export type SendReplyNowError = TicketNotFoundError | TicketNotModifiableError | MessageNotFoundError | ReplySendNowNotAllowedError | ReplyDeliveryStateError | ConcurrencyError;

/**
 * "Enviar ahora" (ADR-0008, docs/04): the author of a reply ends its undo window while it is `SCHEDULED`. The reply becomes due now and its one delivery task
 * (by its dedupe key) is moved to now, in one unit of work. Nothing else changes: the delivery is still the only fact and the only trigger of the side effects
 * (golden rule 4), and the scheduler's claim races an undo on the same conditional update. A task the scheduler already started is left alone: the reply is
 * leaving anyway. Who may do it is who may undo it: only the author, never the customer. A reply a common reply holds keeps its time and leaves with the others
 * (owner decision of 2026-10-21): the answer is when that is, and its task is moved to it (no earlier).
 */
export class SendReplyNow {
  constructor(private readonly deps: SendReplyNowDeps) {}

  async execute(command: SendReplyNowCommand): Promise<Result<{ messageId: string; sendAt: Date }, SendReplyNowError>> {
    const { messages, scheduler, unitOfWork, contexts } = this.deps;
    const found = await loadReplyOf(this.deps, command.actor, command.ticketId, command.messageId);
    if (found.isErr()) return found;
    const { ticket, message: reply } = found.unwrap();
    if (command.actor.type !== 'AGENT') return Err(new ReplySendNowNotAllowedError());
    if (ticket.frozen) return Err(new TicketNotModifiableError('FROZEN')); // ADR-0191 §5
    const agentId = command.actor.agentId;
    const ctx = contexts.create({ actor: command.actor, correlationId: command.correlationId });
    return unitOfWork.run(async (): Promise<Result<{ messageId: string; sendAt: Date }, SendReplyNowError>> => {
      const moved = await moveReply(messages, reply.id, (message) => Promise.resolve(message.sendNow(agentId, ctx)));
      if (moved.isErr()) return moved;
      const sendAt = moved.unwrap().toSnapshot().reply?.sendAt ?? ctx.now;
      if (await scheduler.cancelByKey(deliveryKeyOf(reply.id))) await scheduler.schedule(deliveryTaskOf(reply.id, sendAt));
      return Ok({ messageId: reply.id, sendAt });
    });
  }
}
