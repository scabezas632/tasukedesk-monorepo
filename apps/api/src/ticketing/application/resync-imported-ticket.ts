import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContext, DomainContextFactory } from '../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import type { MessageBodyFormat } from '../../shared/kernel/message-body.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { StatusCategory } from '../../shared/kernel/status-category.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { IMPORTER_VERSION } from '../domain/message.js';
import type { Message } from '../domain/message.js';
import type { MessageRepository } from '../domain/message.repository.js';
import { importedExternalId } from '../domain/ticket.js';
import type { Ticket } from '../domain/ticket.js';
import type { TicketRepository } from '../domain/ticket.repository.js';
import { TicketSource, TicketStateType } from '../domain/ticket-vocabulary.js';
import type { ImportSystem } from '../domain/ticket-vocabulary.js';
import type { InvalidMessageDataError, InvalidMessageMarkdownError, TicketAlreadyExistsError } from '../domain/ticketing.errors.js';
import { OpenTicketNotAllowedError } from '../domain/ticketing.errors.js';
import { IMPORT_REASON } from './import-historical-ticket.js';
import { IMPORTED_UPLOADER, ImportFiles, importedBodyOf, importedExcerptSourceOf } from './import-files.js';
import type { CarriedFiles, KeptImportFile, SkippedImportAttachment, StoredImportFiles } from './import-files.js';
import type { ImportAttachmentSource } from './ports/import-attachment.source.js';
import type { ImportedCommentRecord, ImportedTicketRecord } from './ports/ticket-import.source.js';
import type { InboundFileHandling } from './receive-email.js';

export interface ResyncImportedTicketCommand {
  readonly actor: ActorRef;
  /** The ticket as the source's adapter reads it now (ADR-0106 §3). PERSONAL DATA. */
  readonly record: ImportedTicketRecord;
  readonly correlationId?: string;
}

/** Why a re-sync leaves a ticket as it is (ADR-0106 §2): written in from Tasuke, CLOSED, in triage or discarded here, or never imported (by its product and id there). */
export type ResyncSkipReason = 'answered_in_tasuke' | 'not_modifiable' | 'not_imported';

export interface ResyncSkipped {
  readonly outcome: 'skipped';
  readonly reason: ResyncSkipReason;
  readonly ticketId?: string;
  readonly number?: string;
}

/** What a re-sync did to a ticket, or would do: ids and counts, and the file names of the report (PERSONAL DATA: never a log line). */
export interface ResyncedTicket {
  readonly ticketId: string;
  readonly number: string;
  /** The messages whose body, format or files changed (would change, in a dry run). */
  readonly messages: number;
  /** The inline images added to them (a dry run: the ones it would try to download). */
  readonly images: number;
  /** ADR-0106 §5: the source ids of the imported messages whose comment the source no longer has: left as they are, and tried again by a later run. */
  readonly commentsNotFound: readonly string[];
}

/** `resynced` when a message changed, `unchanged` when none did (each one taken still records the current version, so it is not taken again). */
export type ResyncImportedTicketOutcome = ({ readonly outcome: 'resynced' | 'unchanged'; readonly attachmentsSkipped: readonly SkippedImportAttachment[] } & ResyncedTicket) | ResyncSkipped;

/** `attachmentsSkipped`: the inline images over the limits of a message, as `execute` would report them (on the sizes the source declares). */
export type ResyncImportedTicketPreview = ({ readonly outcome: 'would_resync' | 'unchanged'; readonly attachmentsSkipped: readonly SkippedImportAttachment[] } & ResyncedTicket) | ResyncSkipped;

/** Before asking the source: a ticket with an imported message of an earlier version, one whose messages are all current, or one a re-sync leaves alone. */
export type ResyncPending = 'pending' | 'up_to_date' | ResyncSkipReason;

/** A lost race (the ticket or a message changed while the images downloaded: the command may run it again), or a new body the model refuses. */
export type ResyncImportedTicketError = OpenTicketNotAllowedError | ConcurrencyError | TicketAlreadyExistsError | InvalidMessageDataError | InvalidMessageMarkdownError;

export interface ResyncImportedTicketDeps {
  readonly tickets: TicketRepository;
  readonly messages: MessageRepository;
  readonly files: InboundFileHandling;
  readonly attachmentSource: ImportAttachmentSource;
  readonly unitOfWork: UnitOfWork;
  readonly contexts: DomainContextFactory;
}

/** An imported message of an earlier version and the comment of the source it came from. */
interface Pairing {
  readonly message: Message;
  readonly comment: ImportedCommentRecord;
}

/** A pairing with what a new import computes for it now: its body and format, and the inline images it kept. */
interface Rewrite extends Pairing {
  readonly body: string;
  readonly bodyFormat: MessageBodyFormat;
  readonly files: readonly KeptImportFile[];
}

/** What the checks found of a ticket: why it is left alone, or the ticket, its thread, the messages to take and those whose comment is gone. */
type Found = ResyncSkipped | { readonly ticket: Ticket; readonly pairings: readonly Pairing[]; readonly commentsNotFound: readonly string[] };

const SKIPPED = (reason: ResyncSkipReason, ticket?: Ticket): ResyncSkipped => ({ outcome: 'skipped', reason, ...(ticket === undefined ? {} : { ticketId: ticket.id, number: ticket.number }) });

/**
 * ADR-0106: writes again the comments an import brought before ADR-0105, as a new import writes them today (whitespace, `html_body` and the inline images
 * in place, ADR-0105 §1-§4). In this order:
 *
 * 1. Only the import command's `SYSTEM` actor may run it.
 * 2. The ticket is the one imported before (its product, source `EMAIL` and `zendesk:<id>`); it is left alone when a message was written in it from Tasuke
 *    (`answered_in_tasuke`) or it is CLOSED, in triage or discarded here (`not_modifiable`), as a new pass would leave it (§2).
 * 3. Each imported message of an earlier `importVersion` is paired with its comment by the source id; one whose comment the source no longer has is left as it
 *    is and named (§5). A message of the current version is never taken again (§4).
 * 4. The inline images of the paired comments are downloaded and checked as an import checks them, the files the message has counting for the limits of a
 *    message (§3); one not kept is reported. The other files of the comment were imported before and are never downloaded again.
 * 5. In one transaction, which asks step 2 again: each message takes its new body, format and images, or only the current version when nothing changed; the
 *    rows of the images are linked; the ticket's excerpt follows its first message. Nothing else of the ticket changes, and no event is recorded (§6). The
 *    bytes no message took (a refusal, a lost race, a fault) are deleted.
 *
 * `preview` is the dry run: the same checks, no download and no write. `pending` says, before the source is asked, whether a ticket has anything to take.
 * It logs nothing: the command's report and lines say what it did.
 */
export class ResyncImportedTicket {
  private readonly importFiles: ImportFiles;

  constructor(private readonly deps: ResyncImportedTicketDeps) {
    this.importFiles = new ImportFiles(deps.files, deps.attachmentSource, deps.unitOfWork);
  }

  async execute(command: ResyncImportedTicketCommand): Promise<Result<ResyncImportedTicketOutcome, ResyncImportedTicketError>> {
    const { actor, record } = command;
    if (!isImporter(actor)) return Err(new OpenTicketNotAllowedError());
    const found = await this.find(record);
    if ('outcome' in found) return Ok(found);
    const { ticket, pairings, commentsNotFound } = found;
    const tally = { ticketId: ticket.id, number: ticket.number, commentsNotFound };
    if (pairings.length === 0) return Ok({ outcome: 'unchanged', ...tally, messages: 0, images: 0, attachmentsSkipped: [] });

    const ctx = this.deps.contexts.create({ actor, ...(command.correlationId === undefined ? {} : { correlationId: command.correlationId }) });
    const stored: StoredImportFiles = { skipped: [], ids: [] };
    const rewrites = await this.prepare(actor, pairings, stored, ctx);
    const saved = await this.importFiles.forgettingOnFailure(actor.tenantId, stored, () => this.write(ticket.id, record.system, rewrites, ctx));
    if (saved.isErr()) return saved;
    const written = saved.unwrap();
    if ('outcome' in written) {
      await this.importFiles.forget(actor.tenantId, stored.ids); // left alone after all: no message took them
      return Ok(written);
    }
    return Ok({ outcome: written.messages > 0 ? 'resynced' : 'unchanged', ...tally, ...written, attachmentsSkipped: stored.skipped });
  }

  /**
   * The dry run (ADR-0106 §1): the checks of `execute` and what it would change, downloading nothing and writing nothing. A message would change when its new
   * text or format differs (computed as if no image were kept) or its comment has inline images within the limits `execute` applies (the files the message
   * has counting, on the sizes the source declares); `images` counts those, and the ones over the limits are reported as `execute` would report them.
   */
  async preview(command: ResyncImportedTicketCommand): Promise<Result<ResyncImportedTicketPreview, OpenTicketNotAllowedError>> {
    if (!isImporter(command.actor)) return Err(new OpenTicketNotAllowedError());
    const found = await this.find(command.record);
    if ('outcome' in found) return Ok(found);
    const { ticket, pairings, commentsNotFound } = found;
    const carried = await this.carriedBytes(pairings);
    const attachmentsSkipped: SkippedImportAttachment[] = [];
    let messages = 0;
    let images = 0;
    for (const { message, comment } of pairings) {
      const { kept, skipped } = this.importFiles.previewOf(comment.sourceId, inlineOf(comment), carriedBy(message, carried));
      const { body, bodyFormat } = importedBodyOf(comment, [], message.attachmentIds.length);
      if (kept > 0 || body !== message.toSnapshot().body || bodyFormat !== message.bodyFormat) messages += 1;
      images += kept;
      attachmentsSkipped.push(...skipped);
    }
    return Ok({ outcome: messages > 0 ? 'would_resync' : 'unchanged', ticketId: ticket.id, number: ticket.number, messages, images, commentsNotFound, attachmentsSkipped });
  }

  /** Whether the ticket `ticketId` has an imported message to take, before the source is asked for it (a run again after a cut asks nothing of it). Read only. */
  async pending(command: { readonly actor: ActorRef; readonly ticketId: string }): Promise<Result<ResyncPending, OpenTicketNotAllowedError>> {
    if (!isImporter(command.actor)) return Err(new OpenTicketNotAllowedError());
    const ticketId = canonicalUuid(command.ticketId);
    if (ticketId === undefined) return Ok('not_imported'); // the store of BSON UUIDs would throw on it
    const found = await this.deps.tickets.findById(ticketId);
    if (found.isNone() || found.unwrap().importedFrom === undefined) return Ok('not_imported');
    const ticket = found.unwrap();
    const thread = await this.deps.messages.findByTicket(ticket.id);
    const left = leftAlone(ticket, thread);
    if (left !== undefined) return Ok(left);
    return Ok(thread.some(isOutdated) ? 'pending' : 'up_to_date');
  }

  /** The checks of §2-§5 that need no write: the ticket imported before, whether it is left alone, and its messages of an earlier version paired with their comments. */
  private async find(record: ImportedTicketRecord): Promise<Found> {
    const externalId = importedExternalId(record.system, record.sourceId);
    const productId = canonicalUuid(record.productId);
    if (externalId === undefined || productId === undefined) return SKIPPED('not_imported');
    const earlier = await this.deps.tickets.findByExternalId({ productId, source: TicketSource.EMAIL, externalId });
    if (earlier.isNone()) return SKIPPED('not_imported');
    const ticket = earlier.unwrap();
    const thread = await this.deps.messages.findByTicket(ticket.id);
    const left = leftAlone(ticket, thread);
    if (left !== undefined) return SKIPPED(left, ticket);
    const comments = new Map(record.comments.flatMap((comment) => {
      const id = importedExternalId(record.system, comment.sourceId);
      return id === undefined ? [] : [[id, comment] as const];
    }));
    const pairings: Pairing[] = [];
    const commentsNotFound: string[] = [];
    for (const message of thread.filter(isOutdated)) {
      const comment = comments.get(message.externalId as string);
      if (comment === undefined) commentsNotFound.push(sourceIdOf(message.externalId as string));
      else pairings.push({ message, comment });
    }
    return { ticket, pairings, commentsNotFound };
  }

  /**
   * Step 4, before the transaction: the inline images of each comment, stored, with the files the message has counting for the limits; and its new body, as
   * a new import computes it with those images. A fault deletes the bytes stored so far.
   */
  private async prepare(actor: ActorRef, pairings: readonly Pairing[], stored: StoredImportFiles, ctx: DomainContext): Promise<Rewrite[]> {
    const carried = await this.carriedBytes(pairings);
    const rewrites: Rewrite[] = [];
    try {
      for (const pairing of pairings) {
        const { message, comment } = pairing;
        const files = await this.importFiles.storeOf(actor.tenantId, comment.sourceId, inlineOf(comment), ctx, stored, carriedBy(message, carried));
        rewrites.push({ ...pairing, ...importedBodyOf(comment, files, message.attachmentIds.length), files });
      }
    } catch (error) {
      await this.importFiles.forget(actor.tenantId, stored.ids);
      throw error;
    }
    return rewrites;
  }

  /** The size of every file the messages have, by id: an expired one still counts what it was. */
  private async carriedBytes(pairings: readonly Pairing[]): Promise<ReadonlyMap<string, number>> {
    const ids = pairings.flatMap(({ message }) => message.attachmentIds);
    if (ids.length === 0) return new Map();
    return new Map((await this.deps.files.attachments.findByIds(ids)).map((file) => [file.id, file.toSnapshot().size]));
  }

  /**
   * Step 5, inside the transaction: §2 asked again on what is stored now (an agent may have written since the checks); a message another run took since is a
   * lost race. Messages first, then the rows of their images, then the excerpt.
   */
  private async write(ticketId: string, system: ImportSystem, rewrites: readonly Rewrite[], ctx: DomainContext): Promise<Result<ResyncSkipped | { readonly messages: number; readonly images: number }, ResyncImportedTicketError>> {
    const found = await this.deps.tickets.findById(ticketId);
    if (found.isNone()) return Ok(SKIPPED('not_imported'));
    const ticket = found.unwrap();
    const thread = await this.deps.messages.findByTicket(ticketId);
    const left = leftAlone(ticket, thread);
    if (left !== undefined) return Ok(SKIPPED(left, ticket));

    let messages = 0;
    let images = 0;
    let first: { readonly before: string; readonly comment: ImportedCommentRecord } | undefined;
    for (const rewrite of rewrites) {
      const message = thread.find((each) => each.id === rewrite.message.id);
      if (message === undefined || !isOutdated(message)) return Err(new ConcurrencyError('Message', rewrite.message.id));
      const before = message.toSnapshot().body;
      const changed = message.reimportBody({ body: rewrite.body, bodyFormat: rewrite.bodyFormat, addedAttachmentIds: rewrite.files.map((file) => file.id) });
      if (changed.isErr()) return changed;
      const saved = await this.deps.messages.save(message);
      if (saved.isErr()) return saved;
      if (changed.unwrap() === 'CHANGED') messages += 1;
      images += rewrite.files.length;
      if (message.id === thread[0]?.id && changed.unwrap() === 'CHANGED') first = { before, comment: rewrite.comment };
    }
    await this.importFiles.link(ticketId, system, rewrites.map(({ message, files }) => ({ messageId: message.id, uploaderId: message.authorId ?? IMPORTED_UPLOADER, files })), ctx);
    // The excerpt reads the first message (ADR-0039), as an import computes it: it follows a body it came from, as when a file expires (ADR-0072 §8).
    if (first !== undefined && ticket.excerptFollows(first.before, importedExcerptSourceOf(first.comment))) {
      const savedTicket = await this.deps.tickets.save(ticket);
      if (savedTicket.isErr()) return savedTicket;
    }
    return Ok({ messages, images });
  }
}

const isImporter = (actor: ActorRef): boolean => actor.type === 'SYSTEM' && actor.reason === IMPORT_REASON;

/** An imported message whose body an earlier importer wrote (ADR-0106 §4). */
const isOutdated = (message: Message): boolean => message.externalId !== undefined && (message.importVersion ?? IMPORTER_VERSION) < IMPORTER_VERSION;

/** The images pasted in a comment's text: the only files an import before ADR-0105 did not bring (ADR-0105 §3). */
const inlineOf = (comment: ImportedCommentRecord) => comment.attachments.filter((ref) => ref.inline === true);

/** The files `message` has, which count for the limits of the images added to it (§3), with their sizes by id (`carriedBytes`). */
const carriedBy = (message: Message, sizes: ReadonlyMap<string, number>): CarriedFiles => ({
  files: message.attachmentIds.length,
  bytes: message.attachmentIds.reduce((sum, id) => sum + (sizes.get(id) ?? 0), 0),
});

/** `12345` of `zendesk:12345`: the comment's id at the source, for the report. */
const sourceIdOf = (externalId: string): string => externalId.slice(externalId.indexOf(':') + 1);

/** §2, as a new pass asks it (`ImportHistoricalTicket`): a message written here (Tasuke rules the ticket now), then a ticket that cannot be modified. */
function leftAlone(ticket: Ticket, thread: readonly Message[]): 'answered_in_tasuke' | 'not_modifiable' | undefined {
  if (thread.some((message) => message.externalId === undefined)) return 'answered_in_tasuke';
  const state = ticket.ticketState;
  return state.type === TicketStateType.PRODUCT && state.statusCategory !== StatusCategory.CLOSED ? undefined : 'not_modifiable';
}
