import type { Scheduler } from '../../shared/application/scheduler.js';
import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError, ValidationFailedError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { StatusCategory } from '../../shared/kernel/status-category.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { AttachmentRepository } from '../domain/attachment.repository.js';
import { isAcceptableMessageBody, Message } from '../domain/message.js';
import type { MessageRepository } from '../domain/message.repository.js';
import { cleanSubject, Ticket } from '../domain/ticket.js';
import { TicketDependency } from '../domain/ticket-dependency.js';
import type { TicketDependencyRepository } from '../domain/ticket-dependency.repository.js';
import { TicketNumber } from '../domain/ticket-number.js';
import type { TicketRepository } from '../domain/ticket.repository.js';
import { TicketSource, TicketStateType } from '../domain/ticket-vocabulary.js';
import {
  InternalRequestTargetNotAvailableError,
  InvalidMessageDataError,
  InvalidTicketDataError,
  OpenTicketNotAllowedError,
  TicketNotFoundError,
  TicketNotModifiableError,
  TopicNotAvailableError,
} from '../domain/ticketing.errors.js';
import type { AttachmentNotAvailableError, InvalidAttachmentError, RequesterConflictError, TicketAlreadyExistsError } from '../domain/ticketing.errors.js';
import { categoryOfTicket, loadTicket } from './load-ticket.js';
import { copyMessagesInto, copyMovedAttachmentsTaskOf, inheritedValuesOf } from './move-ticket-to-product.js';
import type { CustomFieldFormDirectory } from './ports/custom-field-form.directory.js';
import type { ContactDirectory } from './ports/contact.directory.js';
import type { InternalRequestTargetDirectory } from './ports/internal-request-target.directory.js';
import type { ProductIntakeDirectory } from './ports/product-intake.directory.js';
import type { RequesterAgentDirectory } from './ports/requester-agent.directory.js';
import type { StatusDirectory } from './ports/status.directory.js';
import type { TicketNumberSequence } from './ports/ticket-number-sequence.js';
import type { TopicDirectory } from './ports/topic.directory.js';
import type { TicketAccessPolicy } from './ticket-access.policy.js';
import { checkNoteIds, contextToCopy } from './ticket-context-copy.js';
import type { TicketSlaKeeper } from './ticket-sla-keeper.js';

export interface OpenInternalRequestCommand {
  /** An agent who reads the origin ticket (ADR-0063), authenticated with a Tasuke access token. */
  readonly actor: ActorRef;
  readonly originTicketId: string;
  /** A product of the organization that receives internal requests, other than the origin ticket's. */
  readonly targetProductId: string;
  /** What the request is about: the subject of the new ticket. Personal data (a person typed it). */
  readonly subject: string;
  /** What the agent asks: the first message of the new ticket, PUBLIC, written by the requester. Personal data. */
  readonly description: string;
  /** An ACTIVE topic of the target product. */
  readonly topicId?: string;
  /** ADR-0125 §1: the internal notes of the origin, written by an agent, that the new ticket takes too (at most 50); without them it takes none. */
  readonly noteIds?: readonly string[];
  readonly correlationId?: string;
}

export interface InternalRequestOpened {
  /** The ticket opened in the target product. */
  readonly ticketId: string;
  /** `{PREFIX}-{sequence}` of the target product. */
  readonly number: string;
}

export type OpenInternalRequestError =
  | OpenTicketNotAllowedError
  | TicketNotFoundError
  | TicketNotModifiableError
  | InternalRequestTargetNotAvailableError
  | TopicNotAvailableError
  | InvalidTicketDataError
  | ValidationFailedError
  | InvalidMessageDataError
  | RequesterConflictError
  | TicketAlreadyExistsError
  | InvalidAttachmentError
  | AttachmentNotAvailableError
  | ConcurrencyError;

export interface OpenInternalRequestDeps {
  readonly tickets: TicketRepository;
  readonly messages: MessageRepository;
  readonly dependencies: TicketDependencyRepository;
  readonly access: TicketAccessPolicy;
  readonly statuses: StatusDirectory;
  readonly targets: InternalRequestTargetDirectory;
  readonly intake: ProductIntakeDirectory;
  readonly topics: TopicDirectory;
  readonly requesters: RequesterAgentDirectory;
  readonly contacts: ContactDirectory;
  readonly numbers: TicketNumberSequence;
  readonly unitOfWork: UnitOfWork;
  readonly contexts: DomainContextFactory;
  /** The customer's SLA clocks (ADR-0058): the new ticket runs on the target product's, as any ticket it opens. */
  readonly sla: TicketSlaKeeper;
  /** ADR-0125 §1: the copies of the copied files, `COPYING` until the copy task of ADR-0095 §4 copies their bytes. */
  readonly attachments: AttachmentRepository;
  readonly scheduler: Scheduler;
  /** ADR-0118 §11: the catalogs the origin's custom field values are compared with; the new ticket keeps the compatible ones, as on a move. */
  readonly customFields: CustomFieldFormDirectory;
}

/**
 * `OpenInternalRequest` (ADR-0110 §2): from a ticket, an agent opens a ticket in another product that receives internal requests (TI, for one), linked to the
 * origin ticket as a dependency (§3). Who: any agent who reads the origin ticket (ADR-0063); whoever does not read it is told it does not exist. Not from a CLOSED
 * or DISCARDED ticket, nor from one in triage (it has no product yet). The target must receive internal requests, be active, take tickets and be another product.
 *
 * The new ticket is opened as any ticket of the target product is (`Ticket.open`: its numbering, its level-1 team, its default NEW status on the workflow version
 * in force, its SLA), with `source: INTERNAL`. Its requester is the contact of the opening agent, found or created by the address Tasuke Desk keeps for them
 * (ADR-0032) BEFORE the transaction, since that resolution runs its own unit of work. Its first message is the description, PUBLIC, from that contact.
 *
 * The context of the origin (ADR-0125 §1, with the model of a move, ADR-0095 §4): the new ticket takes copies (`Message.copyOf`: no events, no delivery, no first
 * response, no automation, notice or integration) of the conversation the customer saw (PUBLIC messages that are not replies, and the replies that were SENT), in
 * order and with their instants, plus the internal notes of an agent the command chose (`noteIds`, still INTERNAL); each copied file gets an id of its own and a
 * row `COPYING`, whose bytes ONE scheduler task copies (`ticketing.copy-moved-attachments`). It inherits the custom field values the target takes (ADR-0118
 * §11), never the tags. The description comes after the copies, at the instant of the request. The customer never becomes a contact of the new ticket, and
 * nothing of theirs reaches an event (golden rule 7).
 *
 * The ticket, its messages, the copies and the dependency are saved in ONE unit of work, so none exists without the others; `internal-request-opened` is
 * announced with them.
 */
export class OpenInternalRequest {
  constructor(private readonly deps: OpenInternalRequestDeps) {}

  async execute(command: OpenInternalRequestCommand): Promise<Result<InternalRequestOpened, OpenInternalRequestError>> {
    const { actor } = command;
    if (actor.type !== 'AGENT') return Err(new OpenTicketNotAllowedError()); // an agent of the organization, never a customer, a key or a rule
    const d = this.deps;

    // Nothing below writes until the transaction: refuse what can be refused first.
    const subject = cleanSubject(command.subject);
    if (subject === undefined) return Err(new InvalidTicketDataError('subject'));
    if (!isAcceptableMessageBody(command.description)) return Err(new InvalidMessageDataError('body'));
    const topicId = command.topicId === undefined ? undefined : canonicalUuid(command.topicId);
    if (command.topicId !== undefined && topicId === undefined) return Err(new InvalidTicketDataError('topicId'));
    const noteIds = checkNoteIds(command.noteIds);
    if (noteIds.isErr()) return noteIds;

    const loaded = await loadTicket(d.tickets, command.originTicketId);
    if (loaded.isErr()) return loaded;
    const origin = loaded.unwrap();
    if (!d.access.canRead(actor, origin)) return Err(new TicketNotFoundError());
    if (!d.access.canRequestFromAnotherProduct(actor, origin)) return Err(new OpenTicketNotAllowedError()); // ADR-0121 §3: a VIEWER reads it and opens nothing
    const { type } = origin.ticketState;
    if (type !== TicketStateType.PRODUCT) return Err(new TicketNotModifiableError(type === TicketStateType.DISCARDED ? 'DISCARDED' : 'PENDING_TRIAGE'));
    if (origin.frozen) return Err(new TicketNotModifiableError('FROZEN')); // ADR-0191 §5
    if ((await categoryOfTicket(d.statuses, origin)) === StatusCategory.CLOSED) return Err(new TicketNotModifiableError('CLOSED'));
    const originProductId = origin.productId as string; // a product ticket has one

    const targetProductId = canonicalUuid(command.targetProductId);
    if (targetProductId === undefined || targetProductId === originProductId || !(await d.targets.receivesInternalRequests(targetProductId))) return Err(new InternalRequestTargetNotAvailableError());
    const ready = await d.intake.intakeFor(targetProductId);
    if (ready.isNone()) return Err(new InternalRequestTargetNotAvailableError()); // it receives requests and takes no tickets: nothing the agent can choose
    const product = ready.unwrap();
    if (topicId !== undefined && !(await d.topics.isActiveTopicOf(targetProductId, topicId))) return Err(new TopicNotAvailableError());

    if (noteIds.unwrap().size > 0) {
      const chosen = contextToCopy(await d.messages.findByTicket(origin.id), noteIds.unwrap()); // refused before a contact is resolved; checked again in the transaction
      if (chosen.isErr()) return chosen;
    }

    const requester = await d.requesters.requesterOf(actor.agentId);
    if (requester.isNone()) return Err(new InvalidTicketDataError('contact')); // an agent without an address has no contact to be the requester
    const resolved = await d.contacts.resolve({ actor, requester: requester.unwrap(), correlationId: command.correlationId });
    if (resolved.isErr()) return resolved;
    const { contactId } = resolved.unwrap();
    const snapshot = await d.contacts.snapshotOf(contactId);
    if (snapshot.isNone()) return Err(new InvalidTicketDataError('contactId'));
    const number = TicketNumber.of(product.prefix, await d.numbers.next(product.prefix));
    if (number.isErr()) return number;

    const ctx = d.contexts.create({ actor, correlationId: command.correlationId });
    // The driver re-runs the callback after a transient error: the aggregates (ids, state, pending events) are built per attempt.
    return d.unitOfWork.run(async (): Promise<Result<InternalRequestOpened, OpenInternalRequestError>> => {
      const context = contextToCopy(await d.messages.findByTicket(origin.id), noteIds.unwrap()); // read in the transaction, as a move does
      if (context.isErr()) return context;
      const copied = context.unwrap();
      const copyIds = copied.map(() => ctx.nextId());
      const firstMessageId = ctx.nextId();
      const opened = Ticket.open(
        {
          number: number.unwrap(),
          productId: targetProductId,
          ownerTeamId: product.ownerTeamId,
          statusId: product.statusId,
          workflowVersion: product.workflowVersion,
          source: TicketSource.INTERNAL,
          topicId: topicId ?? null,
          contactId,
          contact: snapshot.unwrap(),
          firstMessageId,
          firstMessageBody: command.description,
          subject,
          messageCount: copied.length + 1, // the copies and the description
          freezesAtEnd: origin.freezesAtEnd, // its contact is the agent, and what it says is of the origin's person (ADR-0191 §5)
          customFields: await inheritedValuesOf(d.customFields, origin, targetProductId),
        },
        ctx,
      );
      if (opened.isErr()) return opened;
      const ticket = opened.unwrap();
      await d.sla.start(ticket, ctx);
      const copiedMessages = await copyMessagesInto(d.attachments, copied, { ticketId: ticket.id, ids: copyIds }, ctx);
      if (copiedMessages.isErr()) return copiedMessages;
      const { messages: copies, files: fileCopies, toCopy: files } = copiedMessages.unwrap();
      const first = Message.openingMessage({ id: firstMessageId, ticketId: ticket.id, contactId, body: command.description, writtenByAgentId: actor.agentId }, ctx); // signed by the opener (ADR-0110 §5)
      if (first.isErr()) return first;
      const dependency = TicketDependency.open({ originTicketId: origin.id, originProductId, dependentTicketId: ticket.id, dependentProductId: targetProductId, openedBy: actor.agentId }, ctx);
      if (dependency.isErr()) return dependency;
      const savedTicket = await d.tickets.save(ticket);
      if (savedTicket.isErr()) return savedTicket;
      for (const message of [...copies, first.unwrap()]) {
        const savedMessage = await d.messages.save(message);
        if (savedMessage.isErr()) return savedMessage;
      }
      for (const file of fileCopies) await d.attachments.add(file);
      const savedDependency = await d.dependencies.save(dependency.unwrap());
      if (savedDependency.isErr()) return savedDependency;
      if (files.length > 0) await d.scheduler.schedule(copyMovedAttachmentsTaskOf({ fromTicketId: origin.id, toTicketId: ticket.id, copies: files }, ctx.now));
      return Ok({ ticketId: ticket.id, number: ticket.number });
    });
  }
}
