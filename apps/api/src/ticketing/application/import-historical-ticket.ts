import type { AppLogger } from '../../shared/application/app-logger.js';
import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContext, DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, None, Ok, Some } from '../../shared/kernel/result.js';
import type { Option, Result } from '../../shared/kernel/result.js';
import { isStatusCategory, StatusCategory } from '../../shared/kernel/status-category.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { EmailConversation } from '../domain/email-conversation.js';
import type { EmailConversationRepository } from '../domain/email-conversation.repository.js';
import { Message } from '../domain/message.js';
import type { MessageAuthor } from '../domain/message.js';
import type { MessageRepository } from '../domain/message.repository.js';
import { importedExternalId, Ticket } from '../domain/ticket.js';
import type { StatusMove } from '../domain/ticket.js';
import { TicketNumber } from '../domain/ticket-number.js';
import type { TicketRepository } from '../domain/ticket.repository.js';
import { MessageVisibility, TicketSource } from '../domain/ticket-vocabulary.js';
import { InvalidMessageDataError, InvalidTicketDataError, OpenTicketNotAllowedError, TicketNotModifiableError } from '../domain/ticketing.errors.js';
import type { RequesterConflictError, TicketAlreadyExistsError } from '../domain/ticketing.errors.js';
import type { ContactDirectory } from './ports/contact.directory.js';
import type { ImportAgentDirectory } from './ports/import-agent.directory.js';
import type { ImportMailboxDirectory } from './ports/import-mailbox.directory.js';
import type { ProductIntake, ProductIntakeDirectory } from './ports/product-intake.directory.js';
import type { ProductTeamDirectory } from './ports/product-team.directory.js';
import type { StatusDirectory } from './ports/status.directory.js';
import type { TeamDirectory } from './ports/team.directory.js';
import type { TicketNumberSequence } from './ports/ticket-number-sequence.js';
import type { ImportedCommentRecord, ImportedTicketRecord } from './ports/ticket-import.source.js';

/** The reason of the `SYSTEM` actor of the import command (ADR-0078 §1): the only actor that may import. */
export const IMPORT_REASON = 'import';

export interface ImportHistoricalTicketCommand {
  readonly actor: ActorRef;
  /** The ticket as the source's adapter normalized it. PERSONAL DATA. */
  readonly record: ImportedTicketRecord;
  readonly correlationId?: string;
}

/** Why a ticket of the source is not imported (ADR-0078 §2-§3); the report lists it by its source id. */
export type ImportRejectionReason = 'requester_without_email' | 'unknown_product' | 'unknown_team' | 'unknown_mailbox' | 'unmapped_status' | 'no_comments' | 'invalid_data';
/** Why a new pass leaves an imported ticket as it is: answered here since (Tasuke is its source of truth), CLOSED or discarded here, or unchanged in the source. */
export type ImportSkipReason = 'answered_in_tasuke' | 'not_modifiable' | 'unchanged';

/** What became of one ticket of the source. `comments` counts the comments written: all of them on an import, the new ones on an update. Ids and codes only. */
export type ImportHistoricalTicketOutcome =
  | { readonly outcome: 'imported'; readonly ticketId: string; readonly number: string; readonly comments: number }
  | { readonly outcome: 'updated'; readonly ticketId: string; readonly number: string; readonly comments: number }
  | { readonly outcome: 'skipped'; readonly ticketId: string; readonly number: string; readonly reason: ImportSkipReason }
  | { readonly outcome: 'rejected'; readonly reason: ImportRejectionReason; readonly field?: string };

/** A lost race for a contact or for the ticket's key, and a stale write: the command may run the ticket again. */
export type ImportHistoricalTicketError = OpenTicketNotAllowedError | RequesterConflictError | TicketAlreadyExistsError | ConcurrencyError;

type ImportResult = Result<ImportHistoricalTicketOutcome, ImportHistoricalTicketError>;

/** A comment ready to be written: its namespaced source id and its author here. */
interface PreparedComment {
  readonly record: ImportedCommentRecord;
  readonly externalId: string;
  readonly author: MessageAuthor;
}

const sameAddress = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase();
const byCreation = (a: ImportedCommentRecord, b: ImportedCommentRecord): number => a.createdAt.getTime() - b.createdAt.getTime();

/**
 * Brings one ticket of another help desk with its history (ADR-0078 §2-§6). It is not a customer channel: nothing is scheduled, delivered, acknowledged or
 * notified, and no SLA clock starts (golden rules 1 and 4); the ticket records `ticketing.ticket-imported` only and its messages record nothing. In this order:
 *
 * 1. Only the import command's `SYSTEM` actor may run it.
 * 2. Refuses, as a `rejected` outcome that writes nothing, a ticket without a requester address (it could not be answered by e-mail), without comments, for a
 *    product that takes no tickets, a team that is not the product's or a mailbox that is not the product's connected one, in a category the product has no
 *    status for, or whose data the model refuses.
 * 3. The status: the one the mapping chose when it is an active status of the product in that category, else the product's default for the category (the
 *    `NEW` of intake, or its first active status of the category in the catalog's order). The ticket pins the product's workflow version in force.
 * 4. A ticket imported before (product, source `EMAIL` and `zendesk:<id>`) is refreshed instead: left alone when a message was written in Tasuke since
 *    (`answered_in_tasuke`) or it is CLOSED or discarded here; otherwise only the comments it does not have yet are added, and the status, priority and
 *    subject follow the source, recording no event.
 * 5. Contacts (the requester and any other end user, by address) are resolved by the contacts context BEFORE the transaction (its own unit of work, ADR-0032);
 *    an agent's comment is the agent's with that address (active or not) or an `IMPORTED` author with the name only; the assignee is kept only when it is an
 *    active agent of the owner team (§4). The number is reserved before the transaction too (ADR-0018: a gap is expected).
 * 6. The ticket, its messages and its e-mail conversation (nobody in copy, no thread yet: §6) are written in one transaction, so its replies leave by e-mail
 *    from the product's mailbox, the first one answering the imported notifications (`DeliverReply`).
 */
export class ImportHistoricalTicket {
  constructor(
    private readonly tickets: TicketRepository,
    private readonly messages: MessageRepository,
    private readonly numbers: TicketNumberSequence,
    private readonly intake: ProductIntakeDirectory,
    private readonly productTeams: ProductTeamDirectory,
    private readonly teams: TeamDirectory,
    private readonly statuses: StatusDirectory,
    private readonly contacts: ContactDirectory,
    private readonly agents: ImportAgentDirectory,
    private readonly mailboxes: ImportMailboxDirectory,
    private readonly conversations: EmailConversationRepository,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
    private readonly logger: AppLogger,
  ) {}

  async execute(command: ImportHistoricalTicketCommand): Promise<ImportResult> {
    const { actor, record } = command;
    if (actor.type !== 'SYSTEM' || actor.reason !== IMPORT_REASON) return Err(new OpenTicketNotAllowedError());

    const externalId = importedExternalId(record.system, record.sourceId);
    if (externalId === undefined) return this.rejected(undefined, 'invalid_data', 'externalId');
    const requesterEmail = record.requester.email?.trim() ?? '';
    if (requesterEmail === '') return this.rejected(externalId, 'requester_without_email');
    if (record.comments.length === 0) return this.rejected(externalId, 'no_comments');
    const productId = canonicalUuid(record.productId);
    const product = productId === undefined ? None : await this.intake.intakeFor(productId);
    if (product.isNone()) return this.rejected(externalId, 'unknown_product');
    const ownerTeamId = canonicalUuid(record.ownerTeamId);
    if (ownerTeamId === undefined || !(await this.productTeams.isTeamOf(product.unwrap().productId, ownerTeamId))) return this.rejected(externalId, 'unknown_team');
    if (!(await this.mailboxes.isConnectedMailboxOf(product.unwrap().productId, record.mailboxAddress.trim()))) return this.rejected(externalId, 'unknown_mailbox');
    const status = await this.statusFor(product.unwrap(), record);
    if (status.isNone()) return this.rejected(externalId, 'unmapped_status');
    const comments: Array<{ record: ImportedCommentRecord; externalId: string }> = [];
    for (const comment of [...record.comments].sort(byCreation)) {
      const commentId = importedExternalId(record.system, comment.sourceId);
      if (commentId === undefined) return this.rejected(externalId, 'invalid_data', 'externalId');
      comments.push({ record: comment, externalId: commentId });
    }

    const target = { product: product.unwrap(), ownerTeamId, status: status.unwrap(), externalId, comments, requesterEmail };
    const earlier = await this.tickets.findByExternalId({ productId: target.product.productId, source: TicketSource.EMAIL, externalId });
    return earlier.isSome() ? this.refresh(command, earlier.unwrap(), target) : this.create(command, target);
  }

  private async create(command: ImportHistoricalTicketCommand, target: ImportTarget): Promise<ImportResult> {
    const { actor, record, correlationId } = command;
    const requester = await this.contacts.resolve({ actor, requester: { email: target.requesterEmail, ...(record.requester.name.trim() === '' ? {} : { displayName: record.requester.name }) }, correlationId });
    if (requester.isErr()) return requester.unwrapErr() instanceof InvalidTicketDataError ? this.rejected(target.externalId, 'invalid_data', 'contact') : (requester as Result<never, RequesterConflictError | ConcurrencyError>);
    const contactId = requester.unwrap().contactId;
    const snapshot = await this.contacts.snapshotOf(contactId);
    if (snapshot.isNone()) return this.rejected(target.externalId, 'invalid_data', 'contactId');
    const prepared = await this.prepare(command, target.comments, { email: target.requesterEmail, contactId });
    if (prepared.isErr()) return prepared;
    const assigneeId = await this.assigneeFor(record.assigneeEmail, target.ownerTeamId);
    const number = TicketNumber.of(target.product.prefix, await this.numbers.next(target.product.prefix));
    if (number.isErr()) return this.rejected(target.externalId, 'invalid_data', 'number'); // a prefix of the product that makes no number: a fault of its data

    const ctx = this.contexts.create({ actor, correlationId });
    const all = prepared.unwrap();
    const saved = await this.unitOfWork.run(async (): Promise<Result<{ ticketId: string; number: string }, InvalidTicketDataError | InvalidMessageDataError | TicketAlreadyExistsError | ConcurrencyError>> => {
      const imported = Ticket.import(
        {
          number: number.unwrap(),
          productId: target.product.productId,
          ownerTeamId: target.ownerTeamId,
          status: target.status,
          workflowVersion: target.product.workflowVersion,
          importedFrom: record.system,
          externalId: record.sourceId,
          assigneeId,
          priority: record.priority,
          subject: record.subject,
          contactId,
          contact: snapshot.unwrap(),
          firstMessageBody: (all[0] as PreparedComment).record.body,
          messageCount: all.length,
          createdAt: record.createdAt,
          statusChangedAt: record.statusChangedAt,
          lastMessageAt: lastWritten(all, record.createdAt),
        },
        ctx,
      );
      if (imported.isErr()) return imported;
      const ticket = imported.unwrap();
      const built = buildMessages(ticket.id, all, ctx);
      if (built.isErr()) return built;
      const savedTicket = await this.tickets.save(ticket);
      if (savedTicket.isErr()) return savedTicket;
      for (const message of built.unwrap()) {
        const savedMessage = await this.messages.save(message);
        if (savedMessage.isErr()) return savedMessage;
      }
      const conversation = await this.conversations.save(EmailConversation.imported({ ticketId: ticket.id }));
      if (conversation.isErr()) return conversation;
      return Ok({ ticketId: ticket.id, number: ticket.number });
    });
    if (saved.isErr()) return this.invalidOr(target.externalId, saved.unwrapErr());
    const { ticketId, number: ticketNumber } = saved.unwrap();
    this.logger.info('ticket_imported', { number: ticketNumber, externalId: target.externalId, comments: all.length });
    return Ok({ outcome: 'imported', ticketId, number: ticketNumber, comments: all.length });
  }

  private async refresh(command: ImportHistoricalTicketCommand, earlier: Ticket, target: ImportTarget): Promise<ImportResult> {
    const { actor, record, correlationId } = command;
    const thread = await this.messages.findByTicket(earlier.id);
    if (thread.some((message) => message.externalId === undefined)) return this.skipped(earlier, target.externalId, 'answered_in_tasuke');
    const known = new Set(thread.map((message) => message.externalId));
    const fresh = target.comments.filter((comment) => !known.has(comment.externalId));
    const prepared = await this.prepare(command, fresh, { email: target.requesterEmail, contactId: earlier.contactId });
    if (prepared.isErr()) return prepared;

    const ctx = this.contexts.create({ actor, correlationId });
    const added = prepared.unwrap();
    const saved = await this.unitOfWork.run(async (): Promise<Result<boolean, InvalidTicketDataError | InvalidMessageDataError | TicketNotModifiableError | TicketAlreadyExistsError | ConcurrencyError>> => {
      const ticket = Ticket.fromSnapshot(earlier.toSnapshot()); // built per attempt: the driver may run this again
      const changed = ticket.refreshImport(
        { status: target.status, priority: record.priority, subject: record.subject, statusChangedAt: record.statusChangedAt, addedMessages: added.length, lastMessageAt: lastWritten(target.comments, record.createdAt) },
        ctx,
      );
      if (changed.isErr()) return changed;
      if (!changed.unwrap()) return Ok(false);
      const built = buildMessages(ticket.id, added, ctx);
      if (built.isErr()) return built;
      const savedTicket = await this.tickets.save(ticket);
      if (savedTicket.isErr()) return savedTicket;
      for (const message of built.unwrap()) {
        const savedMessage = await this.messages.save(message);
        if (savedMessage.isErr()) return savedMessage;
      }
      return Ok(true);
    });
    if (saved.isErr()) {
      const error = saved.unwrapErr();
      return error instanceof TicketNotModifiableError ? this.skipped(earlier, target.externalId, 'not_modifiable') : this.invalidOr(target.externalId, error);
    }
    if (!saved.unwrap()) return this.skipped(earlier, target.externalId, 'unchanged');
    this.logger.info('ticket_import_updated', { number: earlier.number, externalId: target.externalId, comments: added.length });
    return Ok({ outcome: 'updated', ticketId: earlier.id, number: earlier.number, comments: added.length });
  }

  /** The status of category `record.statusCategory` the ticket goes to (ADR-0078 §3, golden rule 5); `None` when the product has none of that category. */
  private async statusFor(product: ProductIntake, record: ImportedTicketRecord): Promise<Option<StatusMove>> {
    const category = record.statusCategory;
    if (!isStatusCategory(category)) return None;
    const fits = async (statusId: string): Promise<boolean> =>
      (await this.statuses.isActive(product.productId, statusId)) && (await this.statuses.categoryOf(product.productId, statusId)).map((found) => found === category).unwrapOr(false);
    const mapped = record.statusId === undefined ? undefined : canonicalUuid(record.statusId);
    if (mapped !== undefined && (await fits(mapped))) return Some({ statusId: mapped, statusCategory: category });
    if (category === StatusCategory.NEW) return Some({ statusId: product.statusId, statusCategory: category }); // the product's default NEW status (ADR-0020)
    for (const statusId of await this.statuses.statusIdsOf(product.productId)) {
      if (await fits(statusId)) return Some({ statusId, statusCategory: category });
    }
    return None;
  }

  /** The authors of the comments (ADR-0078 §3-§4), resolving each address once; contacts are resolved here, outside the ticket's transaction. */
  private async prepare(
    command: ImportHistoricalTicketCommand,
    comments: ReadonlyArray<{ record: ImportedCommentRecord; externalId: string }>,
    requester: { readonly email: string; readonly contactId: string },
  ): Promise<Result<PreparedComment[], RequesterConflictError | ConcurrencyError>> {
    const known = new Map<string, MessageAuthor>();
    const prepared: PreparedComment[] = [];
    for (const comment of comments) {
      const { kind, name } = comment.record.author;
      const email = comment.record.author.email?.trim() ?? '';
      const key = `${kind}|${email.toLowerCase()}`;
      let author = email === '' ? undefined : known.get(key);
      if (author === undefined) {
        if (email === '') {
          author = { type: 'IMPORTED', displayName: name };
        } else if (kind === 'AGENT') {
          const agent = await this.agents.findByEmail(email);
          author = agent.isSome() ? { type: 'AGENT', id: agent.unwrap().agentId } : { type: 'IMPORTED', displayName: name };
        } else if (sameAddress(email, requester.email)) {
          author = { type: 'CONTACT', id: requester.contactId };
        } else {
          const resolved = await this.contacts.resolve({ actor: command.actor, requester: { email, ...(name.trim() === '' ? {} : { displayName: name }) }, correlationId: command.correlationId });
          if (resolved.isErr()) {
            // An address the contacts context cannot make a contact of is still somebody who wrote: their name stays, never a guess at who they are.
            if (!(resolved.unwrapErr() instanceof InvalidTicketDataError)) return resolved as Result<never, RequesterConflictError | ConcurrencyError>;
            author = { type: 'IMPORTED', displayName: name };
          } else {
            author = { type: 'CONTACT', id: resolved.unwrap().contactId };
          }
        }
        if (email !== '') known.set(key, author);
      }
      prepared.push({ record: comment.record, externalId: comment.externalId, author });
    }
    return Ok(prepared);
  }

  /** The assignee only when the address matched an ACTIVE agent of the owner team (ADR-0078 §4, ADR-0063 §3); otherwise the ticket waits in the team's queue. */
  private async assigneeFor(email: string | undefined, ownerTeamId: string): Promise<string | null> {
    if (email === undefined || email.trim() === '') return null;
    const agent = await this.agents.findByEmail(email.trim());
    if (agent.isNone() || !agent.unwrap().active) return null;
    const { agentId } = agent.unwrap();
    return (await this.teams.hasMember(ownerTeamId, agentId)) ? agentId : null;
  }

  private invalidOr(externalId: string, error: InvalidTicketDataError | InvalidMessageDataError | TicketAlreadyExistsError | ConcurrencyError): ImportResult {
    if (error instanceof InvalidTicketDataError || error instanceof InvalidMessageDataError) return this.rejected(externalId, 'invalid_data', error.field);
    return Err(error);
  }

  /** Logged by the source id only, never by anything the record says of a person (golden rule 7). */
  private rejected(externalId: string | undefined, reason: ImportRejectionReason, field?: string): ImportResult {
    this.logger.warn('ticket_import_rejected', { ...(externalId === undefined ? {} : { externalId }), reason, ...(field === undefined ? {} : { field }) });
    return Ok({ outcome: 'rejected', reason, ...(field === undefined ? {} : { field }) });
  }

  private skipped(ticket: Ticket, externalId: string, reason: ImportSkipReason): ImportResult {
    this.logger.info('ticket_import_skipped', { number: ticket.number, externalId, reason });
    return Ok({ outcome: 'skipped', ticketId: ticket.id, number: ticket.number, reason });
  }
}

/** What `execute` checked before choosing between creating and refreshing. */
interface ImportTarget {
  readonly product: ProductIntake;
  readonly ownerTeamId: string;
  readonly status: StatusMove;
  readonly externalId: string;
  readonly comments: ReadonlyArray<{ record: ImportedCommentRecord; externalId: string }>;
  readonly requesterEmail: string;
}

/** The instant of the newest comment, never before the ticket was created. */
function lastWritten(comments: ReadonlyArray<{ readonly record: ImportedCommentRecord }>, createdAt: Date): Date {
  let last = createdAt;
  for (const { record } of comments) if (record.createdAt > last) last = record.createdAt;
  return last;
}

/** The imported messages of the comments (ADR-0078 §2-§4, §7): PUBLIC or INTERNAL as the customer saw them, with their source ids and notification Message-IDs. */
function buildMessages(ticketId: string, comments: readonly PreparedComment[], ctx: DomainContext): Result<Message[], InvalidMessageDataError> {
  const built: Message[] = [];
  for (const { record, externalId, author } of comments) {
    const message = Message.import(
      { ticketId, visibility: record.public ? MessageVisibility.PUBLIC : MessageVisibility.INTERNAL, author, body: record.body, createdAt: record.createdAt, externalId, knownMessageIds: record.notificationMessageIds },
      ctx,
    );
    if (message.isErr()) return message;
    built.push(message.unwrap());
  }
  return Ok(built);
}
