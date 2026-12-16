import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContext, DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { Message } from '../domain/message.js';
import type { EmailDetailsInput } from '../domain/message.js';
import type { EmailAlreadyReceivedError } from '../domain/ticketing.errors.js';
import type { MessageRepository } from '../domain/message.repository.js';
import type { Ticket } from '../domain/ticket.js';
import type { TicketRepository } from '../domain/ticket.repository.js';
import { AttachmentNotFoundError, NoteNotAllowedError, TicketNotFoundError } from '../domain/ticketing.errors.js';
import type { InvalidMessageDataError, InvalidMessageMarkdownError, TicketAlreadyExistsError, TicketNotModifiableError } from '../domain/ticketing.errors.js';
import type { MessageBodyFormat } from '../../shared/kernel/message-body.js';
import { attachmentIdsOf, checkInlineImages, linkAttachments } from './link-attachments.js';
import type { LinkAttachmentsError, MessageAttachments } from './link-attachments.js';
import { categoryOfTicket, loadTicket } from './load-ticket.js';
import type { StatusDirectory } from './ports/status.directory.js';
import { isTriageTicket } from './ticket-access.policy.js';
import type { TicketAccessPolicy } from './ticket-access.policy.js';
import type { ReceivedFiles } from './add-customer-message.js';

export interface AddInternalNoteCommand {
  /** An agent, authenticated with a Tasuke access token. */
  readonly actor: ActorRef;
  readonly ticketId: string;
  /** What the agent wrote. Personal data: it only reaches the message. */
  readonly body: string;
  /**
   * ADR-0087 §3: `MARKDOWN` for a note written in the panel or through the agents' API (the closed subset, checked here); `PLAIN` for one that arrives in
   * another system's syntax (Slack, an agent's e-mail). An automation's note says it too: `MARKDOWN` for a quick reply's markdown, `PLAIN` for the text its
   * author typed in the rule (ADR-0085 §3).
   */
  readonly bodyFormat: MessageBodyFormat;
  /** Pending uploads of this agent on this ticket that the note carries (ADR-0049); with one, the body may be empty. */
  readonly attachmentIds?: readonly string[];
  /** ADR-0048 §4: the note is an e-mail of the agent in a customer thread; its `Message-ID` makes it idempotent like any received e-mail. */
  readonly email?: EmailDetailsInput;
  /** The files an agent's e-mail brought (ADR-0048 §6, ADR-0049), stored already: linked to the note in its unit of work, in place of `attachmentIds`. */
  readonly received?: ReceivedFiles;
  /**
   * ADR-0085 §3: the id of an automation's note, derived from its trigger event, rule and action: the same note asked again (a redelivered or retried event)
   * writes nothing and answers `alreadyAdded`. Only an automation names it.
   */
  readonly noteId?: string;
  readonly correlationId?: string;
}

/** The note, by id; `alreadyAdded` when an automation asked again for a note it had left (nothing was written). */
export interface AddedNote {
  readonly messageId: string;
  readonly alreadyAdded?: true;
}

export type AddInternalNoteError =
  | TicketNotFoundError
  | NoteNotAllowedError
  | InvalidMessageDataError
  | InvalidMessageMarkdownError
  | TicketNotModifiableError
  | TicketAlreadyExistsError
  | ConcurrencyError
  | LinkAttachmentsError
  | EmailAlreadyReceivedError;

/**
 * An agent leaves an INTERNAL note (docs/04: any agent, `AGENT` or more, with access to the ticket). Access is the policy's: a
 * member of the owner team, or a `SUPERVISOR` or more of the product, who see every team. A specialist, a tenant admin
 * without a membership and an agent of another product are told the ticket does not exist. The customer who owns it knows it
 * exists, so they are refused instead. A note never leaves through a customer channel (golden rule 2) and a CLOSED ticket is immutable.
 * The note announces itself (`internal-note-added`); the ticket only counts it. Its files (ADR-0049) are linked in the same unit of work and are as internal
 * as the note: they never leave through a customer channel either. A ticket in triage (no product yet)
 * takes the notes of any agent with a team (ADR-0018, ADR-0051), and its event has no product. A rule of the ticket's product (ADR-0085 §3) leaves a text
 * authored by the rule, without files.
 */
export class AddInternalNote {
  constructor(
    private readonly tickets: TicketRepository,
    private readonly messages: MessageRepository,
    private readonly statuses: StatusDirectory,
    private readonly access: TicketAccessPolicy,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
    /** The files a note may carry; without it, a note with files is a wiring fault. */
    private readonly files?: MessageAttachments,
  ) {}

  async execute(command: AddInternalNoteCommand): Promise<Result<AddedNote, AddInternalNoteError>> {
    const ctx = this.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    return this.unitOfWork.run(async (): Promise<Result<AddedNote, AddInternalNoteError>> => {
      const loaded = await loadTicket(this.tickets, command.ticketId);
      if (loaded.isErr()) return loaded;
      const ticket = loaded.unwrap();
      if (isTriageTicket(ticket)) {
        // ADR-0018, ADR-0051: a ticket without a product is worked by any agent with a team; nobody else knows it exists.
        if (!this.access.canWorkTriage(command.actor)) return Err(new TicketNotFoundError());
      } else if (command.actor.type === 'AUTOMATION') {
        // ADR-0085 §3, §5: a rule reaches its product's tickets only, and leaves a text authored by the rule: no files, never an e-mail.
        if (!this.access.automates(command.actor, ticket)) return Err(new TicketNotFoundError());
        if ((command.attachmentIds ?? []).length > 0 || command.email !== undefined || command.received !== undefined) return Err(new NoteNotAllowedError());
        return this.addAutomationNote(command.actor, ticket, command.body, command.bodyFormat, command.noteId, ctx);
      } else if (command.actor.type === 'INTEGRATION') {
        // ADR-0126 §2: an integration reaches its product's tickets only, and leaves the fixed note that explains a refused change, once per id (`noteId`,
        // derived from what it explains): no files, never an e-mail, never a note without its id.
        if (!this.access.integrates(command.actor, ticket)) return Err(new TicketNotFoundError());
        const { noteId } = command;
        if ((command.attachmentIds ?? []).length > 0 || command.email !== undefined || command.received !== undefined || noteId === undefined) return Err(new NoteNotAllowedError());
        const { connectionId } = command.actor;
        return this.addNoteOnce(ticket, noteId, ctx, () => Message.integrationNote({ ticketId: ticket.id, productId: ticket.productId as string, connectionId, body: command.body, bodyFormat: command.bodyFormat, id: noteId }, ctx));
      } else {
        const viewer = this.access.workerOf(command.actor, ticket); // ADR-0063 §7: its current assignee too
        if (viewer.isNone()) return Err(new TicketNotFoundError());
        if (viewer.unwrap() !== 'AGENT') return Err(new NoteNotAllowedError());
      }
      if (command.actor.type !== 'AGENT' || command.noteId !== undefined) return Err(new NoteNotAllowedError());

      const attachmentIds = command.received === undefined ? attachmentIdsOf(command.attachmentIds) : [...command.received.attachmentIds];
      if (attachmentIds === undefined) return Err(new AttachmentNotFoundError());
      const note = Message.internalNote({ ticketId: ticket.id, productId: ticket.productId, agentId: command.actor.agentId, body: command.body, bodyFormat: command.bodyFormat, attachmentIds, ...(command.email === undefined ? {} : { email: command.email }), ...(command.actor.viaMcpClient === undefined ? {} : { viaMcpClient: command.actor.viaMcpClient }) }, ctx);
      if (note.isErr()) return note;
      const inline = await checkInlineImages(this.files?.attachments, note.unwrap().inlineReferences().images, { ticketId: ticket.id, agentId: command.actor.agentId });
      if (inline.isErr()) return inline;
      const accepted = ticket.acceptMessage(await categoryOfTicket(this.statuses, ticket), ctx);
      if (accepted.isErr()) return accepted;
      const savedTicket = await this.tickets.save(ticket);
      if (savedTicket.isErr()) return savedTicket;
      const savedNote = command.email === undefined ? await this.messages.save(note.unwrap()) : await this.messages.saveReceived(note.unwrap());
      if (savedNote.isErr()) return savedNote;
      if (command.received !== undefined) await command.received.link({ messageId: note.unwrap().id, ticketId: ticket.id });
      else if (attachmentIds.length > 0) {
        if (this.files === undefined) throw new Error('AddInternalNote was wired without attachments');
        const linked = await linkAttachments(this.files, attachmentIds, { messageId: note.unwrap().id, ticketId: ticket.id, agentId: command.actor.agentId, direction: 'INBOUND' });
        if (linked.isErr()) return linked;
      }
      return Ok({ messageId: note.unwrap().id });
    });
  }

  private async addAutomationNote(
    actor: Extract<ActorRef, { type: 'AUTOMATION' }>,
    ticket: Ticket,
    body: string,
    bodyFormat: MessageBodyFormat,
    noteId: string | undefined,
    ctx: DomainContext,
  ): Promise<Result<AddedNote, AddInternalNoteError>> {
    // `automates`: it has a product
    return this.addNoteOnce(ticket, noteId, ctx, () => Message.automationNote({ ticketId: ticket.id, productId: ticket.productId as string, ruleId: actor.ruleId, body, bodyFormat, ...(noteId === undefined ? {} : { id: noteId }) }, ctx));
  }

  /** A note no person wrote (a rule's, an integration's), taken once per id it names, counted on the ticket. */
  private async addNoteOnce(ticket: Ticket, noteId: string | undefined, ctx: DomainContext, build: () => Result<Message, InvalidMessageDataError | InvalidMessageMarkdownError>): Promise<Result<AddedNote, AddInternalNoteError>> {
    if (noteId !== undefined) {
      const existing = await this.messages.findById(noteId);
      if (existing.isSome()) {
        // The id names a note of this ticket already left; held by another ticket's message, it can never be this note (a refusal, not a conflict a retry
        // could resolve), and the other message is neither touched nor reported.
        if (existing.unwrap().ticketId !== ticket.id) return Err(new NoteNotAllowedError());
        return Ok({ messageId: existing.unwrap().id, alreadyAdded: true });
      }
    }
    const note = build();
    if (note.isErr()) return note;
    const accepted = ticket.acceptMessage(await categoryOfTicket(this.statuses, ticket), ctx);
    if (accepted.isErr()) return accepted;
    const savedTicket = await this.tickets.save(ticket);
    if (savedTicket.isErr()) return savedTicket;
    const savedNote = await this.messages.save(note.unwrap());
    if (savedNote.isErr()) return savedNote;
    return Ok({ messageId: note.unwrap().id });
  }
}
