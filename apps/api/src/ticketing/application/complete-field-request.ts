import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import { Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { customerLimitsOf } from '../domain/attachment.js';
import { attachmentCategoryOf } from '../domain/attachment-category.js';
import type { AttachmentType } from '../domain/attachment-type.js';
import { CustomFieldEditor, customFieldValuesAfter, emptyCustomerFields } from '../domain/ticket-custom-fields.js';
import type { CustomFieldForm, CustomFieldFormEntry } from '../domain/ticket-custom-fields.js';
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
}

export interface CompleteFieldRequestCommand {
  readonly claims: FieldRequestClaims | undefined;
  /** The answers by field key, as an HTML form sends them: text, one or several. Never in a log line (golden rule 7). */
  readonly answers: Readonly<Record<string, readonly string[]>>;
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

type Values = ReadonlyMap<string, unknown>;
type SaveOutcome = 'SAVED' | 'NOTHING' | 'UNAVAILABLE';

/** What one try of the write did, with the answers that stopped fitting their field since they were read. */
interface Written {
  readonly outcome: SaveOutcome;
  readonly problems: ReadonlyMap<string, FieldAnswerProblem>;
}

/** The answers that may be saved together, with the form they leave, and what is wrong with the others. */
interface Settled {
  readonly form: CustomFieldForm;
  readonly values: Values;
  readonly problems: ReadonlyMap<string, FieldAnswerProblem>;
}

/**
 * ADR-0145 §6-§7: the customer sends the page of a request. It is the change a customer makes from the widget (`ChangeMyTicketCustomFields`), with the contact of the
 * ticket as the actor and the link as its origin, and three differences: it admits every field the page asks for, also one the customer does not see after sending; it
 * only fills EMPTY fields (a value an agent gave meanwhile stays, without a word); and it saves what came right, telling what is wrong with the rest, instead of
 * refusing the whole request. It is not a reply: it moves no status and no clock.
 *
 * The files follow the widget's rules (`UploadCustomerAttachment`, ADR-0143 §5): a `FILE` field is saved with all its files or not at all, and everything that can be
 * checked is checked before one is stored. A file stored for a field that was not saved after all stays a pending upload, deleted a day later.
 */
export class CompleteFieldRequest {
  constructor(private readonly deps: CompleteFieldRequestDeps) {}

  async execute(command: CompleteFieldRequestCommand): Promise<CompleteFieldRequestOutcome> {
    const open = await openFieldRequestOf(this.deps, command.claims);
    if (open === undefined) return { kind: 'UNAVAILABLE' };
    const before = await this.formOf(open, new Map());
    const filesOf = Map.groupBy(command.files, (file) => file.key);
    const given = this.givenOf(before, command.answers, filesOf);
    const settled = await this.settle(open, given);
    const problems = new Map(settled.problems);

    const uploaded = await this.uploadFiles(open, settled, filesOf, problems);
    const saved = await this.save(command.claims, uploaded, new Set(filesOf.keys()), problems);
    if (saved === 'UNAVAILABLE') return { kind: 'UNAVAILABLE' };

    // What was required when the customer saw the page, is still required and came blank. One the answers have just made required was never shown: it is no mistake.
    const stillRequired = new Set(emptyCustomerFields(settled.form, open.ticket.customFields).required.map((entry) => entry.key));
    for (const { key } of emptyCustomerFields(before, open.ticket.customFields).required) if (!given.has(key) && stillRequired.has(key)) problems.set(key, 'REQUIRED');
    return { kind: 'ANSWERED', saved: saved === 'SAVED', problems: Object.fromEntries(problems) };
  }

  private formOf(open: OpenFieldRequest, values: Values): Promise<CustomFieldForm> {
    const { topicId, customFields } = open.ticket.toSnapshot();
    return this.deps.forms.formOf({ productId: open.productId, topicId, values: customFieldValuesAfter(customFields, Object.fromEntries(values)), hostOptions: 'LABELLED' });
  }

  /** The answers that are not blank, typed by their field; a key the catalog does not have is dropped. The files of a field stand by their position until they are stored. */
  private givenOf(form: CustomFieldForm, answers: CompleteFieldRequestCommand['answers'], files: ReadonlyMap<string, readonly FieldRequestFile[]>): Values {
    const given = new Map<string, unknown>();
    for (const { key, type } of form.fields) {
      const value = type === 'FILE' ? files.get(key)?.map((_, at) => `file-${String(at)}`) : answerValueOf(type, Object.hasOwn(answers, key) ? (answers[key] as readonly string[]) : []);
      if (value !== undefined) given.set(key, value);
    }
    return given;
  }

  /**
   * The answers the form takes once they are all in: of a field the customer is asked for, empty, shown with the other answers (an answer may show or hide another field)
   * and that fits it. An answer that is taken out may hide another one, so it is asked again until none is. One for a field that is hidden or has a value by now is
   * dropped without a word.
   */
  private async settle(open: OpenFieldRequest, given: Values): Promise<Settled> {
    const { customFields } = open.ticket;
    const problems = new Map<string, FieldAnswerProblem>();
    let values = given;
    for (;;) {
      const form = await this.formOf(open, values);
      const empty = emptyCustomerFields(form, customFields);
      const asked = new Map([...empty.required, ...empty.optional].map((entry) => [entry.key, entry]));
      const kept = new Map<string, unknown>();
      for (const [key, value] of values) {
        const entry = asked.get(key);
        if (entry === undefined) continue;
        if (entry.checked?.ok === false) problems.set(key, entry.type === 'FILE' ? 'TOO_MANY_FILES' : entry.checked.problem);
        else kept.set(key, value);
      }
      if (kept.size === values.size) return { form, values, problems: new Map([...problems].filter(([key]) => asked.has(key))) };
      values = kept;
    }
  }

  /** Checks the files of every settled `FILE` field, then stores them: the values with the ids of the files, without the fields a file of was refused. */
  private async uploadFiles(open: OpenFieldRequest, settled: Settled, filesOf: ReadonlyMap<string, readonly FieldRequestFile[]>, problems: Map<string, FieldAnswerProblem>): Promise<Values> {
    const values = new Map(settled.values);
    const refuse = (key: string, problem: FieldAnswerProblem): void => {
      problems.set(key, problem);
      values.delete(key);
    };
    const fields = settled.form.fields.filter((entry) => entry.type === 'FILE' && values.has(entry.key));
    if (fields.length === 0) return values;

    const { attachments } = this.deps.files;
    const limits = customerLimitsOf(this.deps.files.limits);
    const held = await attachments.findInFields(open.ticket.id);
    let count = held.length;
    let bytes = held.reduce((sum, file) => sum + file.size, 0);
    for (const entry of fields) {
      const files = filesOf.get(entry.key) ?? [];
      const problem = files.map((file) => this.problemOf(entry, file)).find((found) => found !== undefined);
      if (problem !== undefined) {
        refuse(entry.key, problem);
        continue;
      }
      const size = files.reduce((sum, file) => sum + file.content.length, 0);
      if (count + files.length > limits.maxFieldFiles || bytes + size > limits.maxFieldBytes) {
        refuse(entry.key, 'FILES_QUOTA');
        continue;
      }
      count += files.length;
      bytes += size;
    }

    for (const { key } of fields) {
      if (!values.has(key)) continue;
      const ids: string[] = [];
      for (const file of filesOf.get(key) ?? []) {
        const stored = await this.deps.upload.execute({ actor: open.actor, filename: file.filename, content: file.content as Uint8Array });
        if (stored.isErr()) {
          refuse(key, uploadProblemOf(stored.unwrapErr()));
          break;
        }
        ids.push(stored.unwrap().attachmentId);
      }
      if (values.has(key)) values.set(key, ids);
    }
    return values;
  }

  private problemOf(entry: CustomFieldFormEntry, file: FieldRequestFile): FieldAnswerProblem | undefined {
    if (file.content === 'TOO_LARGE') return 'FILE_TOO_LARGE';
    if (file.content === 'OVER_TOTAL') return 'FILES_QUOTA';
    const checked = checkUpload(file.filename, file.content, { limits: customerLimitsOf(this.deps.files.limits), allowedTypes: this.deps.allowedTypes });
    if (checked.isErr()) return uploadProblemOf(checked.unwrapErr());
    const accepts = entry.definition?.accepts ?? [];
    return accepts.length > 0 && !accepts.includes(attachmentCategoryOf(checked.unwrap().type)) ? 'FILE_TYPE' : undefined;
  }

  /**
   * Writes the answers in one unit of work over the ticket as it is then, settled again: what another write answered, hid or closed meanwhile is respected, so it
   * may write nothing. `UNAVAILABLE` when the link stopped working meanwhile. A field that cannot be written after all is told and left out, and the others are written.
   */
  private async save(claims: FieldRequestClaims | undefined, answers: Values, fileKeys: ReadonlySet<string>, problems: Map<string, FieldAnswerProblem>): Promise<SaveOutcome> {
    const values = new Map(answers);
    for (let lost = 0; values.size > 0; ) {
      const written = await this.deps.unitOfWork.run(() => this.write(claims, values));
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
      const refused = refusedBy(error, values, fileKeys);
      if (refused.length === 0) throw error; // a bug: nothing to leave out
      for (const [key, problem] of refused) {
        values.delete(key);
        if (problem !== undefined) problems.set(key, problem);
      }
    }
    return 'NOTHING';
  }

  private async write(claims: FieldRequestClaims | undefined, answers: Values): Promise<Result<Written, ValuesError>> {
    const open = await openFieldRequestOf(this.deps, claims);
    if (open === undefined) return Ok({ outcome: 'UNAVAILABLE', problems: new Map() });
    const { values, problems } = await this.settle(open, answers);
    if (values.size === 0) return Ok({ outcome: 'NOTHING', problems });
    const ctx = this.deps.contexts.create({ actor: open.actor });
    const changed = await changeCustomFieldsOf(this.deps, open.ticket, open.category, Object.fromEntries(values), { editor: CustomFieldEditor.REQUEST, hostOptions: 'LABELLED' }, { kind: 'CUSTOMER', actor: open.actor }, ctx, 'FIELD_REQUEST');
    return changed.isErr() ? changed : Ok({ outcome: 'SAVED', problems });
  }
}

function uploadProblemOf(error: UploadCheckError | UploadCustomerAttachmentError): FieldAnswerProblem {
  if (error instanceof InvalidAttachmentError) return error.reason === 'FILENAME' ? 'FILE_NAME' : 'FILE_EMPTY';
  if (error instanceof AttachmentTooLargeError) return 'FILE_TOO_LARGE';
  if (error instanceof AttachmentTypeNotAllowedError) return 'FILE_TYPE';
  if (error instanceof AttachmentRejectedError) return 'FILE_REJECTED';
  return 'FILES_LATER';
}

/** Which of `values` an error of the change is about, with what to tell of each; `undefined` tells nothing (the field is no longer asked for). */
function refusedBy(error: ValuesError, values: Values, fileKeys: ReadonlySet<string>): [string, FieldAnswerProblem | undefined][] {
  if (error instanceof CustomFieldInvalidError || error instanceof CustomFieldNotAvailableError) {
    return error.customFieldErrors.filter(({ key }) => values.has(key)).map(({ key, reason }) => [key, reason === 'NOT_AVAILABLE' ? undefined : reason]);
  }
  // The errors left are about files and do not say which one: none of the fields with files is written.
  const files = [...values.keys()].filter((key) => fileKeys.has(key));
  if (error instanceof TooManyAttachmentsError || error instanceof AttachmentTooLargeError) return files.map((key) => [key, 'FILES_QUOTA']);
  if (error instanceof AttachmentNotFoundError || error instanceof AttachmentNotAvailableError) return files.map((key) => [key, 'FILES_LATER']);
  return [];
}
