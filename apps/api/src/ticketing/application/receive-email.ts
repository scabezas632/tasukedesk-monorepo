import type { AppLogger } from '../../shared/application/app-logger.js';
import type { Scheduler } from '../../shared/application/scheduler.js';
import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { DomainContext, DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { TenantId } from '../../shared/kernel/tenant-id.js';
import { Attachment, attachmentNameOf, customerLimitsOf, ScanStatus } from '../domain/attachment.js';
import type { AttachmentLimitsConfig } from '../domain/attachment.js';
import type { AttachmentRepository } from '../domain/attachment.repository.js';
import { AttachmentType, claimedTypeOf, classifyAttachment, MEDIA_TYPE_OF } from '../domain/attachment-type.js';
import { EmailConversation } from '../domain/email-conversation.js';
import type { EmailConversationRepository } from '../domain/email-conversation.repository.js';
import type { QuotedMessageSpan } from '../../shared/kernel/message-body.js';
import { Message, RejectedAttachmentReason } from '../domain/message.js';
import type { EmailDetailsInput, InlineImage, LinkMark, RejectedAttachment } from '../domain/message.js';
import type { MessageRepository } from '../domain/message.repository.js';
import { cleanSubject, Ticket } from '../domain/ticket.js';
import { TicketNumber } from '../domain/ticket-number.js';
import type { TicketRepository } from '../domain/ticket.repository.js';
import { TicketOriginKind, TicketSource, TicketStateType } from '../domain/ticket-vocabulary.js';
import type { TicketOrigin } from '../domain/ticket-vocabulary.js';
import { EmailAlreadyReceivedError, InvalidTicketDataError } from '../domain/ticketing.errors.js';
import type { InvalidMessageDataError, RequesterConflictError, TicketAlreadyExistsError } from '../domain/ticketing.errors.js';
import type { AddCustomerMessage, AddCustomerMessageError, ReceivedFiles } from './add-customer-message.js';
import { expireTaskOf } from './attachment-expiry.js';
import type { ErasedRecords } from './ports/erased-records.js';
import type { AttachmentStore } from './ports/attachment.store.js';
import type { ContactDirectory } from './ports/contact.directory.js';
import type { InternalSenderDirectory } from './ports/internal-sender.directory.js';
import type { MalwareScanner } from './ports/malware.scanner.js';
import type { ProductActivityDirectory } from './ports/product-activity.directory.js';
import type { ProductIntakeDirectory } from './ports/product-intake.directory.js';
import type { TicketNumberSequence } from './ports/ticket-number-sequence.js';
import type { RecordAgentEmail, RecordAgentEmailError } from './record-agent-email.js';
import { scanHeldTaskOf, scanOrHold } from './scan-held-attachments.js';
import type { ScanRound } from './scan-held-attachments.js';
import { sniffAttachment } from './sniff-attachment.js';
import type { TicketSlaKeeper } from './ticket-sla-keeper.js';

/** A file of an inbound e-mail, as the e-mail adapter read it: its bytes, its name, and whether Tasuke made it from the e-mail (agents only). */
export interface InboundFile {
  /** PERSONAL DATA, like any file name. */
  readonly filename: string;
  readonly content: Uint8Array;
  readonly derived: boolean;
  /** Its `Content-ID`, without angle brackets (`null` without one), and whether the HTML shows it in place (`cid:`, ADR-0073 §1). */
  readonly contentId: string | null;
  readonly inline: boolean;
}

/** An `[image: X]` marker of the body (ADR-0073 §1), with the `Content-ID` of the inline file it stands for. */
export interface InboundImageMarker {
  readonly start: number;
  readonly length: number;
  readonly contentId: string;
}

/**
 * One e-mail, read and decided by the e-mail adapter (ADR-0048): which product it belongs to (§3, `null`: triage), what it refers to (§4: the `Message-ID`s it
 * answers, ticket numbers found in our `Message-ID`s among them, ticket numbers of the subaddresses it was sent to), who sent it and whether that sender passed
 * SPF or DKIM aligned with `From`, and its content (§6). PERSONAL DATA: the addresses, the subject, the body and the files.
 */
export interface ReceiveEmailCommand {
  readonly tenantId: TenantId;
  readonly mailboxId: string;
  /** The provider's conversation the e-mail is in, in that mailbox. */
  readonly threadId: string;
  readonly productId: string | null;
  /** Its `Message-ID`, without the angle brackets (or one derived from the provider's id when it had none). */
  readonly messageId: string;
  /** `In-Reply-To`, then `References` from the newest, without the angle brackets. */
  readonly references: readonly string[];
  readonly referencedNumbers: readonly string[];
  readonly plusNumbers: readonly string[];
  readonly from: { readonly address: string; readonly displayName: string | null };
  readonly senderAuthenticated: boolean;
  /** The other recipients (`To`, `Cc`), normalized, without the mailboxes and the sender. */
  readonly participants: readonly string[];
  /** Without `Re:`/`Fwd:`; `null` when it had none. */
  readonly subject: string | null;
  readonly body: string;
  readonly quoteStart: number | null;
  /** ADR-0073 §2: where the customer's signature starts in the body, before the quote; `null` without one. */
  readonly signatureStart: number | null;
  /** ADR-0073 §1: the markers of the body that stand for an inline file of `files`. */
  readonly inlineImages: readonly InboundImageMarker[];
  /** ADR-0108 §4: the link marks of the body, measured on it as it is here; none by default. */
  readonly links?: readonly LinkMark[];
  /** ADR-0137 §5: where the data tables of the body stand, in columns of spaces; none by default. */
  readonly tables?: ReadonlyArray<{ readonly start: number; readonly length: number }>;
  /** ADR-0167 §1: the messages the body quotes, from the first one to its end; none by default. */
  readonly quotedMessages?: readonly QuotedMessageSpan[];
  /** ADR-0167 §2: the e-mail forwards them; a reply by default. */
  readonly forwardsQuoted?: boolean;
  readonly truncated: boolean;
  readonly files: readonly InboundFile[];
  readonly correlationId?: string;
}

export type ReceiveEmailOutcome =
  | { readonly kind: 'OPENED' | 'ADDED' | 'REPLY' | 'NOTE'; readonly ticketId: string; readonly messageId: string }
  | { readonly kind: 'DUPLICATE' }
  | { readonly kind: 'IGNORED'; readonly reason: 'NOTE_NOT_ALLOWED' };

export type ReceiveEmailError = InvalidTicketDataError | InvalidMessageDataError | RequesterConflictError | ConcurrencyError | TicketAlreadyExistsError | AddCustomerMessageError | RecordAgentEmailError;

/** What storing the files of an e-mail needs (ADR-0049): the rows, the bytes, the optional scanner, the installation's limits and allowlist. */
export interface InboundFileHandling {
  readonly attachments: AttachmentRepository;
  readonly store: AttachmentStore;
  readonly scanner: MalwareScanner;
  readonly limits: AttachmentLimitsConfig;
  readonly allowedTypes: readonly AttachmentType[];
  /** Schedules the daily expiry of the organization (ADR-0072 §7) when a received file is linked. */
  readonly scheduler: Scheduler;
}

export interface ReceiveEmailDeps {
  readonly tickets: TicketRepository;
  readonly messages: MessageRepository;
  readonly conversations: EmailConversationRepository;
  readonly intake: ProductIntakeDirectory;
  /** ADR-0115 §4: an inactive product's mail goes to triage, never onto its tickets. */
  readonly activity: ProductActivityDirectory;
  readonly numbers: TicketNumberSequence;
  readonly contacts: ContactDirectory;
  readonly internalSenders: InternalSenderDirectory;
  readonly addCustomerMessage: AddCustomerMessage;
  /** ADR-0150: the e-mail of an active agent in a ticket's thread, stored as a delivered reply or an internal note, whatever the agent may do in the panel. */
  readonly recordAgentEmail: RecordAgentEmail;
  readonly unitOfWork: UnitOfWork;
  readonly contexts: DomainContextFactory;
  readonly logger: AppLogger;
  readonly files: InboundFileHandling;
  /** The customer's SLA clocks (ADR-0058): a ticket opened in a product gets them when its SLA is on. */
  readonly sla: TicketSlaKeeper;
  /** ADR-0191 §8: what was erased, so that it does not come back. */
  readonly erased: Pick<ErasedRecords, 'hasEmail'>;
}

/** The prefix of the tickets that have no product yet (ADR-0018). */
const TRIAGE_PREFIX = 'TRI';
/** The body of an e-mail that brought neither text nor a file it could keep: a message is never empty. */
export const NO_TEXT = '(sin texto)';
const MAX_SUBJECT = 200;

interface KeptFile {
  readonly id: string;
  readonly filename: string;
  readonly type: AttachmentType;
  readonly size: number;
  readonly sha256: string;
  readonly scanStatus: ScanStatus;
  readonly derived: boolean;
  /** The `Content-ID` of a file the HTML shows in place (ADR-0073 §1): what an `[image: X]` marker of the body is resolved by; `null` for any other. */
  readonly inlineContentId: string | null;
}

/**
 * Receives one e-mail (ADR-0048 §4-7, ADR-0034 §1, ADR-0035 §3). In this order:
 * 1. A `Message-ID` the organization received before is a replay: nothing is written (one e-mail polled twice, or reaching two mailboxes).
 * 2. Its files are checked (count, size, type by content; a derived file is text) and their bytes stored; a refused one is named on the message with why.
 * 3. The ticket it answers is looked for: a stored `Message-ID` it refers to, else a number in one of our `Message-ID`s, else the subaddress it was sent to.
 *    NEVER the subject. The ticket must be of the product decided for the e-mail (or a triage ticket for triage mail).
 * 4. Found, and the sender passed SPF or DKIM aligned (a ticket moved to another product, or a CLOSED one whose chain ends in one, hands a customer message to the ticket it became, one hop, ADR-0095 section 7): the ticket's requester (its contact) adds a customer message, even when that address is an active
 *    agent's (ADR-0048, update of 2026-10-19); otherwise an ACTIVE agent of the organization, of any team or product (ADR-0150), is recorded by `RecordAgentEmail`: a public
 *    reply of that agent, already delivered, when the customer received the e-mail (never when only another agent did), else an internal note, both without the panel's access policy (a ticket that takes neither,
 *    CLOSED without an open follow-up or DISCARDED, is an error and the adapter quarantines the e-mail); otherwise somebody in To/Cc of an accepted customer e-mail adds a customer message with their own contact as author.
 * 5. Otherwise a NEW ticket: of the product (or of triage when the product takes no tickets, or none was decided), from the sender's contact (ADR-0032, the
 *    name of From only when the contact is created). `ticket-opened` is the hook of the acknowledgement (ADR-0050, built later).
 * The mail of an INACTIVE product's mailbox, or mail of no product answering a ticket of an inactive product (ADR-0115 §4), is checked before 4: it always opens
 * a triage ticket (none of its tickets gets it or changes), linked by its origin to the ticket it answers when 4 would have added it there.
 * Nothing personal is logged: ids and closed codes only.
 */
export class ReceiveEmail {
  constructor(private readonly deps: ReceiveEmailDeps) {}

  async execute(command: ReceiveEmailCommand): Promise<Result<ReceiveEmailOutcome, ReceiveEmailError>> {
    const { messages, logger } = this.deps;
    const ctx = this.deps.contexts.create({ actor: { type: 'SYSTEM', tenantId: command.tenantId, reason: 'email-intake' }, correlationId: command.correlationId });
    if ((await messages.findByEmailMessageId([command.messageId])).isSome()) return Ok({ kind: 'DUPLICATE' });
    if (await this.deps.erased.hasEmail(command.messageId)) return Ok({ kind: 'DUPLICATE' }); // it was received, and erased with its person: the mailbox still has it

    const { kept, rejected } = await this.storeFiles(command, ctx);
    const keptIds = kept.map((file) => file.id);
    const body = command.body === '' && kept.length === 0 ? NO_TEXT : command.body;
    const original = body === command.body; // a body replaced by NO_TEXT keeps none of the offsets
    const email: EmailDetailsInput = {
      messageId: command.messageId,
      senderAuthenticated: command.senderAuthenticated,
      quoteStart: original ? command.quoteStart : null,
      truncated: command.truncated,
      rejectedAttachments: rejected,
      signatureStart: original ? command.signatureStart : null,
      inlineImages: original ? inlineImagesOf(command.inlineImages, kept) : [],
      links: original ? (command.links ?? []) : [],
      tables: original ? (command.tables ?? []) : [],
      quotedMessages: original ? (command.quotedMessages ?? []) : [],
      forwardsQuoted: command.forwardsQuoted === true,
    };
    let outcome: Result<ReceiveEmailOutcome, ReceiveEmailError>;
    try {
      outcome = await this.receive(command, ctx, body, email, kept);
    } catch (error) {
      await this.forget(command.tenantId, keptIds);
      throw error;
    }
    const value = outcome.isOk() ? outcome.unwrap() : undefined;
    if (value === undefined || value.kind === 'DUPLICATE' || value.kind === 'IGNORED') await this.forget(command.tenantId, keptIds); // nothing linked them
    if (value !== undefined && value.kind !== 'DUPLICATE') logger.info('email_received', { mailboxId: command.mailboxId, outcome: value.kind, ...('ticketId' in value ? { ticketId: value.ticketId } : {}), files: kept.length, refusedFiles: rejected.length });
    return outcome;
  }

  private async receive(command: ReceiveEmailCommand, ctx: DomainContext, body: string, email: EmailDetailsInput, kept: readonly KeptFile[]): Promise<Result<ReceiveEmailOutcome, ReceiveEmailError>> {
    const answered = await this.threadTarget(command);
    const target = answered?.frozen === true && answered.productId === null && answered.ticketState.type === TicketStateType.PENDING_TRIAGE ? undefined : answered; // ADR-0191 §5: no product to follow it in
    const inactiveProductId = await this.inactiveProductOf(command, target);
    if (inactiveProductId !== undefined) {
      this.deps.logger.warn('email_product_inactive', { mailboxId: command.mailboxId, productId: inactiveProductId }); // to triage: no mail is lost for it
      return this.open(command, ctx, body, email, kept, { origin: await this.inactiveReplyOrigin(command, target) });
    }
    if (target !== undefined && command.senderAuthenticated) {
      const from = command.from.address.trim().toLowerCase(); // addresses are compared normalized (ADR-0032)
      if (isRequester(target, from)) return this.add(command, ctx, target, body, email, kept); // the requester wins, even an agent (ADR-0048, 2026-10-19)
      const agent = await this.deps.internalSenders.activeAgentByEmail(from);
      if (agent.isSome()) return this.agentEmail(command, ctx, target, body, email, agent.unwrap(), kept);
      if (await this.inCopy(target, from)) return this.add(command, ctx, target, body, email, kept);
    }
    return this.open(command, ctx, body, email, kept);
  }

  /**
   * A customer message of the sender, with their own contact as author, on the ticket the e-mail answers; for a ticket moved to another product (that one, or
   * the last of the chain of a CLOSED one), `AddCustomerMessage` takes it to the ticket it became (ADR-0095 section 7). Only an authenticated sender gets here.
   */
  private async add(command: ReceiveEmailCommand, ctx: DomainContext, ticket: Ticket, body: string, email: EmailDetailsInput, kept: readonly KeptFile[]): Promise<Result<ReceiveEmailOutcome, ReceiveEmailError>> {
    const contact = await this.contactOf(command);
    if (contact.isErr()) return contact;
    const added = await this.deps.addCustomerMessage.receiveEmail({ ctx, contactId: contact.unwrap(), ticketId: ticket.id, body, email, files: this.linker(command, ctx, kept) });
    if (added.isErr()) return added.unwrapErr() instanceof EmailAlreadyReceivedError ? Ok({ kind: 'DUPLICATE' }) : Err(added.unwrapErr() as ReceiveEmailError);
    return Ok({ kind: 'ADDED', ...added.unwrap() });
  }

  /** ADR-0048 §4: the ticket the e-mail answers, by a stored Message-ID, a number in one of our Message-IDs, then a subaddress; of the decided product only. */
  private async threadTarget(command: ReceiveEmailCommand): Promise<Ticket | undefined> {
    const belongs = (ticket: Ticket): boolean => ticket.productId === command.productId || (command.productId === null && ticket.number.startsWith(`${TRIAGE_PREFIX}-`));
    const referenced = await this.deps.messages.findByEmailMessageId(command.references);
    if (referenced.isSome()) {
      const ticket = await this.deps.tickets.findById(referenced.unwrap().ticketId);
      if (ticket.isSome() && belongs(ticket.unwrap())) return ticket.unwrap();
    }
    for (const number of [...command.referencedNumbers, ...command.plusNumbers]) {
      const ticket = await this.deps.tickets.findByNumber(number);
      if (ticket.isSome() && belongs(ticket.unwrap())) return ticket.unwrap();
    }
    return undefined;
  }

  /**
   * ADR-0115 §4: the inactive product the e-mail would reach, if any: its mailbox's, or, for mail of no product, the product of the ticket it answers (a
   * triage ticket classified since keeps its TRI- number and still threads it). Mail never joins a ticket of an inactive product.
   */
  private async inactiveProductOf(command: ReceiveEmailCommand, target: Ticket | undefined): Promise<string | undefined> {
    const productId = command.productId ?? target?.productId ?? null;
    return productId !== null && (await this.deps.activity.isInactive(productId)) ? productId : undefined;
  }

  /**
   * ADR-0115 §4: the ticket of the inactive product the e-mail answers, by the rules of step 4 (an authenticated sender who is its requester, an active agent
   * or in copy), as the origin of the triage ticket it opens instead; `null` when it would not have joined it.
   */
  private async inactiveReplyOrigin(command: ReceiveEmailCommand, target: Ticket | undefined): Promise<TicketOrigin | null> {
    if (target === undefined || !command.senderAuthenticated) return null;
    const from = command.from.address.trim().toLowerCase();
    const answers = isRequester(target, from) || (await this.deps.internalSenders.activeAgentByEmail(from)).isSome() || (await this.inCopy(target, from));
    return answers ? { kind: TicketOriginKind.INACTIVE_PRODUCT_REPLY, ticketId: target.id } : null;
  }

  /** An address that was in To or Cc of an accepted customer e-mail of the ticket (ADR-0048 §4). */
  private async inCopy(ticket: Ticket, address: string): Promise<boolean> {
    const conversation = await this.deps.conversations.findByTicket(ticket.id);
    return conversation.isSome() && conversation.unwrap().hasParticipant(address);
  }

  /**
   * ADR-0150: the e-mail of an active agent, with its files (ADR-0049) and the files it could not keep named, recorded by `RecordAgentEmail` as a delivered public reply of
   * that agent or as an internal note (its rules, not the panel's access policy). A ticket that takes neither is answered as the error it is, never swallowed: the e-mail
   * adapter quarantines the e-mail.
   */
  private async agentEmail(
    command: ReceiveEmailCommand,
    ctx: DomainContext,
    ticket: Ticket,
    body: string,
    email: EmailDetailsInput,
    agent: Parameters<RecordAgentEmail['execute']>[0]['actor'],
    kept: readonly KeptFile[],
  ): Promise<Result<ReceiveEmailOutcome, ReceiveEmailError>> {
    const recorded = await this.deps.recordAgentEmail.execute({
      actor: agent, ticketId: ticket.id, body, email, from: command.from, recipients: command.participants, received: (options) => this.linker(command, ctx, kept, options), ...(command.correlationId === undefined ? {} : { correlationId: command.correlationId }),
    });
    if (recorded.isOk()) return Ok({ kind: recorded.unwrap().kind, ticketId: recorded.unwrap().ticketId, messageId: recorded.unwrap().messageId });
    if (recorded.unwrapErr() instanceof EmailAlreadyReceivedError) return Ok({ kind: 'DUPLICATE' });
    this.deps.logger.warn('email_agent_email_refused', { mailboxId: command.mailboxId, ticketId: ticket.id, code: recorded.unwrapErr().code });
    return Err(recorded.unwrapErr());
  }

  /** The sender's contact (ADR-0032 steps 2 to 4): found by address, or created with the name of From, which never updates an existing one. */
  private async contactOf(command: ReceiveEmailCommand): Promise<Result<string, ReceiveEmailError>> {
    const actor = { type: 'SYSTEM' as const, tenantId: command.tenantId, reason: 'email-intake' };
    const displayName = command.from.displayName?.trim();
    const { senderAuthenticated } = command; // ADR-0061 §8: an authenticated sender clears a bounced-address flag of its address
    const named = await this.deps.contacts.resolve({ actor, requester: { email: command.from.address, ...(displayName === undefined || displayName === '' ? {} : { displayName }) }, senderAuthenticated, correlationId: command.correlationId });
    if (named.isOk()) return Ok(named.unwrap().contactId);
    if (!(named.unwrapErr() instanceof InvalidTicketDataError) || displayName === undefined) return Err(named.unwrapErr());
    // A name a contact cannot have (control characters, too long): the address alone.
    const plain = await this.deps.contacts.resolve({ actor, requester: { email: command.from.address }, senderAuthenticated, correlationId: command.correlationId });
    return plain.isOk() ? Ok(plain.unwrap().contactId) : Err(plain.unwrapErr());
  }

  /** A new ticket for the e-mail (ADR-0048 §3-7): of its product, or of triage; `triage` always to triage, with its origin (ADR-0115 §4: an inactive product). */
  private async open(
    command: ReceiveEmailCommand,
    ctx: DomainContext,
    body: string,
    email: EmailDetailsInput,
    kept: readonly KeptFile[],
    triage?: { readonly origin: TicketOrigin | null },
  ): Promise<Result<ReceiveEmailOutcome, ReceiveEmailError>> {
    const contact = await this.contactOf(command);
    if (contact.isErr()) return contact;
    const contactId = contact.unwrap();
    const snapshot = await this.deps.contacts.snapshotOf(contactId);
    if (snapshot.isNone()) return Err(new InvalidTicketDataError('contactId'));
    const ready = command.productId === null || triage !== undefined ? undefined : await this.deps.intake.intakeFor(command.productId);
    const product = ready?.isSome() === true ? ready.unwrap() : undefined;
    if (command.productId !== null && triage === undefined && product === undefined) this.deps.logger.warn('email_product_not_accepting_tickets', { mailboxId: command.mailboxId, productId: command.productId }); // to triage: no mail is lost for it
    const prefix = product?.prefix ?? TRIAGE_PREFIX;
    const number = TicketNumber.of(prefix, await this.deps.numbers.next(prefix));
    if (number.isErr()) return number;
    const subject = subjectOf(command.subject);
    const firstMessageId = ctx.nextId();
    const links = this.linker(command, ctx, kept);
    const saved = await this.deps.unitOfWork.run(async (): Promise<Result<{ ticketId: string }, ReceiveEmailError | EmailAlreadyReceivedError>> => {
      const common = { number: number.unwrap(), source: TicketSource.EMAIL, contactId, contact: snapshot.unwrap(), firstMessageId, firstMessageBody: body === '' ? NO_TEXT : body, subject };
      const opened =
        product === undefined
          ? Ticket.openInTriage({ ...common, origin: triage?.origin ?? null }, ctx)
          : Ticket.open({ ...common, productId: product.productId, ownerTeamId: product.ownerTeamId, statusId: product.statusId, workflowVersion: product.workflowVersion }, ctx);
      if (opened.isErr()) return opened;
      const ticket = opened.unwrap();
      await this.deps.sla.start(ticket, ctx); // none for a ticket in triage: it gets them when it is classified (ADR-0058 §8)
      const first = Message.openingMessage({ id: firstMessageId, ticketId: ticket.id, contactId, body, email, attachmentIds: links.attachmentIds }, ctx);
      if (first.isErr()) return first;
      const savedTicket = await this.deps.tickets.save(ticket);
      if (savedTicket.isErr()) return savedTicket;
      const savedMessage = await this.deps.messages.saveReceived(first.unwrap());
      if (savedMessage.isErr()) return savedMessage;
      await links.link({ messageId: firstMessageId, ticketId: ticket.id });
      return Ok({ ticketId: ticket.id });
    });
    if (saved.isErr()) return saved.unwrapErr() instanceof EmailAlreadyReceivedError ? Ok({ kind: 'DUPLICATE' }) : Err(saved.unwrapErr());
    return Ok({ kind: 'OPENED', ticketId: saved.unwrap().ticketId, messageId: firstMessageId });
  }

  /** What is written with the message, in its unit of work: the rows of its files and the conversation of the ticket that received it. */
  private linker(command: ReceiveEmailCommand, ctx: DomainContext, kept: readonly KeptFile[], options: { readonly joinConversation: boolean } = { joinConversation: true }): ReceivedFiles {
    const { attachments } = this.deps.files;
    const limits = customerLimitsOf(this.deps.files.limits);
    return {
      attachmentIds: kept.map((file) => file.id),
      link: async ({ messageId, ticketId }) => {
        const author = (await this.deps.messages.findById(messageId)).map((message) => message.authorId);
        const contactId = author.isSome() ? author.unwrap() : undefined;
        if (contactId === undefined && kept.length > 0) throw new Error('The message of received files is not stored'); // written just before, in this unit of work
        for (const file of kept) {
          const received = Attachment.received({ ...file, ticketId, messageId, contactId: contactId as string, receivedAt: ctx.now, derived: file.derived }, limits);
          if (received.isErr()) throw received.unwrapErr(); // checked before storing: a bug of ours
          await attachments.add(received.unwrap());
        }
        if (kept.length > 0) await this.deps.files.scheduler.schedule(expireTaskOf(ctx.now)); // joins the unit of work of the message
        if (kept.some((file) => file.scanStatus === ScanStatus.PENDING)) await this.deps.files.scheduler.schedule(scanHeldTaskOf(ctx.now)); // so does this one
        if (!options.joinConversation) return; // an agent's note: its recipients are not the ticket's participants (ADR-0150 §3)
        const thread = { mailboxId: command.mailboxId, threadId: command.threadId };
        const found = await this.deps.conversations.findByTicket(ticketId);
        const conversation = found.isSome() ? found.unwrap() : EmailConversation.start({ ticketId, participants: [], senderAuthenticated: command.senderAuthenticated, thread });
        conversation.join(command.participants, thread);
        const saved = await this.deps.conversations.save(conversation);
        if (saved.isErr()) throw saved.unwrapErr(); // the unit of work retries a conflict of two writers
      },
    };
  }

  /**
   * The files of the e-mail (ADR-0048 §6, ADR-0049 §2-3): each checked on its own (count, size, the total of an e-mail (ADR-0162 §1), type by content; a derived
   * file is ours and plain text) and its bytes stored, before the message is written. A refused file never stops the message.
   */
  private async storeFiles(command: ReceiveEmailCommand, ctx: DomainContext): Promise<{ kept: KeptFile[]; rejected: RejectedAttachment[] }> {
    const kept: KeptFile[] = [];
    const rejected: RejectedAttachment[] = [];
    try {
      await this.checkAndStore(command, ctx, kept, rejected);
    } catch (error) {
      await this.forget(command.tenantId, kept.map((file) => file.id)); // the bytes stored before the fault: no message will take them
      throw error;
    }
    return { kept, rejected };
  }

  private async checkAndStore(command: ReceiveEmailCommand, ctx: DomainContext, kept: KeptFile[], rejected: RejectedAttachment[]): Promise<void> {
    const { store, scanner, allowedTypes } = this.deps.files;
    const limits = customerLimitsOf(this.deps.files.limits);
    const round: ScanRound = {};
    let total = 0;
    for (const file of command.files) {
      const filename = attachmentNameOf(file.filename) ?? (file.derived ? 'mensaje.txt' : 'adjunto');
      const size = file.content.length;
      const refuse = (reason: RejectedAttachment['reason']): void => void rejected.push({ filename, size, reason });
      if (size === 0) refuse(RejectedAttachmentReason.EMPTY);
      else if (kept.length >= limits.maxFilesPerMessage) refuse(RejectedAttachmentReason.TOO_MANY);
      else if (size > limits.maxFileBytes || total + size > limits.maxInboundMessageBytes) refuse(RejectedAttachmentReason.TOO_LARGE);
      else {
        const sniffed = sniffAttachment(file.content, allowedTypes);
        const classified = file.derived ? Ok(AttachmentType.TXT) : classifyAttachment(sniffed, filename, allowedTypes);
        if (classified.isErr()) {
          const { reason } = classified.unwrapErr();
          refuse(reason === 'MACROS' ? RejectedAttachmentReason.MACROS : RejectedAttachmentReason.TYPE_NOT_ALLOWED);
          // ADR-0166 §4: why, by closed codes: the name and the bytes are personal data.
          this.deps.logger.info('email_file_refused', { mailboxId: command.mailboxId, reason, content: 'type' in sniffed ? sniffed.type : sniffed.kind, named: claimedTypeOf(filename) });
        } else {
          const type = classified.unwrap();
          const id = ctx.nextId();
          const scanStatus = await scanOrHold(scanner, { id, content: file.content }, round);
          const stored = await store.put({ tenantId: command.tenantId, attachmentId: id }, [file.content], { contentType: MEDIA_TYPE_OF[type] });
          kept.push({ id, filename, type, size: stored.size, sha256: stored.sha256, scanStatus, derived: file.derived, inlineContentId: file.inline && !file.derived ? file.contentId : null });
          total += size;
        }
      }
    }
  }

  /** The bytes of files no message took (a replay, a refusal, a fault): removed, best effort; the cleanup of the store is the backstop. */
  private async forget(tenantId: TenantId, attachmentIds: readonly string[]): Promise<void> {
    for (const attachmentId of attachmentIds) await this.deps.files.store.delete({ tenantId, attachmentId }).catch(() => undefined);
  }
}

/** ADR-0073 §1: each marker with the id of the stored inline file of its `Content-ID`; a marker of a file refused or never sent is dropped. */
function inlineImagesOf(markers: readonly InboundImageMarker[], kept: readonly KeptFile[]): InlineImage[] {
  return markers.flatMap((marker) => {
    const file = kept.find((candidate) => candidate.inlineContentId !== null && candidate.inlineContentId === marker.contentId);
    return file === undefined ? [] : [{ start: marker.start, length: marker.length, attachmentId: file.id }];
  });
}

/** Whether the address is the one of the ticket's contact, its requester (ADR-0048 §4), compared normalized (ADR-0032). */
function isRequester(ticket: Ticket, address: string): boolean {
  return ticket.toSnapshot().contact.email.trim().toLowerCase() === address.trim().toLowerCase();
}

/** The subject the ticket keeps (ADR-0039): the one of the e-mail, cut to 200 characters; nothing when it cannot be one. */
function subjectOf(raw: string | null): string | null {
  if (raw === null) return null;
  const cut = [...raw.replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, ' ').trim()].slice(0, MAX_SUBJECT).join('');
  return cleanSubject(cut) ?? null;
}
