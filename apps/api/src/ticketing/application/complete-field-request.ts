import { createHash } from 'node:crypto';
import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import { FileCategory } from '../../shared/kernel/file-category.js';
import { Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { checkGivenFieldFiles, customerLimitsOf } from '../domain/attachment.js';
import type { Attachment } from '../domain/attachment.js';
import { attachmentCategoryOf } from '../domain/attachment-category.js';
import type { AttachmentType } from '../domain/attachment-type.js';
import { askedCustomerFields, currentFieldValue, CustomFieldEditor, customFieldValuesAfter, emptyCustomerFields, isAnswerOf, isEmptyValue, roomForFiles } from '../domain/ticket-custom-fields.js';
import type { CustomFieldForm, CustomFieldFormEntry, TicketCustomFieldValue } from '../domain/ticket-custom-fields.js';
import {
  AttachmentNotAvailableError,
  AttachmentNotFoundError,
  AttachmentRejectedError,
  AttachmentTooLargeError,
  AttachmentTypeNotAllowedError,
  CustomFieldInvalidError,
  CustomFieldNotAvailableError,
  InvalidAttachmentError,
  TicketNotModifiableError,
  TooManyAttachmentsError,
} from '../domain/ticketing.errors.js';
import { changeCustomFieldsOf } from './change-ticket-custom-fields.js';
import type { ValuesError } from './change-ticket-custom-fields.js';
import { openFieldRequestOf } from './field-request-access.js';
import type { FieldRequestAccessDeps, FieldRequestClaims, OpenFieldRequest } from './field-request-access.js';
import { answerValueOf } from './field-request-answers.js';
import type { FieldAnswerProblem, FieldAnswerProblems } from './field-request-answers.js';
import type { MessageAttachments } from './link-attachments.js';
import { checkUpload } from './pending-upload.js';
import type { UploadCheckError } from './pending-upload.js';
import type { CustomFieldFormDirectory } from './ports/custom-field-form.directory.js';
import type { ScanRound } from './scan-held-attachments.js';
import type { UploadCustomerAttachment, UploadCustomerAttachmentError } from './upload-customer-attachment.js';

/** How many times the answers are decided again after losing their save to a concurrent write. */
export const COMPLETE_FIELD_REQUEST_ATTEMPTS = 3;

/** One file of the page's form, for the field `key`. */
export interface FieldRequestFile {
  readonly key: string;
  /** The name the person gave it. PERSONAL DATA: it only reaches the `pii` of its row. */
  readonly filename: string;
  /**
   * The whole file, or why its bytes were not kept while it streamed in: `TOO_LARGE`, past the limit of one file; `OVER_TOTAL`, the files of the request together
   * pass what the fields of a ticket may hold.
   */
  readonly content: Uint8Array | 'TOO_LARGE' | 'OVER_TOTAL';
  /** ADR-0163 §8: it comes to take the place of the files of the field, not to be added to them. */
  readonly replaces?: boolean;
}

export interface CompleteFieldRequestCommand {
  readonly claims: FieldRequestClaims | undefined;
  /** The answers by field key, as an HTML form sends them: text, one or several. Never in a log line (golden rule 7). */
  readonly answers: Readonly<Record<string, readonly string[]>>;
  /** ADR-0163 §8: the answers to take the place of the ones the link gave, in the same shape; a blank one changes nothing. */
  readonly replacements?: Readonly<Record<string, readonly string[]>>;
  readonly files: readonly FieldRequestFile[];
}

/** `ANSWERED`: what came right was saved (`saved`: there was something), and `problems` says, by key, why each of the others was not. */
export type CompleteFieldRequestOutcome = { readonly kind: 'UNAVAILABLE' } | { readonly kind: 'ANSWERED'; readonly saved: boolean; readonly problems: FieldAnswerProblems };

export interface CompleteFieldRequestDeps extends FieldRequestAccessDeps {
  readonly forms: CustomFieldFormDirectory;
  readonly unitOfWork: UnitOfWork;
  readonly contexts: DomainContextFactory;
  readonly files: MessageAttachments;
  /** The allowlist of the installation (ADR-0049 §3), the same as for every other file. */
  readonly allowedTypes: readonly AttachmentType[];
  readonly upload: UploadCustomerAttachment;
}

/** A file sent for a field. `id`: its attachment, or a name of its own until it is stored. */
interface AnswerFile {
  readonly id: string;
  readonly file: FieldRequestFile;
  /** Of its bytes, to know one the field already has; absent when they were not kept. */
  readonly sha256: string | undefined;
}

/** What the customer gives a field: a value, or files; to fill it (files are added to the ones there) or, with `replaces`, to take the place of what the link gave. */
type Answer = { readonly entry: CustomFieldFormEntry; readonly replaces: boolean } & ({ readonly value: unknown } | { readonly files: readonly AnswerFile[] });
type Answers = ReadonlyMap<string, Answer>;
type SaveOutcome = 'SAVED' | 'NOTHING' | 'UNAVAILABLE';

/** What one try of the write did, with the answers that stopped fitting their field since they were read. */
interface Written {
  readonly outcome: SaveOutcome;
  readonly problems: ReadonlyMap<string, FieldAnswerProblem>;
}

/** The answers that may be saved together, with the form they leave, and what is wrong with the others. */
interface Settled {
  readonly form: CustomFieldForm;
  readonly answers: Answers;
  /** The value each one leaves in its field: of a `FILE` field, the full list. */
  readonly values: ReadonlyMap<string, unknown>;
  readonly problems: ReadonlyMap<string, FieldAnswerProblem>;
}

/**
 * ADR-0145 §6-§7: the customer sends the page of a request. It is the change a customer makes from the widget (`ChangeMyTicketCustomFields`), with the contact of the
 * ticket as the actor and the link as its origin, and three differences: it admits every field the page asks for, also one the customer does not see after sending; it
 * fills EMPTY fields (a value an agent gave meanwhile stays, without a word), adds files to a field with room, whoever put the ones there, and replaces only what this
 * same link answered and nobody else changed (ADR-0163 §8: otherwise the value stays and the page says so); and it saves what came right, telling what is wrong with the rest, instead of
 * refusing the whole request. It is not a reply: it moves no status and no clock.
 *
 * The files follow the widget's rules (`UploadCustomerAttachment`, ADR-0143 §5): a `FILE` field is saved with all its files or not at all, and everything that can be
 * checked is checked before one is stored. A file the field already has, by its bytes, is not stored nor added again, so a form sent twice leaves one. A file stored for a field that was not saved after all stays a pending upload, deleted a day later.
 */
export class CompleteFieldRequest {
  constructor(private readonly deps: CompleteFieldRequestDeps) {}

  async execute(command: CompleteFieldRequestCommand): Promise<CompleteFieldRequestOutcome> {
    const open = await openFieldRequestOf(this.deps, command.claims);
    if (open === undefined) return { kind: 'UNAVAILABLE' };
    const before = await this.formOf(open, new Map());
    const given = answersOf(before, command);
    const settled = await this.settle(open, given);
    const problems = new Map(settled.problems);

    const uploaded = await this.uploadFiles(open, settled, problems);
    const saved = await this.save(command.claims, uploaded, problems);
    if (saved === 'UNAVAILABLE') return { kind: 'UNAVAILABLE' };

    // What was required when the customer saw the page, is still required and came blank. One the answers have just made required was never shown: it is no mistake.
    const stillRequired = new Set(emptyCustomerFields(settled.form, open.ticket.customFields).required.map((entry) => entry.key));
    for (const { key } of emptyCustomerFields(before, open.ticket.customFields).required) if (!given.has(key) && stillRequired.has(key)) problems.set(key, 'REQUIRED');
    return { kind: 'ANSWERED', saved: saved === 'SAVED', problems: Object.fromEntries(problems) };
  }

  private formOf(open: OpenFieldRequest, values: ReadonlyMap<string, unknown>): Promise<CustomFieldForm> {
    const { topicId, customFields } = open.ticket.toSnapshot();
    return this.deps.forms.formOf({ productId: open.productId, topicId, values: customFieldValuesAfter(customFields, Object.fromEntries(values)), hostOptions: 'LABELLED' });
  }

  /**
   * The answers the form takes once they are all in: of a field the customer is asked for, shown with the other answers (an answer may show or hide another field), that
   * they may write over what it has, and that fits it. An answer that is taken out may hide another one, so it is asked again until none is. One for a field that is
   * hidden, or to fill one that has a value by now, is dropped without a word; one to replace what somebody else changed is told.
   */
  private async settle(open: OpenFieldRequest, given: Answers): Promise<Settled> {
    const { customFields } = open.ticket;
    const held = [...given.values()].some((answer) => 'files' in answer) ? await this.deps.files.attachments.findInFields(open.ticket.id) : [];
    const problems = new Map<string, FieldAnswerProblem>();
    let answers = given;
    for (;;) {
      const values = new Map([...answers].map(([key, answer]) => [key, valueAfter(answer, currentFieldValue(customFields, answer.entry), held)]));
      const form = await this.formOf(open, values);
      const asked = new Map(askedCustomerFields(form).map((entry) => [entry.key, entry]));
      const kept = new Map<string, Answer>();
      for (const [key, answer] of answers) {
        const entry = asked.get(key);
        if (entry === undefined) continue;
        const current = currentFieldValue(customFields, entry);
        if (!isEmptyValue(current) && !isAnswerOf(current, open.requestId) && answer.replaces) problems.set(key, 'CHANGED');
        else if (!isEmptyValue(current) && !answer.replaces && !('files' in answer)) continue;
        else if (entry.checked?.ok === false) problems.set(key, entry.type !== 'FILE' ? entry.checked.problem : !answer.replaces && roomForFiles(entry, current) === 0 ? 'FILES_FULL' : 'TOO_MANY_FILES');
        else kept.set(key, answer);
      }
      if (kept.size === answers.size) return { form, answers, values, problems: new Map([...problems].filter(([key]) => asked.has(key))) };
      answers = kept;
    }
  }

  /** Checks the new files of every settled `FILE` field, then stores them: the answers with the ids of the files, without the fields a file of was refused. */
  private async uploadFiles(open: OpenFieldRequest, settled: Settled, problems: Map<string, FieldAnswerProblem>): Promise<Answers> {
    const answers = new Map(settled.answers);
    const refuse = (key: string, problem: FieldAnswerProblem): void => {
      problems.set(key, problem);
      answers.delete(key);
    };
    const fields = settled.form.fields.flatMap((entry) => {
      const answer = answers.get(entry.key);
      if (answer === undefined || !('files' in answer)) return [];
      const after = settled.values.get(entry.key) as readonly string[];
      return [{ entry, answer, after, fresh: answer.files.filter(({ id }) => after.includes(id)) }]; // the rest are in the field already
    });
    if (fields.length === 0) return answers;

    const limits = customerLimitsOf(this.deps.files.limits);
    const held = await this.deps.files.attachments.findInFields(open.ticket.id);
    let given: readonly { readonly size: number }[] = await this.deps.files.attachments.findWithoutMessage(open.ticket.id);
    let count = held.length;
    let bytes = held.reduce((sum, file) => sum + file.size, 0);
    for (const { entry, after, fresh } of fields) {
      const problem = fresh.map(({ file }) => this.problemOf(entry, file)).find((found) => found !== undefined);
      if (problem !== undefined) {
        refuse(entry.key, problem);
        continue;
      }
      const stored = currentFieldValue(open.ticket.customFields, entry)?.value;
      const leaving = held.filter(({ id }) => Array.isArray(stored) && (stored as readonly string[]).includes(id) && !after.includes(id));
      const files = count + fresh.length - leaving.length;
      const size = bytes + fresh.reduce((sum, { file }) => sum + file.content.length, 0) - leaving.reduce((sum, file) => sum + file.size, 0);
      if (fresh.length > 0 && (files > limits.maxFieldFiles || size > limits.maxFieldBytes)) {
        refuse(entry.key, 'FILES_QUOTA');
        continue;
      }
      const withThese = [...given, ...fresh.map(({ file }) => ({ size: file.content.length }))];
      if (fresh.length > 0 && checkGivenFieldFiles(withThese, this.deps.files.limits).isErr()) {
        refuse(entry.key, 'TOO_MANY_CHANGES');
        continue;
      }
      given = withThese;
      count = files;
      bytes = size;
    }

    const round: ScanRound = {}; // one scanner that does not answer is waited for once, not once per file
    for (const { entry, answer, fresh } of fields) {
      if (!answers.has(entry.key)) continue;
      const ids = new Map<string, string>();
      for (const { id, file } of fresh) {
        const stored = await this.deps.upload.execute({ actor: open.actor, filename: file.filename, content: file.content as Uint8Array, round });
        if (stored.isErr()) {
          refuse(entry.key, uploadProblemOf(stored.unwrapErr()));
          break;
        }
        ids.set(id, stored.unwrap().attachmentId);
      }
      if (answers.has(entry.key)) answers.set(entry.key, { ...answer, files: answer.files.map((file) => ({ ...file, id: ids.get(file.id) ?? file.id })) });
    }
    return answers;
  }

  private problemOf(entry: CustomFieldFormEntry, file: FieldRequestFile): FieldAnswerProblem | undefined {
    if (file.content === 'TOO_LARGE') return 'FILE_TOO_LARGE';
    if (file.content === 'OVER_TOTAL') return 'FILES_QUOTA';
    const checked = checkUpload(file.filename, file.content, { limits: customerLimitsOf(this.deps.files.limits), allowedTypes: this.deps.allowedTypes });
    const accepts = entry.definition?.accepts ?? [];
    const takes = (category: FileCategory): boolean => accepts.length === 0 || accepts.includes(category);
    if (checked.isErr()) {
      const problem = uploadProblemOf(checked.unwrapErr());
      return problem === 'FILE_MACROS' && !takes(FileCategory.SPREADSHEET) ? 'FILE_TYPE' : problem; // without macros it would be refused all the same
    }
    return takes(attachmentCategoryOf(checked.unwrap().type)) ? undefined : 'FILE_TYPE';
  }

  /**
   * Writes the answers in one unit of work over the ticket as it is then, settled again: what another write answered, hid or closed meanwhile is respected, so it
   * may write nothing. `UNAVAILABLE` when the link stopped working meanwhile. A field that cannot be written after all is told and left out, and the others are written.
   */
  private async save(claims: FieldRequestClaims | undefined, given: Answers, problems: Map<string, FieldAnswerProblem>): Promise<SaveOutcome> {
    const answers = new Map(given);
    for (let lost = 0; answers.size > 0; ) {
      const written = await this.deps.unitOfWork.run(() => this.write(claims, answers));
      if (written.isOk()) {
        const { outcome, problems: found } = written.unwrap();
        for (const [key, problem] of found) problems.set(key, problem);
        return outcome;
      }
      const error = written.unwrapErr();
      if (error instanceof TicketNotModifiableError) return 'UNAVAILABLE';
      if (error instanceof ConcurrencyError) {
        lost += 1;
        if (lost >= COMPLETE_FIELD_REQUEST_ATTEMPTS) throw error; // never told as saved when it was not
        continue;
      }
      const refused = refusedBy(error, answers);
      if (refused.length === 0) throw error; // a bug: nothing to leave out
      for (const [key, problem] of refused) {
        answers.delete(key);
        if (problem !== undefined) problems.set(key, problem);
      }
    }
    return 'NOTHING';
  }

  private async write(claims: FieldRequestClaims | undefined, answers: Answers): Promise<Result<Written, ValuesError>> {
    const open = await openFieldRequestOf(this.deps, claims);
    if (open === undefined) return Ok({ outcome: 'UNAVAILABLE', problems: new Map() });
    const { values, problems } = await this.settle(open, answers);
    if (values.size === 0) return Ok({ outcome: 'NOTHING', problems });
    const ctx = this.deps.contexts.create({ actor: open.actor });
    const changed = await changeCustomFieldsOf(this.deps, open.ticket, open.category, Object.fromEntries(values), { editor: CustomFieldEditor.REQUEST, hostOptions: 'LABELLED', fieldRequestId: open.requestId }, { kind: 'CUSTOMER', actor: open.actor }, ctx, 'FIELD_REQUEST');
    return changed.isErr() ? changed : Ok({ outcome: 'SAVED', problems });
  }
}

/**
 * The answers that are not blank, typed by their field; a key the catalog does not have is dropped. One to replace wins over one to fill the same field; the files of
 * both go together (ADR-0163 §8).
 */
function answersOf(form: CustomFieldForm, { answers, replacements = {}, files }: CompleteFieldRequestCommand): Answers {
  const filesOf = Map.groupBy(files, (file) => file.key);
  const given = new Map<string, Answer>();
  for (const entry of form.fields) {
    const { key, type } = entry;
    if (type === 'FILE') {
      const sent = filesOf.get(key);
      if (sent !== undefined) given.set(key, { entry, replaces: sent.some((file) => file.replaces === true), files: sent.map((file, at) => ({ id: `file-${String(at)}`, file, sha256: sha256Of(file.content) })) });
      continue;
    }
    const read = (from: Readonly<Record<string, readonly string[]>>): unknown => answerValueOf(type, Object.hasOwn(from, key) ? (from[key] as readonly string[]) : []);
    const replacement = read(replacements);
    const value = replacement ?? read(answers);
    if (value !== undefined) given.set(key, { entry, replaces: replacement !== undefined, value });
  }
  return given;
}

const sha256Of = (content: FieldRequestFile['content']): string | undefined => (typeof content === 'string' ? undefined : createHash('sha256').update(content).digest('hex'));

/** The value an answer leaves in its field; of files, the full list, where one the field already has keeps its place instead of coming in again. */
function valueAfter(answer: Answer, current: TicketCustomFieldValue | undefined, held: readonly Attachment[]): unknown {
  if (!('files' in answer)) return answer.value;
  const there = Array.isArray(current?.value) ? (current.value as readonly string[]) : [];
  const known = Map.groupBy(held.filter(({ id }) => there.includes(id)), (row) => row.toSnapshot().sha256);
  const sent = answer.files.map(({ id, sha256 }) => (sha256 === undefined ? undefined : known.get(sha256)?.shift())?.id ?? id);
  return [...new Set(answer.replaces ? sent : [...there, ...sent])];
}

function uploadProblemOf(error: UploadCheckError | UploadCustomerAttachmentError): FieldAnswerProblem {
  if (error instanceof InvalidAttachmentError) return error.reason === 'FILENAME' ? 'FILE_NAME' : 'FILE_EMPTY';
  if (error instanceof AttachmentTooLargeError) return 'FILE_TOO_LARGE';
  if (error instanceof AttachmentTypeNotAllowedError) return error.reason === 'MACROS' ? 'FILE_MACROS' : 'FILE_TYPE';
  if (error instanceof AttachmentRejectedError) return 'FILE_REJECTED';
  return 'FILES_LATER';
}

/** Which of `values` an error of the change is about, with what to tell of each; `undefined` tells nothing (the field is no longer asked for). */
function refusedBy(error: ValuesError, answers: Answers): [string, FieldAnswerProblem | undefined][] {
  if (error instanceof CustomFieldInvalidError || error instanceof CustomFieldNotAvailableError) {
    return error.customFieldErrors.filter(({ key }) => answers.has(key)).map(({ key, reason }) => [key, reason === 'NOT_AVAILABLE' ? undefined : reason]);
  }
  // The errors left are about files and do not say which one: none of the fields with files is written.
  const files = [...answers].flatMap(([key, answer]) => ('files' in answer ? [key] : []));
  if (error instanceof TooManyAttachmentsError || error instanceof AttachmentTooLargeError) return files.map((key) => [key, 'FILES_QUOTA']);
  if (error instanceof AttachmentNotFoundError || error instanceof AttachmentNotAvailableError) return files.map((key) => [key, 'FILES_LATER']);
  return [];
}
