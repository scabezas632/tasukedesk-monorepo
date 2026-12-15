import type { McpOAuthClientId } from '@tasuke/contracts/mcp-client-ids';
import type { Scheduler } from '../../shared/application/scheduler.js';
import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { renderSignature } from '../../shared/kernel/reply-signature.js';
import { imageLabelOf, SenderNameOption, signatureImagesBytes } from '../../shared/kernel/reply-settings.js';
import type { CustomerLanguage } from '../../shared/kernel/reply-settings.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { EmailConversation } from '../domain/email-conversation.js';
import type { EmailConversationRepository } from '../domain/email-conversation.repository.js';
import { Message } from '../domain/message.js';
import type { ReplyHold, ScheduleReplyInput } from '../domain/message.js';
import type { MessageRepository } from '../domain/message.repository.js';
import type { Ticket } from '../domain/ticket.js';
import type { TicketRepository } from '../domain/ticket.repository.js';
import { AttachmentNotFoundError, FieldRequestLinkUnavailableError, MailboxReadOnlyError, ReplyMarkNotApplicableError, ReplyNotAllowedError, ReplySettingsUnavailableError, TicketHasNoEmailConversationError, TicketNotFoundError } from '../domain/ticketing.errors.js';
import type { ParticipantLimitReachedError } from '../domain/ticketing.errors.js';
import { checkMessageAttachments } from '../domain/attachment.js';
import type { AttachmentLimitsConfig } from '../domain/attachment.js';
import type { AttachmentRepository } from '../domain/attachment.repository.js';
import type { InvalidMessageDataError, InvalidMessageMarkdownError, TicketNotModifiableError } from '../domain/ticketing.errors.js';
import { plainTextOf } from '../../shared/kernel/message-body.js';
import type { MessageBodyFormat } from '../../shared/kernel/message-body.js';
import type { CustomerChannelCheck } from './customer-channel-check.js';
import { attachmentIdsOf, checkInlineImages, linkAttachments } from './link-attachments.js';
import type { LinkAttachmentsError } from './link-attachments.js';
import { categoryOfTicket, loadTicket } from './load-ticket.js';
import type { AgentDirectory } from './ports/agent.directory.js';
import type { FieldRequestLink } from './ports/field-request-link.js';
import type { OpenEscalationsReader } from './ports/open-escalations.reader.js';
import type { ProductReplySettings, ReplySettingsDirectory } from './ports/reply-settings.directory.js';
import type { StatusDirectory } from './ports/status.directory.js';
import type { TeamDirectory } from './ports/team.directory.js';
import { checkParticipantChange } from './participant-addresses.js';
import type { ParticipantAddressError } from './participant-addresses.js';
import type { SupportAddressDirectory } from './ports/system-notice.log.js';
import { deliveryTaskOf } from './reply-delivery-task.js';
import type { TicketAccessPolicy } from './ticket-access.policy.js';

export interface ReplyToCustomerCommand {
  /** An agent, authenticated with a Tasuke access token. */
  readonly actor: ActorRef;
  readonly ticketId: string;
  /** What the agent wrote. Personal data: it only reaches the message. */
  readonly body: string;
  /** ADR-0087 §3: `MARKDOWN` (the closed subset, checked here) from the panel, the agents' API and Slack (escaped, decision D2); `PLAIN` for a common reply stored before the format. */
  readonly bodyFormat: MessageBodyFormat;
  /** Pending uploads of this agent on this ticket that the reply sends (ADR-0049); with one, the body may be empty. */
  readonly attachmentIds?: readonly string[];
  /** ADR-0058 §3 (D11): «Esperar respuesta del cliente», only while the ticket has open escalations (`ReplyMarkNotApplicableError` otherwise). */
  readonly awaitCustomerReply?: boolean;
  /**
   * ADR-0141 §3: what the reply adds to and removes from the ticket's copy, as typed. PERSONAL DATA. Only an e-mail ticket takes them (`TicketHasNoEmailConversationError`);
   * they are checked as `ChangeTicketParticipants` checks its own and only STORED here: the delivery applies them (golden rule 4).
   */
  readonly cc?: { readonly add?: readonly string[] | undefined; readonly remove?: readonly string[] | undefined } | undefined;
  /** ADR-0141 §5: «Incluir la conversación»: the e-mail carries the ticket's public conversation under the reply. Only an e-mail ticket takes it. */
  readonly includeConversation?: boolean | undefined;
  /**
   * ADR-0145 §8: «Pedir al cliente»: the e-mail carries, under the text, the link to the page where the customer completes the missing fields. Only an e-mail ticket takes
   * it; what is missing is decided when the reply leaves.
   */
  readonly requestMissingFields?: boolean | undefined;
  /**
   * INTERNAL, never taken from a request: the fan-out of a common reply writes each reply held by its record (ADR-0076 §5, decision of 2026-10-21), due at
   * `until` instead of the end of the product's window; the record then releases them all to leave at one instant, and a reply it never released is withdrawn,
   * never sent alone. Everything else is a reply as any other.
   */
  readonly heldBy?: ReplyHold;
  /**
   * ADR-0153 §3: the least the undo window of THIS reply may be, in seconds: the reply leaves at `max(the product's window, this)` after now. It never shortens the product's
   * window. Not used with `heldBy` (a held reply is due when its record says).
   */
  readonly minimumUndoWindowSeconds?: number;
  /** ADR-0153 §2: the MCP client (an OAuth client id) whose assistant wrote the reply for the agent; kept with the reply, for agents' views only. */
  readonly viaMcpClient?: McpOAuthClientId;
  readonly correlationId?: string;
}

export interface ReplyToCustomerDeps {
  readonly tickets: TicketRepository;
  readonly messages: MessageRepository;
  readonly statuses: StatusDirectory;
  readonly access: TicketAccessPolicy;
  readonly settings: ReplySettingsDirectory;
  readonly teams: TeamDirectory;
  readonly agents: AgentDirectory;
  readonly scheduler: Scheduler;
  readonly unitOfWork: UnitOfWork;
  readonly contexts: DomainContextFactory;
  /** The rows of the files a reply may send and the limits of the installation; without them, a reply with files is a wiring fault. */
  readonly attachments?: AttachmentRepository;
  readonly limits?: AttachmentLimitsConfig;
  /** Whether the ticket's mailbox is READ_ONLY (decision of 2026-10-12); without it, no mailbox is. */
  readonly channelCheck?: CustomerChannelCheck;
  /** Whether the ticket has open escalations, for the mark «Esperar respuesta del cliente» (ADR-0058 §3); without it, a marked reply is a wiring fault. */
  readonly escalations?: OpenEscalationsReader;
  /** The e-mail conversations and the support mailboxes (ADR-0141): needed for a reply that changes the copy or includes the conversation; without them, such a reply is a wiring fault. */
  readonly conversations?: EmailConversationRepository;
  readonly supportAddresses?: SupportAddressDirectory;
  /** Whether the installation can sign the link to complete the missing fields (ADR-0145 §8); without it, a reply that asks for them is a wiring fault. */
  readonly fieldRequestLink?: Pick<FieldRequestLink, 'canIssue'>;
}

export type ReplyToCustomerError =
  | TicketNotFoundError
  | ReplyNotAllowedError
  | MailboxReadOnlyError
  | ReplyMarkNotApplicableError
  | TicketNotModifiableError
  | InvalidMessageDataError
  | InvalidMessageMarkdownError
  | ReplySettingsUnavailableError
  | TicketHasNoEmailConversationError
  | FieldRequestLinkUnavailableError
  | ParticipantAddressError
  | ParticipantLimitReachedError
  | ConcurrencyError
  | LinkAttachmentsError;

/** What a reply asks of its e-mail, as the fields `Message.scheduleReply` takes. */
type EmailMarks = Pick<ScheduleReplyInput, 'copyChange' | 'includeConversation' | 'requestMissingFields'>;

/**
 * Golden rule 1: the ONLY way an agent writes to the customer. The actor must be a member of the ticket's owner help desk team (`canReplyToCustomer`;
 * no role replaces it), the ticket must take a reply (not CLOSED, DISCARDED or in triage) and the body is a message body. The reply is created PUBLIC
 * and `SCHEDULED` until the end of the product's undo window (ADR-0008; 0 sends at once), with the product's signature resolved now and kept with it
 * (ADR-0048 §8), and its delivery task is scheduled in the SAME unit of work: both commit or neither does. Nothing else happens here: the status, the SLA
 * first response and the notifications follow `ReplyDelivered` (golden rule 4). Its files (ADR-0049) are linked in that unit of work too: only uploads of the
 * author on this ticket, at most 10 and 18 MB together with the images of the signature (an e-mail of 25 MB once encoded). ADR-0141 §3, §5: the changes it asks of the
 * ticket's copy and its «Incluir la conversación» mark are checked here (an e-mail ticket only; never the contact or a support mailbox; at most 50 in the copy it would
 * leave) and kept with the reply, apart from its text; nothing of the copy changes until the reply is delivered. ADR-0145 §8: that it asks the customer for the missing
 * fields is kept the same way (an e-mail ticket only, and an installation that can sign the link); the link is never in the message, and nobody is asked until it leaves.
 */
export class ReplyToCustomer {
  constructor(private readonly deps: ReplyToCustomerDeps) {}

  async execute(command: ReplyToCustomerCommand): Promise<Result<{ messageId: string; sendAt: Date }, ReplyToCustomerError>> {
    const { tickets, messages, statuses, access, settings, scheduler, unitOfWork, contexts } = this.deps;
    const ctx = contexts.create({ actor: command.actor, correlationId: command.correlationId });
    const loaded = await loadTicket(tickets, command.ticketId);
    if (loaded.isErr()) return loaded;
    const ticket = loaded.unwrap();
    if (access.viewerOf(command.actor, ticket).isNone()) return Err(new TicketNotFoundError());
    if (command.actor.type !== 'AGENT' || !access.canReplyToCustomer(command.actor, ticket)) return Err(new ReplyNotAllowedError());
    const repliable = ticket.ensureRepliable(await categoryOfTicket(statuses, ticket));
    if (repliable.isErr()) return repliable;
    if (await this.deps.channelCheck?.isReadOnly(ticket.toSnapshot())) return Err(new MailboxReadOnlyError()); // a shadow mailbox: nothing reaches the customer
    const awaitCustomerReply = command.awaitCustomerReply === true;
    if (awaitCustomerReply && !(await this.isEscalated(ticket))) return Err(new ReplyMarkNotApplicableError());

    const marks = await this.emailMarksOf(ticket, command);
    if (marks.isErr()) return marks;

    const productId = ticket.productId as string; // a ticket the policy lets an agent reply on is a product ticket
    const found = await settings.replySettingsFor(productId);
    if (found.isNone()) return Err(new ReplySettingsUnavailableError());
    const product = found.unwrap();
    const { signature, senderName } = await this.signatureOf(ticket, product, command.actor.agentId, command.bodyFormat);
    const sendAt = command.heldBy === undefined ? new Date(ctx.now.getTime() + Math.max(product.undoWindowSeconds, command.minimumUndoWindowSeconds ?? 0) * 1000) : new Date(command.heldBy.until);

    const attachmentIds = attachmentIdsOf(command.attachmentIds);
    if (attachmentIds === undefined) return Err(new AttachmentNotFoundError());
    const created = Message.scheduleReply({ ticketId: ticket.id, productId, agentId: command.actor.agentId, body: command.body, bodyFormat: command.bodyFormat, signature, senderName, sendAt, attachmentIds, awaitCustomerReply, ...(command.heldBy === undefined ? {} : { heldBy: command.heldBy }), ...(command.viaMcpClient === undefined ? {} : { viaMcpClient: command.viaMcpClient }), ...marks.unwrap() }, ctx);
    if (created.isErr()) return created;
    const message = created.unwrap();
    const inline = await checkInlineImages(this.deps.attachments, message.inlineReferences().images, { ticketId: ticket.id, agentId: command.actor.agentId });
    if (inline.isErr()) return inline;
    const agentId = command.actor.agentId;
    return unitOfWork.run(async (): Promise<Result<{ messageId: string; sendAt: Date }, ReplyToCustomerError>> => {
      const saved = await messages.save(message);
      if (saved.isErr()) return saved;
      if (attachmentIds.length > 0) {
        const { attachments, limits } = this.deps;
        if (attachments === undefined || limits === undefined) throw new Error('ReplyToCustomer was wired without attachments');
        const linked = await linkAttachments({ attachments, limits }, attachmentIds, { messageId: message.id, ticketId: ticket.id, agentId, direction: 'OUTBOUND' });
        if (linked.isErr()) return linked;
        // The total of a reply fails here, before the undo window, and an `Err` rolls the link back. Only with files: a signature alone is nothing the agent can fix.
        const total = checkMessageAttachments(linked.unwrap(), 'OUTBOUND', limits, signatureImagesBytes(signature, product.signatureFiles, command.bodyFormat));
        if (total.isErr()) return total;
      }
      await scheduler.schedule(deliveryTaskOf(message.id, sendAt));
      return Ok({ messageId: message.id, sendAt });
    });
  }

  /**
   * ADR-0141 §3, §5, §8: the copy changes and the conversation mark of the command, as the fields `Message.scheduleReply` takes: none for a reply that asks for neither (the
   * ticket may be any). A reply that does ask needs an e-mail conversation; its addresses follow the rules of `ChangeTicketParticipants` and the copy they would leave has at
   * most `MAX_PARTICIPANTS` (the same check, run on a copy of the conversation that is never saved). ADR-0145 §8: so does one that asks for the missing fields, and a key
   * to sign its link with.
   */
  private async emailMarksOf(ticket: Ticket, command: ReplyToCustomerCommand): Promise<Result<EmailMarks, TicketHasNoEmailConversationError | FieldRequestLinkUnavailableError | ParticipantAddressError | ParticipantLimitReachedError>> {
    const asked = (command.cc?.add?.length ?? 0) + (command.cc?.remove?.length ?? 0) > 0;
    const includeConversation = command.includeConversation === true;
    const requestMissingFields = command.requestMissingFields === true;
    if (!asked && !includeConversation && !requestMissingFields) return Ok({});
    const { conversations, supportAddresses } = this.deps;
    if (conversations === undefined || supportAddresses === undefined) throw new Error('ReplyToCustomer was wired without conversations');
    const found = await conversations.findByTicket(ticket.id);
    if (found.isNone()) return Err(new TicketHasNoEmailConversationError());
    if (requestMissingFields) {
      if (this.deps.fieldRequestLink === undefined) throw new Error('ReplyToCustomer was wired without the link of the field requests');
      if (!this.deps.fieldRequestLink.canIssue) return Err(new FieldRequestLinkUnavailableError());
    }
    const marks = { ...(includeConversation ? { includeConversation } : {}), ...(requestMissingFields ? { requestMissingFields } : {}) };
    if (!asked) return Ok(marks);
    const checked = await checkParticipantChange(supportAddresses, ticket.toSnapshot().contact.email, command.cc ?? {});
    if (checked.isErr()) return checked;
    const change = checked.unwrap();
    const limit = EmailConversation.fromSnapshot(found.unwrap().toSnapshot()).changeByAgent(change); // a copy: nothing is saved
    if (limit.isErr()) return limit;
    return Ok({ ...(change.add.length + change.remove.length > 0 ? { copyChange: change } : {}), ...marks });
  }

  /** ADR-0058 §3: the mark «Esperar respuesta del cliente» is for a ticket that has open escalations (asked of the escalations context). */
  private async isEscalated(ticket: Ticket): Promise<boolean> {
    if (this.deps.escalations === undefined) throw new Error('ReplyToCustomer was wired without escalations');
    return this.deps.escalations.hasOpenEscalations(ticket.id);
  }

  /**
   * The signature and the sender name the reply leaves with (ADR-0048 §8), from the smart fields only: never the agent's e-mail. The signature is markdown with
   * every value escaped (ADR-0087 §5) and is kept in the format of the reply's body (assumption A7): as markdown with a MARKDOWN reply, as its plain text with a
   * PLAIN one, so the one discriminator says how to read both.
   */
  private async signatureOf(ticket: Ticket, product: ProductReplySettings, agentId: string, bodyFormat: MessageBodyFormat): Promise<{ signature: string | null; senderName: string }> {
    const [agentName, teamName] = await Promise.all([this.deps.agents.displayNameOf(agentId), this.deps.teams.nameOf(ticket.ownerTeamId as string)]);
    // The guard loaded this agent and the ticket's owner team is a team of the product: either missing is a broken directory, a fault and not an outcome.
    if (agentName.isNone()) throw new Error('The agent replying is not in the directory');
    if (teamName.isNone()) throw new Error('The owner team of the ticket is not in the directory');
    const values = { agentDisplayName: agentName.unwrap(), productName: product.productName, teamName: teamName.unwrap(), ticketNumber: ticket.number };
    return {
      signature: product.signature === null ? null : signatureIn(bodyFormat, renderSignature(product.signature, values), product.customerLanguage),
      senderName: product.senderName === SenderNameOption.PRODUCT_ONLY ? values.teamName : `${values.agentDisplayName} · ${values.productName}`,
    };
  }
}

/** A rendered signature in the format of the reply's body: the markdown itself, or its plain text (ADR-0087 §7: links as `text <url>`, images by their label). */
const signatureIn = (format: MessageBodyFormat, markdown: string, language: CustomerLanguage): string => (format === 'MARKDOWN' ? markdown : plainTextOf(markdown, 'MARKDOWN', { image: imageLabelOf(language) }));
