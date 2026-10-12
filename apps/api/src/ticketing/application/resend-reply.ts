import type { Scheduler } from '../../shared/application/scheduler.js';
import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { MessageRepository } from '../domain/message.repository.js';
import type { TicketRepository } from '../domain/ticket.repository.js';
import { MailboxReadOnlyError, ReplyDeliveryInProgressError, ReplyDeliveryStateError, ReplyNotAllowedError } from '../domain/ticketing.errors.js';
import type { MessageNotFoundError, TicketNotFoundError, TicketNotModifiableError } from '../domain/ticketing.errors.js';
import type { CustomerChannelCheck } from './customer-channel-check.js';
import { categoryOfTicket } from './load-ticket.js';
import { loadReplyOf, moveReply } from './load-reply.js';
import type { StatusDirectory } from './ports/status.directory.js';
import { deliveryTaskOf } from './reply-delivery-task.js';
import type { TicketAccessPolicy } from './ticket-access.policy.js';

export interface ResendReplyCommand {
  readonly actor: ActorRef;
  readonly ticketId: string;
  readonly messageId: string;
  readonly correlationId?: string;
}

export interface ResendReplyDeps {
  readonly tickets: TicketRepository;
  readonly messages: MessageRepository;
  readonly statuses: StatusDirectory;
  readonly access: TicketAccessPolicy;
  readonly scheduler: Scheduler;
  readonly unitOfWork: UnitOfWork;
  readonly contexts: DomainContextFactory;
  /** Whether the ticket's mailbox is READ_ONLY (decision of 2026-10-12); without it, no mailbox is. */
  readonly channelCheck?: CustomerChannelCheck;
}

export type ResendReplyError = TicketNotFoundError | MessageNotFoundError | ReplyNotAllowedError | MailboxReadOnlyError | TicketNotModifiableError | ReplyDeliveryStateError | ReplyDeliveryInProgressError | ConcurrencyError;

/**
 * «Reenviar» (ADR-0048 §9): a member of the ticket's owner help desk team, with the policy of `ReplyToCustomer` (golden rule 1), sends a FAILED reply again:
 * the same message back to `SCHEDULED`, due at once (no window: the text was reviewed), with a new delivery task in the same unit of work.
 *
 * Never two deliveries of one reply: the task is scheduled under the reply's dedupe key BEFORE the reply moves. When a task still holds the key (the one of
 * the failed delivery, not yet recorded as over, or the one of a concurrent resend), the scheduler answers it was already there and the resend is refused
 * (`ReplyDeliveryInProgressError`), its unit of work rolled back: the reply stays FAILED. Two resends at once race on the key and on the reply's version.
 */
export class ResendReply {
  constructor(private readonly deps: ResendReplyDeps) {}

  async execute(command: ResendReplyCommand): Promise<Result<{ messageId: string; sendAt: Date }, ResendReplyError>> {
    const { messages, statuses, access, scheduler, unitOfWork, contexts } = this.deps;
    const found = await loadReplyOf(this.deps, command.actor, command.ticketId, command.messageId);
    if (found.isErr()) return found;
    const { ticket, message: reply } = found.unwrap();
    if (!access.canReplyToCustomer(command.actor, ticket)) return Err(new ReplyNotAllowedError());
    const repliable = ticket.ensureRepliable(await categoryOfTicket(statuses, ticket));
    if (repliable.isErr()) return repliable;
    if (reply.deliveryStatus !== 'FAILED') return Err(new ReplyDeliveryStateError(reply.deliveryStatus));
    if (await this.deps.channelCheck?.isReadOnly(ticket.toSnapshot())) return Err(new MailboxReadOnlyError());
    const ctx = contexts.create({ actor: command.actor, correlationId: command.correlationId });
    return unitOfWork.run(async (): Promise<Result<{ messageId: string; sendAt: Date }, ResendReplyError>> => {
      const task = await scheduler.schedule(deliveryTaskOf(reply.id, ctx.now));
      if (!task.created) return Err(new ReplyDeliveryInProgressError()); // the task that holds the reply is not ours: rolled back, nothing moves
      const resent = await moveReply(messages, reply.id, (message) => Promise.resolve(message.resend(ctx)));
      if (resent.isErr()) return resent;
      return Ok({ messageId: reply.id, sendAt: ctx.now });
    });
  }
}
