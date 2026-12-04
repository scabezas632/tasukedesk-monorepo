import type { AppLogger } from '../../shared/application/app-logger.js';
import type { EventRecorder } from '../../shared/application/event-recorder.js';
import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import type { DomainContext, DomainContextFactory } from '../../shared/kernel/domain-context.js';
import { eventOf } from '../../shared/kernel/event-factory.js';
import { Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { TenantId } from '../../shared/kernel/tenant-id.js';
import { normalizedAddress } from '../domain/email-conversation.js';
import type { EmailConversationRepository } from '../domain/email-conversation.repository.js';
import type { Message } from '../domain/message.js';
import type { MessageRepository } from '../domain/message.repository.js';
import type { Ticket } from '../domain/ticket.js';
import type { TicketRepository } from '../domain/ticket.repository.js';
import { MessageVisibility, TicketStateType } from '../domain/ticket-vocabulary.js';
import type { TicketAlreadyExistsError, TicketNotFoundError } from '../domain/ticketing.errors.js';
import { TICKET_PARTICIPANTS_CHANGED } from './change-ticket-participants.js';
import { categoryOfTicket, loadTicket } from './load-ticket.js';
import { copyOfReply, copyRoomOf } from './reply-copy.js';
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
  /**
   * The e-mail conversations (ADR-0141 §3): the copy changes of a reply are applied to the ticket's here, and with `events` they record the activity. Without
   * them, a reply's copy changes are not applied.
   */
  readonly conversations?: EmailConversationRepository;
  readonly events?: EventRecorder;
  readonly logger?: AppLogger;
}

export type ApplyReplyDeliveredEffectsError = TicketNotFoundError | TicketAlreadyExistsError | ConcurrencyError;

/**
 * The side effects of a reply that reached the customer, and only of one (golden rule 4, ADR-0008): run by the consumer of `ticketing.reply-delivered`.
 * Today: the SLA first response (kept once), the message count and the last activity of the ticket (`Ticket.replyDelivered`). They are applied ONCE per reply:
 * the reply records that they were (`takeDeliveryEffects`) in the same unit of work as the ticket, so an event that arrives again, or a handler that runs
 * again after a commit it could not acknowledge, changes nothing. A message that is not a SENT reply of the ticket applies nothing.
 * ADR-0141 §3, §5, §7: the copy changes the reply carried are applied to the e-mail conversation of the ticket, the addresses the e-mail went to stop awaiting
 * their first reply, and ONE `ticketing.ticket-participants-changed` (counts only) is recorded with the reply's author as its actor, in the same unit of work.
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
      await this.applyCopyChange(ticket, reply, ctx);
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
   * ADR-0141 §3, §5, §7: the delivery applies the reply's copy changes to the conversation of its e-mail ticket (a ticket without one has no copy: nothing). Removals
   * first, then the additions the e-mail went to (the copy the reply recorded when it was delivered: an addition its delivery left out, a support mailbox or one past
   * the cap, stays out) one by one while they fit in the 50: an address that came in the headers since can fill the copy, and then the ones that do not fit are left
   * out and an operator is warned with ids only. The addresses the e-mail went to (`To` and that copy) stop awaiting their first reply, and no other: one added after
   * it left still awaits. A reply delivered before its copy was recorded is taken to have left with the copy it would leave with now. A conflict on the conversation fails the unit of work: the event is delivered again and the reply's own mark rolls back with it.
   */
  private async applyCopyChange(ticket: Ticket, reply: Message, ctx: DomainContext): Promise<void> {
    const { conversations, events } = this.deps;
    if (conversations === undefined || events === undefined) return;
    const found = await conversations.findByTicket(ticket.id);
    if (found.isNone()) return;
    const conversation = found.unwrap();
    const contact = ticket.toSnapshot().contact.email;
    const change = reply.copyChange;
    const sentCopy = reply.deliveredCopy;
    const wentTo = [contact, ...(sentCopy ?? copyOfReply(conversation.copyRecipients(contact), change, contact, copyRoomOf(conversation, contact)))];
    const additions = sentCopy === undefined ? change.add : change.add.filter((address) => sentCopy.includes(normalizedAddress(address)));
    const removed = conversation.changeByAgent({ add: [], remove: change.remove }).unwrap().removed; // removing never passes the limit
    const added: string[] = [];
    let dropped = 0;
    for (const address of additions) {
      if (address.trim().toLowerCase() === contact.trim().toLowerCase()) continue;
      const result = conversation.changeByAgent({ add: [address], remove: [] });
      if (result.isOk()) added.push(...result.unwrap().added);
      else dropped += 1;
    }
    const cleared = conversation.markReplyDelivered(wentTo);
    if (dropped > 0) this.deps.logger?.warn('reply_copy_additions_dropped', { ticketId: ticket.id, messageId: reply.id, dropped });
    if (added.length === 0 && removed.length === 0 && !cleared) return;
    const saved = await conversations.save(conversation);
    if (saved.isErr()) throw saved.unwrapErr();
    if (added.length === 0 && removed.length === 0) return;
    const authorId = reply.authorId;
    const event = eventOf(TICKET_PARTICIPANTS_CHANGED, { type: 'Ticket', id: ticket.id, productId: ticket.productId }, { ticketId: ticket.id, productId: ticket.productId, addedCount: added.length, removedCount: removed.length }, ctx);
    // The activity names whoever wrote the reply, not the system that runs the effect (ADR-0141 §7).
    await events.record([authorId === undefined ? event : { ...event, actor: { type: 'AGENT', id: authorId } }]);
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
