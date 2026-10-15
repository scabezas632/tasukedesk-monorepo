import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import type { DomainContext, DomainContextFactory } from '../../shared/kernel/domain-context.js';
import { Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { TenantId } from '../../shared/kernel/tenant-id.js';
import type { MessageRepository } from '../domain/message.repository.js';
import type { Ticket } from '../domain/ticket.js';
import type { TicketRepository } from '../domain/ticket.repository.js';
import { MessageVisibility, TicketStateType } from '../domain/ticket-vocabulary.js';
import type { TicketAlreadyExistsError, TicketNotFoundError } from '../domain/ticketing.errors.js';
import { categoryOfTicket, loadTicket } from './load-ticket.js';
import type { OpenEscalationsReader } from './ports/open-escalations.reader.js';
import type { StatusDirectory } from './ports/status.directory.js';
import type { WorkflowDirectory } from './ports/workflow.directory.js';
import type { TicketSlaKeeper } from './ticket-sla-keeper.js';

export interface ApplyReplyDeliveredEffectsCommand {
  readonly tenantId: TenantId;
  readonly ticketId: string;
  readonly messageId: string;
  /** When the reply was delivered: the instant of `ReplyDelivered`, stamped by our clock (`ctx.now`), never the provider's, like the instants it is compared with. */
  readonly deliveredAt: Date;
}

export interface ApplyReplyDeliveredEffectsDeps {
  readonly tickets: TicketRepository;
  readonly messages: MessageRepository;
  readonly statuses: StatusDirectory;
  readonly workflows: WorkflowDirectory;
  readonly unitOfWork: UnitOfWork;
  readonly contexts: DomainContextFactory;
  /** The customer's SLA clocks (ADR-0058): the first response is met here, and the pause of the move to WAITING_CUSTOMER starts here. */
  readonly sla: TicketSlaKeeper;
  /** Whether the ticket is still escalated when a reply marked «Esperar respuesta del cliente» is delivered (ADR-0058 §3). */
  readonly escalations: OpenEscalationsReader;
}

export type ApplyReplyDeliveredEffectsError = TicketNotFoundError | TicketAlreadyExistsError | ConcurrencyError;

/**
 * The side effects of a reply that reached the customer, and only of one (golden rule 4, ADR-0008): run by the consumer of `ticketing.reply-delivered`.
 * Today: the SLA first response (kept once), the message count and the last activity of the ticket (`Ticket.replyDelivered`). They are applied ONCE per reply:
 * the reply records that they were (`takeDeliveryEffects`) in the same unit of work as the ticket, so an event that arrives again, or a handler that runs
 * again after a commit it could not acknowledge, changes nothing. A message that is not a SENT reply of the ticket applies nothing.
 * And the status (P18): a ticket the help desk was working (NEW or OPEN category) now waits for its customer, in the product's waiting status (the earliest
 * active WAITING_CUSTOMER one), as a change of status of the SYSTEM in the same unit of work. A ticket parked elsewhere (ON_HOLD), already waiting or
 * SOLVED stays where it is, and so does one the customer answered, or whose status changed, after the delivery (the effects run later than it). A system move follows no edge, but the ticket must be able to leave the status: one its workflow version does not reference
 * is not entered. No notification: there is no notification channel yet; it belongs here when it exists.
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
      let wrote: boolean | undefined;
      const customerWroteSince = async (): Promise<boolean> => (wrote ??= await this.customerWroteSince(ticket, command.deliveredAt));
      await this.awaitCustomer(ticket, command.deliveredAt, customerWroteSince, ctx);
      if (reply.awaitsCustomerReply && !(await customerWroteSince()) && (await this.deps.escalations.hasOpenEscalations(ticket.id))) ticket.pauseSlaUntilCustomerWrites();
      await this.deps.sla.keep(ticket, ctx); // the first response is met at the delivery; the move to WAITING_CUSTOMER, or the marked reply, pauses the clocks
      const saved = await tickets.save(ticket);
      return saved.isErr() ? saved : Ok({ applied: true });
    });
  }

  /**
   * P18: the move to the product's waiting status, when the ticket is where the help desk works it, its workflow version knows that status and the reply is
   * still the last word: the customer has not written since it was delivered (asked of the PUBLIC messages, which the store narrows at the query).
   */
  private async awaitCustomer(ticket: Ticket, deliveredAt: Date, customerWroteSince: () => Promise<boolean>, ctx: DomainContext): Promise<void> {
    const { productId, ticketState: state } = ticket;
    if (productId === null || state.type !== TicketStateType.PRODUCT) return;
    const target = await this.deps.statuses.waitingCustomerStatusOf(productId);
    if (target.isNone() || !(await this.deps.workflows.referencesStatus(productId, state.workflowVersion, target.unwrap().statusId))) return;
    // The products context answers an active status of category WAITING_CUSTOMER: a refusal is a bug of ours, never an outcome.
    ticket.awaitCustomer(target.unwrap(), { deliveredAt, customerWroteSince: await customerWroteSince() }, ctx).unwrap();
  }

  /** Whether the customer wrote after the delivery (asked of the PUBLIC messages, which the store narrows at the query): then the reply is not the last word. */
  private async customerWroteSince(ticket: Ticket, deliveredAt: Date): Promise<boolean> {
    const thread = await this.deps.messages.findByTicket(ticket.id, { visibility: MessageVisibility.PUBLIC });
    return thread.some((message) => message.writtenByCustomerSince(deliveredAt));
  }
}
