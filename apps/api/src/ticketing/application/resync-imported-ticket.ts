import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContext, DomainContextFactory } from '../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import type { MessageBodyFormat } from '../../shared/kernel/message-body.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { StatusCategory } from '../../shared/kernel/status-category.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { AttachmentState } from '../domain/attachment.js';
import type { Attachment } from '../domain/attachment.js';
import { IMPORTER_VERSION } from '../domain/message.js';
import type { LinkMark, Message } from '../domain/message.js';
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
import type { ImportedAttachmentRef, ImportedCommentRecord, ImportedTicketRecord } from './ports/ticket-import.source.js';
import type { InboundFileHandling } from './receive-email.js';

export interface ResyncImportedTicketCommand {
  readonly actor: ActorRef;
  /** The ticket as the source's adapter reads it now (ADR-0106 §3). PERSONAL DATA. */
  readonly record: ImportedTicketRecord;
  readonly correlationId?: string;
  /**
   * ADR-0109 §2: also the files the imported messages lost. Every imported message of the ticket, at any importer version, gets the files of its comment
   * that none of its files is by their id at the source. Without it, the re-sync of ADR-0106 (§4 of ADR-0109).
   */
  readonly files?: boolean;
}

/** Why a re-sync leaves a ticket as it is (ADR-0106 §2): written in from Tasuke, CLOSED, in triage or discarded here, or never imported (by its product and id there). */
export type ResyncSkipReason = 'answered_in_tasuke' | 'not_modifiable' | 'not_imported';

export interface ResyncSkipped {
  readonly outcome: 'skipped';
  readonly reason: ResyncSkipReason;
  readonly ticketId?: string;
  readonly number?: string;
}

/** A file a re-sync with `files` added to a message (would add, in a dry run), by its comment's source id. PERSONAL DATA: the name, for the report only. */
export interface AddedImportAttachment {
  readonly commentSourceId: string;
  readonly fileName: string;
  /** An image pasted in the comment's text (ADR-0105 §3); else a file the customer attached. */
  readonly inline: boolean;
}

/** ADR-0109 §2-§3, only with `files`: the files added to the messages, and the comments whose message is never taken for its files. */
export interface ResyncedFiles {
  readonly added: readonly AddedImportAttachment[];
  /** §3: the source ids of the comments whose message has a file stored without its id at the source, so which files it has cannot be told. */
  readonly untracked: readonly string[];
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
  /** Only with `files` (ADR-0109). */
  readonly files?: ResyncedFiles;
}

/** `resynced` when a message changed, `unchanged` when none did (each one taken still records the current version, so it is not taken again). */
export type ResyncImportedTicketOutcome = ({ readonly outcome: 'resynced' | 'unchanged'; readonly attachmentsSkipped: readonly SkippedImportAttachment[] } & ResyncedTicket) | ResyncSkipped;

/** `attachmentsSkipped`: the files over the limits of a message, as `execute` would report them (on the sizes the source declares). */
export type ResyncImportedTicketPreview = ({ readonly outcome: 'would_resync' | 'unchanged'; readonly attachmentsSkipped: readonly SkippedImportAttachment[] } & ResyncedTicket) | ResyncSkipped;

/** Before asking the source: a ticket with an imported message of an earlier version, one whose messages are all current, or one a re-sync leaves alone. */
export type ResyncPending = 'pending' | 'up_to_date' | ResyncSkipReason;

/** A lost race (the ticket or a message changed while the files downloaded: the command may run it again), or a new body the model refuses. */
export type ResyncImportedTicketError = OpenTicketNotAllowedError | ConcurrencyError | TicketAlreadyExistsError | InvalidMessageDataError | InvalidMessageMarkdownError;

export interface ResyncImportedTicketDeps {
  readonly tickets: TicketRepository;
  readonly messages: MessageRepository;
  readonly files: InboundFileHandling;
  readonly attachmentSource: ImportAttachmentSource;
  readonly unitOfWork: UnitOfWork;
  readonly contexts: DomainContextFactory;
}

/** An imported message to look at (of an earlier version; with `files`, any) and the comment of the source it came from. */
interface Pairing {
  readonly message: Message;
  readonly comment: ImportedCommentRecord;
}

/** A pairing a re-sync takes: the files of its comment to download, and the files the message has that its new body is computed with. */
interface Take extends Pairing {
  /** The inline images of the comment (ADR-0106 §3) or, with `files`, every file of it the message lacks (ADR-0109 §2). */
  readonly missing: readonly ImportedAttachmentRef[];
  /** With `files`, the files the message has that have not expired, each by its comment's id of it (ADR-0109 §2, `presentOf`); none otherwise. */
  readonly present: readonly KeptImportFile[];
}

/** A take with what a new import computes for it now: its body and format, and the files it kept. */
interface Rewrite extends Take {
  readonly body: string;
  readonly bodyFormat: MessageBodyFormat;
  /** ADR-0108 §5: the link marks of `body` as the import computes them now; none when it has none. */
  readonly links?: readonly LinkMark[];
  readonly files: readonly KeptImportFile[];
}

/** What the checks found of a ticket: why it is left alone, or the ticket, the messages to look at and those whose comment is gone. */
type Found = ResyncSkipped | { readonly ticket: Ticket; readonly pairings: readonly Pairing[]; readonly commentsNotFound: readonly string[] };

/** What is taken of a ticket's pairings, the comments whose message holds a file without its id at the source (with `files`), and the files they have by id. */
interface Plan {
  readonly takes: readonly Take[];
  readonly untracked: readonly string[];
  readonly rows: ReadonlyMap<string, Attachment>;
}

const SKIPPED = (reason: ResyncSkipReason, ticket?: Ticket): ResyncSkipped => ({ outcome: 'skipped', reason, ...(ticket === undefined ? {} : { ticketId: ticket.id, number: ticket.number }) });

/**
 * ADR-0106: writes again the comments an import brought before ADR-0105, as a new import writes them today (whitespace, `html_body` and the inline images
 * in place, ADR-0105 §1-§4). With `files` (ADR-0109) it also brings back the files the imported messages lost. In this order:
 *
 * 1. Only the import command's `SYSTEM` actor may run it.
 * 2. The ticket is the one imported before (its product, source `EMAIL` and `zendesk:<id>`); it is left alone when a message was written in it from Tasuke
 *    (`answered_in_tasuke`) or it is CLOSED, in triage or discarded here (`not_modifiable`), as a new pass would leave it (§2).
 * 3. Each imported message of an earlier `importVersion` (with `files`, every imported message) is paired with its comment by the source id; one whose
 *    comment the source no longer has is left as it is and named (§5). Without `files`, a message of the current version is never taken again (§4).
 * 4. What is taken of each: without `files`, the inline images of its comment, the other files having been imported before. With `files` (ADR-0109 §2-§3),
 *    the files of its comment none of its files is by their id at the source (an expired one counts), and the files it has for its new body; a message that
 *    lacks nothing and is current is not taken, and one holding a file without that id is never taken for files (it is named, and taken as without `files`
 *    when outdated). The files taken are downloaded and checked as an import checks them, the files the message has counting for the limits of a message
 *    (§3); one not kept is reported.
 * 5. In one transaction, which asks step 2 again: each message takes its new body, format and files, or only the current version when nothing changed (with
 *    `files`, a current message that kept no file is not written); the rows of the files are linked; the ticket's excerpt follows its first message. Nothing
 *    else of the ticket changes, and no event is recorded (§6). The bytes no message took (a refusal, a lost race, a fault) are deleted.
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
    const files = command.files === true;
    if (!isImporter(actor)) return Err(new OpenTicketNotAllowedError());
    const found = await this.find(record, files);
    if ('outcome' in found) return Ok(found);
    const { ticket, pairings, commentsNotFound } = found;
    const plan = planOf(pairings, await this.rowsOf(pairings), record.system, files);
    const tally = { ticketId: ticket.id, number: ticket.number, commentsNotFound };
    const unchanged = (attachmentsSkipped: readonly SkippedImportAttachment[]): ResyncImportedTicketOutcome => ({ outcome: 'unchanged', ...tally, messages: 0, images: 0, attachmentsSkipped, ...filesOf(files, [], plan.untracked) });
    if (plan.takes.length === 0) return Ok(unchanged([]));

    const ctx = this.deps.contexts.create({ actor, ...(command.correlationId === undefined ? {} : { correlationId: command.correlationId }) });
    const stored: StoredImportFiles = { skipped: [], ids: [] };
    // With `files`, a current message that kept none of the files it lacked has nothing to write (its body is the one an import computed with the same files).
    const rewrites = (await this.prepare(actor, plan, stored, ctx)).filter((rewrite) => isOutdated(rewrite.message) || rewrite.files.length > 0);
    if (rewrites.length === 0) return Ok(unchanged(stored.skipped));
    const saved = await this.importFiles.forgettingOnFailure(actor.tenantId, stored, () => this.write(ticket.id, record.system, rewrites, files, ctx));
    if (saved.isErr()) return saved;
    const written = saved.unwrap();
    if ('outcome' in written) {
      await this.importFiles.forget(actor.tenantId, stored.ids); // left alone after all: no message took them
      return Ok(written);
    }
    const added = rewrites.flatMap(({ comment, files: kept }) => addedOf(comment, kept.map((file) => file.sourceId)));
    return Ok({ outcome: written.messages > 0 ? 'resynced' : 'unchanged', ...tally, messages: written.messages, images: written.images, attachmentsSkipped: stored.skipped, ...filesOf(files, added, plan.untracked) });
  }

  /**
   * The dry run (ADR-0106 §1, ADR-0109 §6): the checks of `execute` and what it would change, downloading nothing and writing nothing. A message would change
   * when it is outdated and its new text or format differs (computed with no file kept but the ones it has) or when files of its comment it would take are
   * within the limits `execute` applies (the files the message has counting, on the sizes the source declares); `images` counts the inline ones, and the ones
   * over the limits are reported as `execute` would report them.
   */
  async preview(command: ResyncImportedTicketCommand): Promise<Result<ResyncImportedTicketPreview, OpenTicketNotAllowedError>> {
    if (!isImporter(command.actor)) return Err(new OpenTicketNotAllowedError());
    const files = command.files === true;
    const found = await this.find(command.record, files);
    if ('outcome' in found) return Ok(found);
    const { ticket, pairings, commentsNotFound } = found;
    const plan = planOf(pairings, await this.rowsOf(pairings), command.record.system, files);
    const attachmentsSkipped: SkippedImportAttachment[] = [];
    const added: AddedImportAttachment[] = [];
    let messages = 0;
    let images = 0;
    for (const { message, comment, missing, present } of plan.takes) {
      const { kept, skipped } = this.importFiles.previewOf(comment.sourceId, missing, carriedBy(message, plan.rows));
      const { body, bodyFormat, links } = importedBodyOf(comment, present, message.attachmentIds.length);
      const stored = message.toSnapshot();
      const rewritten = isOutdated(message) && (body !== stored.body || bodyFormat !== message.bodyFormat || JSON.stringify(links ?? []) !== JSON.stringify(stored.links ?? []));
      if (kept.length > 0 || rewritten) messages += 1;
      const adding = addedOf(comment, kept.map((ref) => ref.sourceId));
      images += adding.filter((file) => file.inline).length;
      added.push(...adding);
      attachmentsSkipped.push(...skipped);
    }
    return Ok({ outcome: messages > 0 ? 'would_resync' : 'unchanged', ticketId: ticket.id, number: ticket.number, messages, images, commentsNotFound, attachmentsSkipped, ...filesOf(files, added, plan.untracked) });
  }

  /**
   * Whether the ticket `ticketId` has an imported message to take, before the source is asked for it (a run again after a cut asks nothing of it). With `files`
   * every ticket a re-sync does not leave alone is pending: what a message lacks is only known from the source (ADR-0109 §2). Read only.
   */
  async pending(command: { readonly actor: ActorRef; readonly ticketId: string; readonly files?: boolean }): Promise<Result<ResyncPending, OpenTicketNotAllowedError>> {
    if (!isImporter(command.actor)) return Err(new OpenTicketNotAllowedError());
    const ticketId = canonicalUuid(command.ticketId);
    if (ticketId === undefined) return Ok('not_imported'); // the store of BSON UUIDs would throw on it
    const found = await this.deps.tickets.findById(ticketId);
    if (found.isNone() || found.unwrap().importedFrom === undefined) return Ok('not_imported');
    const ticket = found.unwrap();
    const thread = await this.deps.messages.findByTicket(ticket.id);
    const left = leftAlone(ticket, thread);
    if (left !== undefined) return Ok(left);
    if (command.files === true) return Ok('pending');
    return Ok(thread.some(isOutdated) ? 'pending' : 'up_to_date');
  }

  /**
   * The checks of §2-§5 that need no write: the ticket imported before, whether it is left alone, and its messages of an earlier version (with `files`, all of
   * them) paired with their comments.
   */
  private async find(record: ImportedTicketRecord, files: boolean): Promise<Found> {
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
    for (const message of files ? thread : thread.filter(isOutdated)) { // not left alone: every message of the thread is imported
      const comment = comments.get(message.externalId as string);
      if (comment === undefined) commentsNotFound.push(sourceIdOf(message.externalId as string));
      else pairings.push({ message, comment });
    }
    return { ticket, pairings, commentsNotFound };
  }

  /**
   * Step 4, before the transaction: the files taken of each comment, stored, with the files the message has counting for the limits; and its new body, as a
   * new import computes it with the files it has and the ones kept. A fault deletes the bytes stored so far.
   */
  private async prepare(actor: ActorRef, plan: Plan, stored: StoredImportFiles, ctx: DomainContext): Promise<Rewrite[]> {
    const rewrites: Rewrite[] = [];
    try {
      for (const take of plan.takes) {
        const { message, comment } = take;
        const files = await this.importFiles.storeOf(actor.tenantId, comment.sourceId, take.missing, ctx, stored, carriedBy(message, plan.rows));
        rewrites.push({ ...take, ...importedBodyOf(comment, [...take.present, ...files], message.attachmentIds.length), files });
      }
    } catch (error) {
      await this.importFiles.forget(actor.tenantId, stored.ids);
      throw error;
    }
    return rewrites;
  }

  /** The files the messages have, by id, whatever their state: an expired one still counts what it was, and keeps its id at the source. */
  private async rowsOf(pairings: readonly Pairing[]): Promise<ReadonlyMap<string, Attachment>> {
    const ids = pairings.flatMap(({ message }) => message.attachmentIds);
    if (ids.length === 0) return new Map();
    return new Map((await this.deps.files.attachments.findByIds(ids)).map((file) => [file.id, file]));
  }

  /**
   * Step 5, inside the transaction: §2 asked again on what is stored now (an agent may have written since the checks); a message another run took since (with
   * `files`, any message written since it was read) is a lost race, and so is a file a new body shows that expired since it was read (its expiry forgot it in
   * the bodies it found, which did not show it yet). Messages first, then the rows of their files, then the excerpt.
   */
  private async write(ticketId: string, system: ImportSystem, rewrites: readonly Rewrite[], files: boolean, ctx: DomainContext): Promise<Result<ResyncSkipped | { readonly messages: number; readonly images: number }, ResyncImportedTicketError>> {
    const found = await this.deps.tickets.findById(ticketId);
    if (found.isNone()) return Ok(SKIPPED('not_imported'));
    const ticket = found.unwrap();
    const thread = await this.deps.messages.findByTicket(ticketId);
    const left = leftAlone(ticket, thread);
    if (left !== undefined) return Ok(SKIPPED(left, ticket));
    const shown = [...new Set(rewrites.flatMap((rewrite) => rewrite.present.map((file) => file.id)))];
    const expired = shown.length === 0 ? undefined : (await this.deps.files.attachments.findByIds(shown)).find((row) => row.isExpired);
    if (expired !== undefined) return Err(new ConcurrencyError('Attachment', expired.id));

    let messages = 0;
    let images = 0;
    let first: { readonly before: string; readonly comment: ImportedCommentRecord } | undefined;
    for (const rewrite of rewrites) {
      const message = thread.find((each) => each.id === rewrite.message.id);
      if (message === undefined || writtenSince(message, rewrite.message, files)) return Err(new ConcurrencyError('Message', rewrite.message.id));
      const before = message.toSnapshot().body;
      const changed = message.reimportBody({ body: rewrite.body, bodyFormat: rewrite.bodyFormat, addedAttachmentIds: rewrite.files.map((file) => file.id), ...(rewrite.links === undefined ? {} : { links: rewrite.links }) });
      if (changed.isErr()) return changed;
      const saved = await this.deps.messages.save(message);
      if (saved.isErr()) return saved;
      if (changed.unwrap() === 'CHANGED') messages += 1;
      images += addedOf(rewrite.comment, rewrite.files.map((file) => file.sourceId)).filter((file) => file.inline).length;
      if (message.id === thread[0]?.id && changed.unwrap() === 'CHANGED') first = { before, comment: rewrite.comment };
    }
    await this.importFiles.link(ticketId, system, rewrites.map(({ message, files: kept }) => ({ messageId: message.id, uploaderId: message.authorId ?? IMPORTED_UPLOADER, files: kept })), ctx);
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

/** The files `message` has, which count for the limits of the files added to it (§3), with their sizes from their rows (`rowsOf`). */
const carriedBy = (message: Message, rows: ReadonlyMap<string, Attachment>): CarriedFiles => ({
  files: message.attachmentIds.length,
  bytes: message.attachmentIds.reduce((sum, id) => sum + (rows.get(id)?.size ?? 0), 0),
});

/**
 * Step 5's lost race: without `files`, a message another run took since (it is current now); with them, any message saved since it was read (its version), or
 * whose importer version changed.
 */
const writtenSince = (now: Message, read: Message, files: boolean): boolean => (files ? now.version !== read.version || isOutdated(now) !== isOutdated(read) : !isOutdated(now));

/** The files of `comment` with these source ids, as the report names them: by its id, the name the source gave each and whether it was pasted in the text. */
const addedOf = (comment: ImportedCommentRecord, sourceIds: readonly string[]): AddedImportAttachment[] =>
  sourceIds.flatMap((sourceId) => {
    const ref = comment.attachments.find((each) => each.sourceId === sourceId);
    return ref === undefined ? [] : [{ commentSourceId: comment.sourceId, fileName: ref.fileName, inline: ref.inline === true }];
  });

/** The part of an answer only a run with `files` has. */
const filesOf = (files: boolean, added: readonly AddedImportAttachment[], untracked: readonly string[]): { readonly files?: ResyncedFiles } => (files ? { files: { added, untracked } } : {});

/** `12345` of `zendesk:12345`: the comment's id at the source, for the report. */
const sourceIdOf = (externalId: string): string => externalId.slice(externalId.indexOf(':') + 1);

/**
 * Step 4: what is taken of each paired message (ADR-0106 §3, ADR-0109 §2-§3). Without `files`, every one (all outdated) for the inline images of its comment.
 * With them, the files of its comment that none of its files is by the id at the source (each once; an expired file counts, so retention is never undone),
 * and the files it has that its body may show; one that lacks nothing and is current is not taken. A message holding a file without that id, or one whose row
 * is gone, is never taken for files and is named; when outdated it is still taken as without `files`, since its inline images were never imported.
 */
function planOf(pairings: readonly Pairing[], rows: ReadonlyMap<string, Attachment>, system: ImportSystem, files: boolean): Plan {
  const takes: Take[] = [];
  const untracked: string[] = [];
  const idOf = (ref: ImportedAttachmentRef): string | undefined => importedExternalId(system, ref.sourceId);
  for (const pairing of pairings) {
    const { message, comment } = pairing;
    const plain: Take = { ...pairing, missing: inlineOf(comment), present: [] };
    if (!files) {
      takes.push(plain);
      continue;
    }
    const held = message.attachmentIds.flatMap((id) => rows.get(id) ?? []);
    if (held.length !== message.attachmentIds.length || held.some((row) => row.externalId === undefined)) {
      untracked.push(comment.sourceId);
      if (isOutdated(message)) takes.push(plain);
      continue;
    }
    const had = new Set(held.map((row) => row.externalId));
    // A file whose id cannot be one is never taken: a later run could not tell the message has it.
    const missing = comment.attachments.filter((ref, index, all) => {
      const id = idOf(ref);
      return id !== undefined && !had.has(id) && all.findIndex((each) => idOf(each) === id) === index;
    });
    if (missing.length === 0 && !isOutdated(message)) continue;
    takes.push({ ...pairing, missing, present: presentOf(held, comment, idOf) });
  }
  return { takes, untracked, rows };
}

/**
 * ADR-0109 §2: the files a message has that its new body may show, each by the source id of its comment's file, and only one the comment still lists. A
 * LINKED file, and an EXPIRING one too: its expiry is not finished, and finishing it forgets its reference in every body of the ticket, the one written now
 * included (ADR-0072 §8); a re-sync never brings that forward. An EXPIRED file's reference left the body with its retention and never comes back.
 */
function presentOf(held: readonly Attachment[], comment: ImportedCommentRecord, idOf: (ref: ImportedAttachmentRef) => string | undefined): KeptImportFile[] {
  const sourceIds = new Map(comment.attachments.flatMap((ref) => {
    const id = idOf(ref);
    return id === undefined ? [] : [[id, ref.sourceId] as const];
  }));
  return held.flatMap((row): KeptImportFile[] => {
    const file = row.toSnapshot();
    const sourceId = row.externalId === undefined ? undefined : sourceIds.get(row.externalId);
    if ((file.state !== AttachmentState.LINKED && file.state !== AttachmentState.EXPIRING) || sourceId === undefined) return [];
    return [{ sourceId, id: file.id, filename: file.filename, type: file.type, size: file.size, sha256: file.sha256, scanStatus: file.scanStatus }];
  });
}

/** §2, as a new pass asks it (`ImportHistoricalTicket`): a message written here (Tasuke rules the ticket now), then a ticket that cannot be modified. */
function leftAlone(ticket: Ticket, thread: readonly Message[]): 'answered_in_tasuke' | 'not_modifiable' | undefined {
  if (thread.some((message) => message.externalId === undefined)) return 'answered_in_tasuke';
  const state = ticket.ticketState;
  return state.type === TicketStateType.PRODUCT && state.statusCategory !== StatusCategory.CLOSED ? undefined : 'not_modifiable';
}
