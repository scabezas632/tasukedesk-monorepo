import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { TenantId } from '../../shared/kernel/tenant-id.js';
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
  readonly statuses: StatusDirectory;
  readonly unitOfWork: UnitOfWork;
}

/**
 * The side effects of a reply that reached the customer, and only of one (golden rule 4, ADR-0008): run by the consumer of `ticketing.reply-delivered`,
 * once per event (its inbox). Today: the SLA first response (kept once), the message count and the last activity of the ticket (`Ticket.replyDelivered`).
 * No status change: no ADR or document names the status a delivered reply moves a ticket to, and workflow post-actions do not exist yet; the agent moves
 * it. No notification: there is no notification channel yet. Both belong here when they exist.
 */
export class ApplyReplyDeliveredEffects {
  constructor(private readonly deps: ApplyReplyDeliveredEffectsDeps) {}

  execute(command: ApplyReplyDeliveredEffectsCommand): Promise<Result<{ applied: boolean }, TicketNotFoundError | TicketAlreadyExistsError | ConcurrencyError>> {
    const { tickets, statuses, unitOfWork } = this.deps;
    return unitOfWork.run(async (): Promise<Result<{ applied: boolean }, TicketNotFoundError | TicketAlreadyExistsError | ConcurrencyError>> => {
      const loaded = await loadTicket(tickets, command.ticketId);
      if (loaded.isErr()) return loaded;
      const ticket = loaded.unwrap();
      if (!ticket.replyDelivered(command.deliveredAt, await categoryOfTicket(statuses, ticket))) return Ok({ applied: false });
      const saved = await tickets.save(ticket);
      return saved.isErr() ? saved : Ok({ applied: true });
    });
  }
}
