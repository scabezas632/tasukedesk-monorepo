import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import { Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { TenantId } from '../../shared/kernel/tenant-id.js';
import type { MessageRepository } from '../domain/message.repository.js';
import type { TicketRepository } from '../domain/ticket.repository.js';
import type { TicketAlreadyExistsError, TicketNotFoundError } from '../domain/ticketing.errors.js';
import { categoryOfTicket, loadTicket } from './load-ticket.js';
import type { StatusDirectory } from './ports/status.directory.js';

export interface ApplyReplyDeliveredEffectsCommand {
  readonly tenantId: TenantId;
  readonly ticketId: string;
  readonly messageId: string;
  /** When the reply was delivered: the instant of `ReplyDelivered`. */
  readonly deliveredAt: Date;
}

export interface ApplyReplyDeliveredEffectsDeps {
  readonly tickets: TicketRepository;
  readonly messages: MessageRepository;
  readonly statuses: StatusDirectory;
  readonly unitOfWork: UnitOfWork;
  readonly contexts: DomainContextFactory;
}

export type ApplyReplyDeliveredEffectsError = TicketNotFoundError | TicketAlreadyExistsError | ConcurrencyError;

/**
 * The side effects of a reply that reached the customer, and only of one (golden rule 4, ADR-0008): run by the consumer of `ticketing.reply-delivered`.
 * Today: the SLA first response (kept once), the message count and the last activity of the ticket (`Ticket.replyDelivered`). They are applied ONCE per reply:
 * the reply records that they were (`takeDeliveryEffects`) in the same unit of work as the ticket, so an event that arrives again, or a handler that runs
 * again after a commit it could not acknowledge, changes nothing. A message that is not a SENT reply of the ticket applies nothing.
 * No status change: no ADR or document names the status a delivered reply moves a ticket to, and workflow post-actions do not exist yet; the agent moves
 * it. No notification: there is no notification channel yet. Both belong here when they exist.
 */
export class ApplyReplyDeliveredEffects {
  constructor(private readonly deps: ApplyReplyDeliveredEffectsDeps) {}

  execute(command: ApplyReplyDeliveredEffectsCommand): Promise<Result<{ applied: boolean }, ApplyReplyDeliveredEffectsError>> {
    const { tickets, messages, statuses, unitOfWork, contexts } = this.deps;
    const ctx = contexts.create({ actor: { type: 'SYSTEM', tenantId: command.tenantId, reason: 'reply-delivered-effects' } });
    return unitOfWork.run(async (): Promise<Result<{ applied: boolean }, ApplyReplyDeliveredEffectsError>> => {
      const loaded = await loadTicket(tickets, command.ticketId);
      if (loaded.isErr()) return loaded;
      const ticket = loaded.unwrap();
      const found = await messages.findById(command.messageId);
      if (found.isNone() || found.unwrap().ticketId !== ticket.id) return Ok({ applied: false });
      const reply = found.unwrap();
      if (!reply.takeDeliveryEffects(ctx)) return Ok({ applied: false });
      const savedReply = await messages.save(reply);
      if (savedReply.isErr()) return savedReply;
      if (!ticket.replyDelivered(command.deliveredAt, await categoryOfTicket(statuses, ticket))) return Ok({ applied: false });
      const saved = await tickets.save(ticket);
      return saved.isErr() ? saved : Ok({ applied: true });
    });
  }
}
