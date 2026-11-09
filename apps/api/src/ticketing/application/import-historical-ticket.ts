import type { AppLogger } from '../../shared/application/app-logger.js';
import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContext, DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { checkMarkdownBody, literalMarkdownOf, MAX_MARKDOWN_BODY } from '../../shared/kernel/message-body.js';
import type { LiteralBodyPart, MessageBodyFormat } from '../../shared/kernel/message-body.js';
import { Err, None, Ok, Some } from '../../shared/kernel/result.js';
import type { Option, Result } from '../../shared/kernel/result.js';
import { isStatusCategory, StatusCategory } from '../../shared/kernel/status-category.js';
import type { TenantId } from '../../shared/kernel/tenant-id.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { Attachment, attachmentNameOf } from '../domain/attachment.js';
import type { ScanStatus } from '../domain/attachment.js';
import { classifyAttachment, INLINE_ATTACHMENT_TYPES, MEDIA_TYPE_OF } from '../domain/attachment-type.js';
import type { AttachmentType } from '../domain/attachment-type.js';
import { EmailConversation } from '../domain/email-conversation.js';
import type { EmailConversationRepository } from '../domain/email-conversation.repository.js';
import { Message } from '../domain/message.js';
import type { MessageAuthor } from '../domain/message.js';
import type { MessageRepository } from '../domain/message.repository.js';
import { importedExternalId, Ticket } from '../domain/ticket.js';
import type { ImportRefreshInput, StatusMove } from '../domain/ticket.js';
import { TicketNumber } from '../domain/ticket-number.js';
import type { TicketRepository } from '../domain/ticket.repository.js';
import { MessageVisibility, TicketSource, TicketStateType } from '../domain/ticket-vocabulary.js';
import { InvalidMessageDataError, InvalidMessageMarkdownError, InvalidTicketDataError, OpenTicketNotAllowedError, TicketNotModifiableError } from '../domain/ticketing.errors.js';
import type { RequesterConflictError, TicketAlreadyExistsError } from '../domain/ticketing.errors.js';
import { expireTaskOf } from './attachment-expiry.js';
import type { ContactDirectory } from './ports/contact.directory.js';
import type { ImportAttachmentSource } from './ports/import-attachment.source.js';
import type { ImportAgentDirectory } from './ports/import-agent.directory.js';
import type { ImportMailboxDirectory } from './ports/import-mailbox.directory.js';
import type { OpenEscalationsReader } from './ports/open-escalations.reader.js';
import type { ProductIntake, ProductIntakeDirectory } from './ports/product-intake.directory.js';
import type { ProductTeamDirectory } from './ports/product-team.directory.js';
import type { StatusDirectory } from './ports/status.directory.js';
import type { TeamDirectory } from './ports/team.directory.js';
import type { TicketNumberSequence } from './ports/ticket-number-sequence.js';
import type { ImportedBodyPart, ImportedCommentRecord, ImportedTicketRecord } from './ports/ticket-import.source.js';
import { NO_TEXT } from './receive-email.js';
import type { InboundFileHandling } from './receive-email.js';
import { sniffAttachment } from './sniff-attachment.js';

/** The reason of the `SYSTEM` actor of the import command (ADR-0078 §1): the only actor that may import. */
export const IMPORT_REASON = 'import';

/** The uploader of a file whose comment has an `IMPORTED` author: nobody of this organization (the nil UUID). It only decides who may see a PENDING upload, and an imported file is linked at once. */
export const IMPORTED_UPLOADER = '00000000-0000-0000-0000-000000000000';

export interface ImportHistoricalTicketCommand {
  readonly actor: ActorRef;
  /** The ticket as the source's adapter normalized it. PERSONAL DATA. */
  readonly record: ImportedTicketRecord;
  readonly correlationId?: string;
}

/** Why a ticket of the source is not imported (ADR-0078 §2-§3); the report lists it by its source id. */
export type ImportRejectionReason = 'requester_without_email' | 'unknown_product' | 'unknown_team' | 'unknown_mailbox' | 'unmapped_status' | 'no_comments' | 'invalid_data';
/**
 * Why a new pass leaves an imported ticket as it is: answered here since (Tasuke is its source of truth), CLOSED or discarded here, unchanged in the source, or
 * solved (or closed) in the source while it has open escalations here (golden rule 6: a later pass solves it once they are closed).
 */
export type ImportSkipReason = 'answered_in_tasuke' | 'not_modifiable' | 'unchanged' | 'open_escalations';

/** A record handed over only to refresh a ticket imported before (`onlyIfImported`) when none was: nothing is checked, created or written. */
export interface ImportLeftOut {
  readonly outcome: 'left_out';
  readonly reason: 'not_imported';
}

/** Why a file of a comment written was not imported (ADR-0078 §8, ADR-0049 §2-3): the source did not hand it over, it is empty, over the limits or of a refused type. */
export type ImportAttachmentSkipReason = 'unavailable' | 'empty' | 'too_large' | 'too_many' | 'type_not_allowed';

/** A file the operator's report names as not imported. PERSONAL DATA: the file name, for the report only, never a log line. */
export interface SkippedImportAttachment {
  readonly commentSourceId: string;
  readonly fileName: string;
  readonly reason: ImportAttachmentSkipReason;
}

/**
 * What became of one ticket of the source. `comments` counts the comments written: all of them on an import, the new ones on an update; `attachmentsSkipped`
 * names the files of those comments that were not kept. Ids and codes only, but for the file names of the report.
 */
export type ImportHistoricalTicketOutcome =
  | { readonly outcome: 'imported'; readonly ticketId: string; readonly number: string; readonly comments: number; readonly attachmentsSkipped: readonly SkippedImportAttachment[] }
  | { readonly outcome: 'updated'; readonly ticketId: string; readonly number: string; readonly comments: number; readonly attachmentsSkipped: readonly SkippedImportAttachment[] }
  | { readonly outcome: 'skipped'; readonly ticketId: string; readonly number: string; readonly reason: ImportSkipReason }
  | { readonly outcome: 'rejected'; readonly reason: ImportRejectionReason; readonly field?: string }
  | ImportLeftOut;

/**
 * What a dry run says would become of one ticket of the source (ADR-0078 §1): only the checks that write nothing, so a contact the import would refuse is not
 * seen. A ticket imported before gets the same answer a real pass gives it: left alone, left unchanged, or updated with how many comments.
 */
export type ImportHistoricalTicketPreview =
  | { readonly outcome: 'would_import'; readonly comments: number }
  | { readonly outcome: 'would_update'; readonly ticketId: string; readonly number: string; readonly comments: number }
  | { readonly outcome: 'skipped'; readonly ticketId: string; readonly number: string; readonly reason: ImportSkipReason }
  | ImportRejection
  | ImportLeftOut;

type ImportRejection = Extract<ImportHistoricalTicketOutcome, { outcome: 'rejected' }>;

/** A lost race for a contact or for the ticket's key, and a stale write: the command may run the ticket again. */
export type ImportHistoricalTicketError = OpenTicketNotAllowedError | RequesterConflictError | TicketAlreadyExistsError | ConcurrencyError;

type ImportResult = Result<ImportHistoricalTicketOutcome, ImportHistoricalTicketError>;

/** A comment ready to be written: its namespaced source id and its author here. */
interface PreparedComment {
  readonly record: ImportedCommentRecord;
  readonly externalId: string;
  readonly author: MessageAuthor;
}

/** A file whose bytes are in the store: what its row needs once its message is written, and its id at the source, which a comment's layout names it by. */
interface KeptImportFile {
  readonly sourceId: string;
  readonly id: string;
  readonly filename: string;
  readonly type: AttachmentType;
  readonly size: number;
  readonly sha256: string;
  readonly scanStatus: ScanStatus;
}

/** A prepared comment with the files it keeps. */
interface ReadyComment extends PreparedComment {
  readonly files: readonly KeptImportFile[];
}

/** The files of the comments to write: those stored, by comment, and those reported. */
interface StoredFiles {
  readonly comments: ReadyComment[];
  readonly skipped: SkippedImportAttachment[];
  readonly ids: string[];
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
 *    status for, or whose data the model refuses. A ticket the mapping gave no team goes to the product's help desk (ADR-0025). `preview` runs these checks
 *    alone, for a dry run.
 * 3. The status: the one the mapping chose when it is an active status of the product in that category, else the product's default for the category (the
 *    `NEW` of intake, or its first active status of the category in the catalog's order). The ticket pins the product's workflow version in force.
 * 4. A ticket imported before (product, source `EMAIL` and `zendesk:<id>`) is refreshed instead: left alone when a message was written in Tasuke since
 *    (`answered_in_tasuke`) or it is CLOSED or discarded here; otherwise only the comments it does not have yet are added, and the status, priority and
 *    subject follow the source, recording no event. A move into a SOLVED or CLOSED status while the ticket has open escalations is not made at all
 *    (`open_escalations`, golden rule 6). A record the source hands over only to refresh (`onlyIfImported`: solved or closed there, ADR-0078 §1) creates
 *    nothing when no ticket was imported before (`left_out`), before any other check.
 * 5. Contacts (the requester and any other end user, by address) are resolved by the contacts context BEFORE the transaction (its own unit of work, ADR-0032):
 *    an end user's comment is always a contact's (an address that cannot be one rejects the ticket), and only an end user without an address is an
 *    `IMPORTED` author with their name; an agent's comment is the agent's with that address (active or not) or an `IMPORTED` author with the name only; the
 *    assignee is kept only when it is an active agent of the owner team (§4). The number is reserved before the transaction too (ADR-0018: a gap is expected).
 * 6. The files of the comments to write are downloaded and checked as an e-mail's are (ADR-0049: count, size, type by content) and their bytes stored before
 *    the transaction, as `ReceiveEmail` does; one that is not kept is reported, never a reason to refuse the ticket. A comment with files and no text keeps
 *    the files only, or the no-text placeholder when none was kept. Bytes no message took (a rejection, a fault) are deleted.
 * 7. The ticket, its messages, the rows of their files and its e-mail conversation (nobody in copy, no thread yet: §6) are written in one transaction, so its
 *    replies leave by e-mail from the product's mailbox, the first one answering the imported notifications (`DeliverReply`).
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
    private readonly files: InboundFileHandling,
    private readonly attachmentSource: ImportAttachmentSource,
    private readonly escalations: OpenEscalationsReader,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
    private readonly logger: AppLogger,
  ) {}

  async execute(command: ImportHistoricalTicketCommand): Promise<ImportResult> {
    const { actor, record } = command;
    if (actor.type !== 'SYSTEM' || actor.reason !== IMPORT_REASON) return Err(new OpenTicketNotAllowedError());
    if (record.onlyIfImported === true && !(await this.wasImported(record))) return Ok(NOT_IMPORTED);
    const target = await this.check(record);
    if ('outcome' in target) return this.rejected(target.externalId, target.outcome.reason, target.outcome.field);
    const earlier = await this.tickets.findByExternalId({ productId: target.product.productId, source: TicketSource.EMAIL, externalId: target.externalId });
    return earlier.isSome() ? this.refresh(command, earlier.unwrap(), target) : this.create(command, target);
  }

  /**
   * The dry run of `execute` (ADR-0078 §1): the same checks of the record, through the same ports, and whether the ticket would be created or refreshed, with
   * how many comments it would get. A ticket imported before is refreshed on a copy that is never saved, so the answer is the real pass's (`unchanged`,
   * `not_modifiable` or `would_update`). It resolves no contact, reserves no number, downloads no file and writes nothing; it logs nothing either (the
   * command's report says what it found).
   */
  async preview(command: ImportHistoricalTicketCommand): Promise<Result<ImportHistoricalTicketPreview, OpenTicketNotAllowedError>> {
    const { actor, record } = command;
    if (actor.type !== 'SYSTEM' || actor.reason !== IMPORT_REASON) return Err(new OpenTicketNotAllowedError());
    if (record.onlyIfImported === true && !(await this.wasImported(record))) return Ok(NOT_IMPORTED);
    const target = await this.check(record);
    if ('outcome' in target) return Ok(target.outcome);
    const earlier = await this.tickets.findByExternalId({ productId: target.product.productId, source: TicketSource.EMAIL, externalId: target.externalId });
    if (earlier.isNone()) return Ok({ outcome: 'would_import', comments: target.comments.length });
    const ticket = earlier.unwrap();
    const fresh = await this.freshComments(ticket, target);
    const skipped = (reason: ImportSkipReason) => Ok({ outcome: 'skipped' as const, ticketId: ticket.id, number: ticket.number, reason });
    if (fresh === 'answered_in_tasuke') return skipped(fresh);
    if (!refreshable(ticket)) return skipped('not_modifiable');
    if (await this.solvesWithOpenEscalations(ticket, target)) return skipped('open_escalations');
    const changed = Ticket.fromSnapshot(ticket.toSnapshot()).refreshImport(refreshOf(record, target, fresh.length), this.contexts.create({ actor, correlationId: command.correlationId }));
    if (changed.isErr()) {
      const error = changed.unwrapErr();
      return error instanceof TicketNotModifiableError ? skipped('not_modifiable') : Ok({ outcome: 'rejected', reason: 'invalid_data', field: error.field });
    }
    if (!changed.unwrap()) return skipped('unchanged');
    return Ok({ outcome: 'would_update', ticketId: ticket.id, number: ticket.number, comments: fresh.length });
  }

  /**
   * Whether a ticket of the source was imported before, by its product and its id there: what the source asks before it reads a solved or closed ticket
   * it hands over only to refresh (ADR-0078 §1). Read only; an id that is not one was never imported.
   */
  async wasImported(ref: Pick<ImportedTicketRecord, 'system' | 'sourceId' | 'productId'>): Promise<boolean> {
    const externalId = importedExternalId(ref.system, ref.sourceId);
    const productId = canonicalUuid(ref.productId);
    if (externalId === undefined || productId === undefined) return false;
    return (await this.tickets.findByExternalId({ productId, source: TicketSource.EMAIL, externalId })).isSome();
  }

  /**
   * Golden rule 6: the move this pass would make takes the ticket into SOLVED or CLOSED from outside them while it has open escalations. A ticket a pass
   * cannot modify (discarded, in triage) makes no move, so it is never asked: `refreshImport` reports it `not_modifiable` whatever its escalations.
   */
  private async solvesWithOpenEscalations(ticket: Ticket, target: ImportTarget): Promise<boolean> {
    const current = ticket.ticketState;
    const resolving = (category: string) => category === StatusCategory.SOLVED || category === StatusCategory.CLOSED;
    if (!resolving(target.status.statusCategory) || current.type !== TicketStateType.PRODUCT || resolving(current.statusCategory)) return false;
    return this.escalations.hasOpenEscalations(ticket.id);
  }

  /** The checks of a record that need no write (ADR-0078 §2-§3): what it would be imported as, or why it would be rejected. Logs nothing. */
  private async check(record: ImportedTicketRecord): Promise<ImportTarget | { readonly externalId?: string; readonly outcome: ImportRejection }> {
    const refuse = (externalId: string | undefined, reason: ImportRejectionReason, field?: string) => ({ ...(externalId === undefined ? {} : { externalId }), outcome: { outcome: 'rejected' as const, reason, ...(field === undefined ? {} : { field }) } });
    const externalId = importedExternalId(record.system, record.sourceId);
    if (externalId === undefined) return refuse(undefined, 'invalid_data', 'externalId');
    const requesterEmail = record.requester.email?.trim() ?? '';
    if (requesterEmail === '') return refuse(externalId, 'requester_without_email');
    if (record.comments.length === 0) return refuse(externalId, 'no_comments');
    const productId = canonicalUuid(record.productId);
    const product = productId === undefined ? None : await this.intake.intakeFor(productId);
    if (product.isNone()) return refuse(externalId, 'unknown_product');
    const ownerTeamId = await this.ownerTeamOf(product.unwrap(), record.ownerTeamId);
    if (ownerTeamId === undefined) return refuse(externalId, 'unknown_team');
    if (!(await this.mailboxes.isConnectedMailboxOf(product.unwrap().productId, record.mailboxAddress.trim()))) return refuse(externalId, 'unknown_mailbox');
    const status = await this.statusFor(product.unwrap(), record);
    if (status.isNone()) return refuse(externalId, 'unmapped_status');
    const comments: Array<{ record: ImportedCommentRecord; externalId: string }> = [];
    for (const comment of [...record.comments].sort(byCreation)) {
      const commentId = importedExternalId(record.system, comment.sourceId);
      if (commentId === undefined) return refuse(externalId, 'invalid_data', 'externalId');
      if (comments.some((each) => each.externalId === commentId)) return refuse(externalId, 'invalid_data', 'comments'); // one comment is never two messages
      comments.push({ record: comment, externalId: commentId });
    }
    return { product: product.unwrap(), ownerTeamId, status: status.unwrap(), externalId, comments, requesterEmail };
  }

  /** The team the mapping chose when it is one of the product's; without one, the product's help desk (ADR-0025: the help desk owns the ticket). */
  private async ownerTeamOf(product: ProductIntake, mapped: string | undefined): Promise<string | undefined> {
    if (mapped === undefined) return product.ownerTeamId;
    const teamId = canonicalUuid(mapped);
    return teamId !== undefined && (await this.productTeams.isTeamOf(product.productId, teamId)) ? teamId : undefined;
  }

  /** The comments of the source the imported ticket does not have yet, or `answered_in_tasuke` when a message was written here since (Tasuke rules it now). */
  private async freshComments(earlier: Ticket, target: ImportTarget): Promise<ImportTarget['comments'] | 'answered_in_tasuke'> {
    const thread = await this.messages.findByTicket(earlier.id);
    if (thread.some((message) => message.externalId === undefined)) return 'answered_in_tasuke';
    const known = new Set(thread.map((message) => message.externalId));
    return target.comments.filter((comment) => !known.has(comment.externalId));
  }

  private async create(command: ImportHistoricalTicketCommand, target: ImportTarget): Promise<ImportResult> {
    const { actor, record, correlationId } = command;
    const requester = await this.contacts.resolve({ actor, requester: { email: target.requesterEmail, ...(record.requester.name.trim() === '' ? {} : { displayName: record.requester.name }) }, correlationId });
    if (requester.isErr()) return requester.unwrapErr() instanceof InvalidTicketDataError ? this.rejected(target.externalId, 'invalid_data', 'contact') : (requester as Result<never, RequesterConflictError | ConcurrencyError>);
    const contactId = requester.unwrap().contactId;
    const snapshot = await this.contacts.snapshotOf(contactId);
    if (snapshot.isNone()) return this.rejected(target.externalId, 'invalid_data', 'contactId');
    const prepared = await this.prepare(command, target.comments, { email: target.requesterEmail, contactId });
    if (prepared.isErr()) return this.contactFailure(target.externalId, prepared.unwrapErr());
    const assigneeId = await this.assigneeFor(record.assigneeEmail, target.ownerTeamId);
    const number = TicketNumber.of(target.product.prefix, await this.numbers.next(target.product.prefix));
    if (number.isErr()) return this.rejected(target.externalId, 'invalid_data', 'number'); // a prefix of the product that makes no number: a fault of its data

    const ctx = this.contexts.create({ actor, correlationId });
    const stored = await this.storeFiles(actor.tenantId, prepared.unwrap(), ctx);
    const all = stored.comments;
    const first = all[0] as ReadyComment;
    const saved = await this.forgettingOnFailure(actor.tenantId, stored, async (): Promise<Result<{ ticketId: string; number: string }, InvalidTicketDataError | InvalidMessageDataError | InvalidMessageMarkdownError | TicketAlreadyExistsError | ConcurrencyError>> => {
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
          firstMessageBody: first.record.body.trim() === '' && first.record.attachments.length > 0 ? NO_TEXT : first.record.body, // as an e-mail's preview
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
      await this.linkFiles(ticket.id, built.unwrap(), all, ctx);
      const conversation = await this.conversations.save(EmailConversation.imported({ ticketId: ticket.id }));
      if (conversation.isErr()) return conversation;
      return Ok({ ticketId: ticket.id, number: ticket.number });
    });
    if (saved.isErr()) return this.invalidOr(target.externalId, saved.unwrapErr());
    const { ticketId, number: ticketNumber } = saved.unwrap();
    this.logger.info('ticket_imported', { number: ticketNumber, externalId: target.externalId, comments: all.length, files: stored.ids.length, skippedFiles: stored.skipped.length });
    return Ok({ outcome: 'imported', ticketId, number: ticketNumber, comments: all.length, attachmentsSkipped: stored.skipped });
  }

  private async refresh(command: ImportHistoricalTicketCommand, earlier: Ticket, target: ImportTarget): Promise<ImportResult> {
    const { actor, record, correlationId } = command;
    const fresh = await this.freshComments(earlier, target);
    if (fresh === 'answered_in_tasuke') return this.skipped(earlier, target.externalId, fresh);
    if (!refreshable(earlier)) return this.skipped(earlier, target.externalId, 'not_modifiable'); // before escalations, any contact or file
    if (await this.solvesWithOpenEscalations(earlier, target)) return this.skipped(earlier, target.externalId, 'open_escalations'); // before any contact or file
    const prepared = await this.prepare(command, fresh, { email: target.requesterEmail, contactId: earlier.contactId });
    if (prepared.isErr()) return this.contactFailure(target.externalId, prepared.unwrapErr());

    const ctx = this.contexts.create({ actor, correlationId });
    const stored = await this.storeFiles(actor.tenantId, prepared.unwrap(), ctx); // only the files of the comments added: a new pass never downloads one again
    const added = stored.comments;
    const saved = await this.forgettingOnFailure(actor.tenantId, stored, async (): Promise<Result<boolean | 'open_escalations', InvalidTicketDataError | InvalidMessageDataError | InvalidMessageMarkdownError | TicketNotModifiableError | TicketAlreadyExistsError | ConcurrencyError>> => {
      const ticket = Ticket.fromSnapshot(earlier.toSnapshot()); // built per attempt: the driver may run this again
      if (await this.solvesWithOpenEscalations(ticket, target)) return Ok('open_escalations'); // asked inside the transaction, as a move asks it
      const changed = ticket.refreshImport(refreshOf(record, target, added.length), ctx);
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
      await this.linkFiles(ticket.id, built.unwrap(), added, ctx);
      return Ok(true);
    });
    if (saved.isErr()) {
      const error = saved.unwrapErr();
      return error instanceof TicketNotModifiableError ? this.skipped(earlier, target.externalId, 'not_modifiable') : this.invalidOr(target.externalId, error);
    }
    if (saved.unwrap() !== true) {
      await this.forget(actor.tenantId, stored.ids); // nothing was added: no message took them
      return this.skipped(earlier, target.externalId, saved.unwrap() === 'open_escalations' ? 'open_escalations' : 'unchanged');
    }
    this.logger.info('ticket_import_updated', { number: earlier.number, externalId: target.externalId, comments: added.length, files: stored.ids.length, skippedFiles: stored.skipped.length });
    return Ok({ outcome: 'updated', ticketId: earlier.id, number: earlier.number, comments: added.length, attachmentsSkipped: stored.skipped });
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
  ): Promise<Result<PreparedComment[], InvalidTicketDataError | RequesterConflictError | ConcurrencyError>> {
    const known = new Map<string, MessageAuthor>();
    const prepared: PreparedComment[] = [];
    for (const comment of comments) {
      const { kind, name } = comment.record.author;
      const email = comment.record.author.email?.trim() ?? '';
      const key = `${kind}|${email.toLowerCase()}`;
      let author = email === '' ? undefined : known.get(key);
      if (author === undefined) {
        if (email === '') {
          author = { type: 'IMPORTED', displayName: name }; // nobody to match: the name only, end user or agent
        } else if (kind === 'AGENT') {
          const agent = await this.agents.findByEmail(email);
          author = agent.isSome() ? { type: 'AGENT', id: agent.unwrap().agentId } : { type: 'IMPORTED', displayName: name };
        } else if (sameAddress(email, requester.email)) {
          author = { type: 'CONTACT', id: requester.contactId };
        } else {
          // An end user with an address is always a contact (ADR-0032); one the contacts context refuses rejects the ticket instead of hiding who wrote.
          const resolved = await this.contacts.resolve({ actor: command.actor, requester: { email, ...(name.trim() === '' ? {} : { displayName: name }) }, correlationId: command.correlationId });
          if (resolved.isErr()) return resolved;
          author = { type: 'CONTACT', id: resolved.unwrap().contactId };
        }
        if (email !== '') known.set(key, author);
      }
      prepared.push({ record: comment.record, externalId: comment.externalId, author });
    }
    return Ok(prepared);
  }

  /**
   * The files of the comments (ADR-0078 §8), checked as an e-mail's are (ADR-0048 §6, ADR-0049 §2-3): per comment, the count, each file's size (one the
   * source declares over the limit is never downloaded) and the total of an inbound message, the type by content; then scanned and stored, before the
   * transaction. A file that is not kept is reported; a fault stops the import of the ticket after deleting the bytes it stored.
   */
  private async storeFiles(tenantId: TenantId, comments: readonly PreparedComment[], ctx: DomainContext): Promise<StoredFiles> {
    const stored: StoredFiles = { comments: [], skipped: [], ids: [] };
    try {
      for (const comment of comments) stored.comments.push({ ...comment, files: await this.storeFilesOf(tenantId, comment.record, ctx, stored) });
    } catch (error) {
      await this.forget(tenantId, stored.ids);
      throw error;
    }
    return stored;
  }

  private async storeFilesOf(tenantId: TenantId, record: ImportedCommentRecord, ctx: DomainContext, stored: StoredFiles): Promise<KeptImportFile[]> {
    const { store, scanner, limits, allowedTypes } = this.files;
    const kept: KeptImportFile[] = [];
    let total = 0;
    for (const ref of record.attachments) {
      const skip = (reason: ImportAttachmentSkipReason): void => void stored.skipped.push({ commentSourceId: record.sourceId, fileName: ref.fileName, reason });
      if (kept.length >= limits.maxFilesPerMessage) skip('too_many');
      else if (ref.size > limits.maxFileBytes) skip('too_large');
      else {
        const downloaded = await this.attachmentSource.open(ref);
        const content = downloaded.isOk() ? downloaded.unwrap() : undefined;
        const filename = attachmentNameOf(ref.fileName) ?? 'adjunto';
        const fits = content !== undefined && content.length > 0 && content.length <= limits.maxFileBytes && total + content.length <= limits.maxInboundMessageBytes;
        const type = fits ? classifyAttachment(sniffAttachment(content), filename, allowedTypes) : undefined;
        if (content === undefined) skip('unavailable');
        else if (content.length === 0) skip('empty');
        else if (type === undefined) skip('too_large');
        else if (type.isErr()) skip('type_not_allowed');
        else {
          const id = ctx.nextId();
          const scanStatus = await scanner.scan(content);
          stored.ids.push(id); // before the write: a fault while writing still deletes what it left
          const written = await store.put({ tenantId, attachmentId: id }, [content], { contentType: MEDIA_TYPE_OF[type.unwrap()] }); // the type its bytes show, never the one the source declares
          kept.push({ sourceId: ref.sourceId, id, filename, type: type.unwrap(), size: written.size, sha256: written.sha256, scanStatus });
          total += content.length;
        }
      }
    }
    return kept;
  }

  /** The rows of the stored files, each LINKED to its message as it is written (ADR-0049, as an e-mail's), and the organization's daily expiry (ADR-0072 §7). */
  private async linkFiles(ticketId: string, messages: readonly Message[], comments: readonly ReadyComment[], ctx: DomainContext): Promise<void> {
    let linked = 0;
    for (const [index, message] of messages.entries()) {
      const { author, files } = comments[index] as ReadyComment;
      for (const file of files) {
        const row = Attachment.received({ ...file, ticketId, messageId: message.id, contactId: author.type === 'IMPORTED' ? IMPORTED_UPLOADER : author.id, receivedAt: ctx.now, derived: false }, this.files.limits);
        if (row.isErr()) throw row.unwrapErr(); // checked before storing: a bug of ours
        await this.files.attachments.add(row.unwrap());
        linked += 1;
      }
    }
    if (linked > 0) await this.files.scheduler.schedule(expireTaskOf(ctx.now)); // joins the unit of work of the messages
  }

  /** Runs the transaction; the stored bytes no message took (an `Err` or a fault) are deleted. */
  private async forgettingOnFailure<T, E>(tenantId: TenantId, stored: StoredFiles, work: () => Promise<Result<T, E>>): Promise<Result<T, E>> {
    let saved: Result<T, E>;
    try {
      saved = await this.unitOfWork.run(work);
    } catch (error) {
      await this.forget(tenantId, stored.ids);
      throw error;
    }
    if (saved.isErr()) await this.forget(tenantId, stored.ids);
    return saved;
  }

  /** The bytes of files no message took: removed, best effort; the cleanup of the store is the backstop (as `ReceiveEmail`). */
  private async forget(tenantId: TenantId, attachmentIds: readonly string[]): Promise<void> {
    for (const attachmentId of attachmentIds) await this.files.store.delete({ tenantId, attachmentId }).catch(() => undefined);
  }

  /** An author's address the contacts context refuses rejects the ticket; a lost race or a stale write is handed back so the command may run it again. */
  private contactFailure(externalId: string, error: InvalidTicketDataError | RequesterConflictError | ConcurrencyError): ImportResult {
    return error instanceof InvalidTicketDataError ? this.rejected(externalId, 'invalid_data', 'contact') : Err(error);
  }

  /** The assignee only when the address matched an ACTIVE agent of the owner team (ADR-0078 §4, ADR-0063 §3); otherwise the ticket waits in the team's queue. */
  private async assigneeFor(email: string | undefined, ownerTeamId: string): Promise<string | null> {
    if (email === undefined || email.trim() === '') return null;
    const agent = await this.agents.findByEmail(email.trim());
    if (agent.isNone() || !agent.unwrap().active) return null;
    const { agentId } = agent.unwrap();
    return (await this.teams.hasMember(ownerTeamId, agentId)) ? agentId : null;
  }

  private invalidOr(externalId: string, error: InvalidTicketDataError | InvalidMessageDataError | InvalidMessageMarkdownError | TicketAlreadyExistsError | ConcurrencyError): ImportResult {
    if (error instanceof InvalidTicketDataError || error instanceof InvalidMessageDataError) return this.rejected(externalId, 'invalid_data', error.field);
    if (error instanceof InvalidMessageMarkdownError) return this.rejected(externalId, 'invalid_data', 'body'); // `bodyOf` checked it first: unreachable unless the check drifts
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

const NOT_IMPORTED: ImportLeftOut = Object.freeze({ outcome: 'left_out', reason: 'not_imported' });

/** What `execute` checked before choosing between creating and refreshing. */
interface ImportTarget {
  readonly product: ProductIntake;
  readonly ownerTeamId: string;
  readonly status: StatusMove;
  readonly externalId: string;
  readonly comments: ReadonlyArray<{ record: ImportedCommentRecord; externalId: string }>;
  readonly requesterEmail: string;
}

/**
 * Whether a new pass may modify the ticket at all (`Ticket.refreshImport`): in a status of the product that is not CLOSED. Asked first, so a ticket that
 * cannot be modified reports `not_modifiable` whatever its escalations, before any contact is resolved or file downloaded; the aggregate still decides.
 */
function refreshable(ticket: Ticket): boolean {
  const state = ticket.ticketState;
  return state.type === TicketStateType.PRODUCT && state.statusCategory !== StatusCategory.CLOSED;
}

/** What a new pass asks of a ticket imported before: one place, so the dry run predicts what the real pass does. */
function refreshOf(record: ImportedTicketRecord, target: ImportTarget, addedMessages: number): ImportRefreshInput {
  return { status: target.status, priority: record.priority, subject: record.subject, statusChangedAt: record.statusChangedAt, addedMessages, lastMessageAt: lastWritten(target.comments, record.createdAt) };
}

/** The instant of the newest comment, never before the ticket was created. */
function lastWritten(comments: ReadonlyArray<{ readonly record: ImportedCommentRecord }>, createdAt: Date): Date {
  let last = createdAt;
  for (const { record } of comments) if (record.createdAt > last) last = record.createdAt;
  return last;
}

/** The imported messages of the comments (ADR-0078 §2-§4, §7): PUBLIC or INTERNAL as the customer saw them, with their source ids and notification Message-IDs. */
function buildMessages(ticketId: string, comments: readonly ReadyComment[], ctx: DomainContext): Result<Message[], InvalidMessageDataError | InvalidMessageMarkdownError> {
  const built: Message[] = [];
  for (const { record, externalId, author, files } of comments) {
    const { body, bodyFormat } = bodyOf(record, files);
    const message = Message.import(
      {
        ticketId,
        visibility: record.public ? MessageVisibility.PUBLIC : MessageVisibility.INTERNAL,
        author,
        body,
        bodyFormat,
        createdAt: record.createdAt,
        externalId,
        knownMessageIds: record.notificationMessageIds,
        attachmentIds: files.map((file) => file.id),
      },
      ctx,
    );
    if (message.isErr()) return message;
    built.push(message.unwrap());
  }
  return Ok(built);
}

/**
 * The body of an imported comment. ADR-0105 §4: MARKDOWN when its layout places at least one image that was kept and that a browser draws inline (PNG, JPEG,
 * GIF, WEBP), each where it stood and the text escaped to read literally; else, or when that markdown passes the limit of a MARKDOWN body or the check of the
 * subset, its PLAIN text with the images listed under it: a ticket is never refused for it. ADR-0049 §7: a PLAIN body may have no text when files go with it;
 * one whose files were all refused says so, as an e-mail's does. No text and no files at all is refused.
 */
function bodyOf(record: ImportedCommentRecord, files: readonly KeptImportFile[]): { readonly body: string; readonly bodyFormat: MessageBodyFormat } {
  const markdown = record.layout === undefined ? undefined : markdownOf(record.layout, files);
  if (markdown !== undefined) return { body: markdown, bodyFormat: 'MARKDOWN' };
  return { body: record.body.trim() === '' && record.attachments.length > 0 && files.length === 0 ? NO_TEXT : record.body, bodyFormat: 'PLAIN' };
}

/**
 * The layout as markdown, with only its images that were kept and that a browser draws inline (any other leaves nothing in the text and, when kept, stays
 * listed under the message), each by the stored file's id and its alt, or its name when the alt is blank. `undefined` when no image is left, or when the
 * markdown does not fit: what `Message.import` would refuse is never handed to it.
 */
function markdownOf(layout: readonly ImportedBodyPart[], files: readonly KeptImportFile[]): string | undefined {
  const drawn = new Map(files.filter((file) => INLINE_ATTACHMENT_TYPES.includes(file.type)).map((file) => [file.sourceId, file]));
  const parts = layout.flatMap((part): LiteralBodyPart[] => {
    if (part.kind === 'TEXT') return [{ type: 'text', value: part.text }];
    const file = drawn.get(part.sourceId);
    return file === undefined ? [] : [{ type: 'image', attachmentId: file.id, alt: part.alt.trim() === '' ? file.filename : part.alt }];
  });
  if (!parts.some((part) => part.type === 'image')) return undefined;
  const markdown = literalMarkdownOf(parts);
  return markdown.length <= MAX_MARKDOWN_BODY && checkMarkdownBody(markdown, files.map((file) => file.id)).isOk() ? markdown : undefined;
}
