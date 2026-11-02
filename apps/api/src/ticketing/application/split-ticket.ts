import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContext, DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { Message } from '../domain/message.js';
import type { MessageRepository } from '../domain/message.repository.js';
import { Ticket } from '../domain/ticket.js';
import { TicketNumber } from '../domain/ticket-number.js';
import type { TicketRepository } from '../domain/ticket.repository.js';
import { MessageVisibility, TicketOriginKind, TicketStateType } from '../domain/ticket-vocabulary.js';
import {
  InvalidMessageDataError,
  InvalidTicketDataError,
  MessageNotFoundError,
  MessageNotSplittableError,
  ProductNotAcceptingTicketsError,
  SplitNotAllowedError,
  TicketAlreadyExistsError,
  TicketNotFoundError,
  TicketNotModifiableError,
} from '../domain/ticketing.errors.js';
import { loadTicket } from './load-ticket.js';
import type { ContactDirectory } from './ports/contact.directory.js';
import type { ProductIntakeDirectory } from './ports/product-intake.directory.js';
import type { TicketNumberSequence } from './ports/ticket-number-sequence.js';
import { NO_TEXT } from './receive-email.js';
import type { TicketAccessPolicy } from './ticket-access.policy.js';
import type { TicketSlaKeeper } from './ticket-sla-keeper.js';

export interface SplitTicketCommand {
  /** An agent who may add an internal note to the ticket (ADR-0034 section 7), authenticated with a Tasuke access token. */
  readonly actor: ActorRef;
  readonly ticketId: string;
  /** The PUBLIC message of the customer that becomes the first message of the new ticket. */
  readonly messageId: string;
  readonly correlationId?: string;
}

export interface SplitTicketResult {
  /** The ticket that was made from the message: the new one, or the one an earlier call made (and a concurrent one won). */
  readonly ticketId: string;
  /** `{PREFIX}-{sequence}`. */
  readonly number: string;
  /** False when the message had been split before: the ticket of that first split is answered and nothing is written. */
  readonly created: boolean;
}

export type SplitTicketError =
  | TicketNotFoundError
  | SplitNotAllowedError
  | TicketNotModifiableError
  | MessageNotFoundError
  | MessageNotSplittableError
  | ProductNotAcceptingTicketsError
  | InvalidTicketDataError
  | InvalidMessageDataError
  | TicketAlreadyExistsError
  | ConcurrencyError;

/** A request that loses the race for the split of a message reads the winner and answers it: once is enough, a few are allowed. */
const MAX_ATTEMPTS = 3;

/**
 * `SplitTicket` (ADR-0035 section 5): the customer answers in the same thread both "it is still broken" and "oh, and this other thing happens too", and nothing
 * tells them apart reliably, so the AGENT decides: one PUBLIC message of the customer becomes a new ticket. Who: whoever may add an internal note to the ticket
 * (the policy: an agent of its owner team, or `SUPERVISOR` or more of the product); whoever does not see it is told it does not exist, and the customer who owns it
 * is refused. Not a DISCARDED ticket (it takes nothing) nor one in triage. A CLOSED or SOLVED one may be the origin: the original does not change.
 *
 * The new ticket has the same product, contact and source as the original, the CURRENT level-1 team as owner (ADR-0025) and the default NEW status of the product on
 * its current workflow version, a number of its own, a copy of the body without the markers of files (it carries none) as its first message (PUBLIC, written by the contact) and `origin: SPLIT` naming the ticket and
 * the message. The original is untouched: the message stays where it was, its status does not move and it records no event (`ticket-opened` of the new ticket is
 * what is announced, with the agent as its actor). Like `OpenTicket`, everything the use case can refuse by itself is refused before a number is spent.
 *
 * Idempotent per ticket and message: splitting the same message again answers the ticket the first split made, writing nothing. The store's unique key makes that
 * hold under a race: the loser is refused inside its transaction (which MongoDB aborts), and reads the winner in a new one. That refusal comes after the number was
 * asked of the counter, which is not given back (ADR-0018 accepts gaps), so the attempt that loses a race DOES spend one and the sequence skips it.
 *
 * Only the refusal of the key of a split is retried. A write conflict between two transactions is not a `ConcurrencyError`: the store throws it (a
 * TransientTransactionError) and the unit of work re-runs the whole transaction, which then reads the winner; a real-store test pins both.
 */
export class SplitTicket {
  constructor(
    private readonly tickets: TicketRepository,
    private readonly messages: MessageRepository,
    private readonly access: TicketAccessPolicy,
    private readonly intake: ProductIntakeDirectory,
    private readonly numbers: TicketNumberSequence,
    private readonly contacts: ContactDirectory,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
    /** The customer's SLA clocks (ADR-0058), kept in the unit of work of the change. */
    private readonly sla: TicketSlaKeeper,
  ) {}

  async execute(command: SplitTicketCommand): Promise<Result<SplitTicketResult, SplitTicketError>> {
    const ctx = this.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    for (let attempt = 1; ; attempt += 1) {
      const result = await this.unitOfWork.run((): Promise<Result<SplitTicketResult, SplitTicketError>> => this.once(command, ctx));
      const lostTheRace = result.isErr() && result.unwrapErr() instanceof TicketAlreadyExistsError && (result.unwrapErr() as TicketAlreadyExistsError).reason === 'SPLIT';
      if (!lostTheRace || attempt >= MAX_ATTEMPTS) return result;
    }
  }

  private async once(command: SplitTicketCommand, ctx: DomainContext): Promise<Result<SplitTicketResult, SplitTicketError>> {
    const loaded = await loadTicket(this.tickets, command.ticketId);
    if (loaded.isErr()) return loaded;
    const original = loaded.unwrap();
    const viewer = this.access.workerOf(command.actor, original); // ADR-0063 §7: its current assignee too
    if (viewer.isNone()) return Err(new TicketNotFoundError());
    if (viewer.unwrap() !== 'AGENT' || command.actor.type !== 'AGENT') return Err(new SplitNotAllowedError()); // who may add a note may split
    const { type } = original.ticketState;
    if (type !== TicketStateType.PRODUCT) return Err(new TicketNotModifiableError(type === TicketStateType.DISCARDED ? 'DISCARDED' : 'PENDING_TRIAGE'));

    const splittable = await this.splittable(original, command.messageId);
    if (splittable.isErr()) return splittable;
    const { message, contactId: authorContactId } = splittable.unwrap();
    const { id: messageId } = message.toSnapshot();

    const earlier = await this.tickets.findSplitOf(original.id, messageId);
    if (earlier.isSome()) return Ok({ ticketId: earlier.unwrap().id, number: earlier.unwrap().number, created: false });

    const body = await this.copiedBody(message, original.id);
    const productId = original.productId as string; // a product ticket has one
    const ready = await this.intake.intakeFor(productId);
    if (ready.isNone()) return Err(new ProductNotAcceptingTicketsError(productId));
    const product = ready.unwrap();
    const snapshot = await this.contacts.snapshotOf(original.contactId);
    if (snapshot.isNone()) return Err(new InvalidTicketDataError('contactId'));
    const number = TicketNumber.of(product.prefix, await this.numbers.next(product.prefix));
    if (number.isErr()) return number;

    const firstMessageId = ctx.nextId();
    const opened = Ticket.open(
      {
        number: number.unwrap(),
        productId,
        ownerTeamId: product.ownerTeamId, // the level-1 team the product has now (ADR-0025)
        statusId: product.statusId,
        workflowVersion: product.workflowVersion,
        source: original.toSnapshot().source,
        contactId: original.contactId,
        contact: snapshot.unwrap(),
        firstMessageId,
        firstMessageBody: body, // the excerpt of the new ticket is that of the message it copies (ADR-0039)
        origin: { kind: TicketOriginKind.SPLIT, ticketId: original.id, messageId },
      },
      ctx,
    );
    if (opened.isErr()) return opened;
    const ticket = opened.unwrap();
    await this.sla.start(ticket, ctx); // its own clocks, from its own creation (ADR-0058 §8)
    const copy = Message.openingMessage({ id: firstMessageId, ticketId: ticket.id, contactId: authorContactId, body }, ctx);
    if (copy.isErr()) return copy;
    const savedTicket = await this.tickets.save(ticket);
    if (savedTicket.isErr()) return savedTicket; // the key of the split refused it: the caller reads the winner in a new transaction
    const savedMessage = await this.messages.save(copy.unwrap());
    if (savedMessage.isErr()) return savedMessage;
    return Ok({ ticketId: ticket.id, number: ticket.number, created: true });
  }

  /**
   * Decision D1 (ADR-0072 §8): the copy has no file and no expiry reaches it, so it says no marker of a file of the thread, the ones the message quotes included. A
   * message that said nothing else reads as one with no text: a copy without files needs a body.
   */
  private async copiedBody(message: Message, ticketId: string): Promise<string> {
    const thread = await this.messages.findByTicket(ticketId);
    const body = message.bodyForCopy(new Set(thread.flatMap((other) => other.fileMarkerLabels(new Set(other.attachmentIds)))));
    return body.trim() === '' ? NO_TEXT : body;
  }

  /** The message of THAT ticket that the customer wrote in public, with the contact who wrote it. A message of another ticket is "not found": it is named by the ticket it belongs to. */
  private async splittable(ticket: Ticket, messageId: string): Promise<Result<{ readonly message: Message; readonly contactId: string }, MessageNotFoundError | MessageNotSplittableError>> {
    const id = canonicalUuid(messageId);
    const found = id === undefined ? undefined : await this.messages.findById(id);
    if (found === undefined || found.isNone() || found.unwrap().ticketId !== ticket.id) return Err(new MessageNotFoundError());
    const message = found.unwrap();
    const { visibility, author } = message.toSnapshot();
    if (visibility !== MessageVisibility.PUBLIC) return Err(new MessageNotSplittableError('NOT_PUBLIC'));
    if (author.type !== 'CONTACT') return Err(new MessageNotSplittableError('NOT_FROM_CUSTOMER')); // an agent's, or an imported author's (ADR-0078 §4)
    return Ok({ message, contactId: author.id });
  }
}
