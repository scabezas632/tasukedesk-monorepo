import { AggregateRoot } from '../../shared/kernel/aggregate-root.js';
import type { DomainContext } from '../../shared/kernel/domain-context.js';
import { eventOf } from '../../shared/kernel/event-factory.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { characterCount } from '../../shared/kernel/text.js';
import { answerDayOf, dayOf, extendedDayOf, isRequestDay } from './deadline.js';
import type { RequestDay } from './deadline.js';
import { FILE_KEPT_MS, MAX_EXTRACT, MAX_FILE_ATTEMPTS, NOTHING_DISCLOSED, storedFileOf } from './data-file.js';
import type { DataFile, DataFileCounts, Disclosure, FileLanguage } from './data-file.js';
import { addressOf, leavesOut, marksOf, NOBODY_MARKED, sameMarks } from './erasure-plan.js';
import type { ErasurePlan, KeepReason, PersonMarks } from './erasure-plan.js';
import { countsOf, ERASURE_DELAY_MS, NOT_TRIED, sameReach, widened } from './erasure-run.js';
import type { ErasingContext, ErasureReach, ErasureRun, ErasureStep } from './erasure-run.js';
import { NOTHING_CORRECTED } from './correction.js';
import type { Correction, CorrectionCounts } from './correction.js';
import { NOTHING_FROZEN } from './freeze.js';
import type { Freeze, FreezeCounts } from './freeze.js';
import { externalWith } from './external-erasure.js';
import type { ExternalCopies, ExternalDestination, ExternalErasure, IssueEnding } from './external-erasure.js';
import {
  InvalidPersonalDataRequestError,
  PersonalDataErasureConfirmedError,
  PersonalDataErasureNotDoneError,
  PersonalDataErasureNotStoppedError,
  PersonalDataErasureStartedError,
  PersonalDataExternalCopiesPendingError,
  PersonalDataFileNotReadyError,
  PersonalDataFreezeNotDoneError,
  PersonalDataFrozenError,
  PersonalDataIdentityNotCheckedError,
  PersonalDataPersonNotMarkedError,
  PersonalDataRequestClosedError,
  PersonalDataRequestNotDisclosureError,
  PersonalDataRequestNotErasureError,
  PersonalDataRequestNotExtendableError,
  PersonalDataRequestNotCorrectionError,
  PersonalDataRequestNotFreezeError,
} from './privacy.errors.js';

/** ADR-0191 §1: to see the data, to take them away, to correct them, to erase them, to freeze them, and to object to a use of them. */
export const REQUEST_KINDS = ['ACCESS', 'PORTABILITY', 'RECTIFICATION', 'ERASURE', 'RESTRICTION', 'OBJECTION'] as const;
export type RequestKind = (typeof REQUEST_KINDS)[number];

/** How the officer knew that it was them: they wrote from the address we have, they signed in to the product, or otherwise. No copy of a document is kept. */
export const IDENTITY_CHECKS = ['REGISTERED_EMAIL', 'PRODUCT_SIGN_IN', 'OTHER'] as const;
export type IdentityCheck = (typeof IDENTITY_CHECKS)[number];

/** The two the GDPR allows (art. 12.3). */
export const EXTENSION_REASONS = ['COMPLEX', 'MANY_REQUESTS'] as const;
export type ExtensionReason = (typeof EXTENSION_REASONS)[number];

/** `NOT_OURS`: another company decides about those data. `WITHDRAWN`: the person changed their mind, or it was opened by mistake. */
export const REJECTION_REASONS = ['IDENTITY_NOT_PROVEN', 'UNFOUNDED_OR_EXCESSIVE', 'LEGAL_DUTY', 'LEGAL_CLAIMS', 'NOT_OURS', 'WITHDRAWN'] as const;
export type RejectionReason = (typeof REJECTION_REASONS)[number];

export const REQUEST_PREFIX = 'PRI';
const MAX_NAME = 200;

export interface RequestPerson {
  readonly name: string | null;
  readonly email: string;
}

export interface RequestTicket {
  readonly id: string;
  /** `IBU-1042`, kept so that nobody has to open the ticket to know which one it was. */
  readonly number: string;
}

export interface RequestOutcome {
  readonly result: 'ANSWERED' | 'REJECTED';
  /** Of a rejection, `null` otherwise. */
  readonly reason: RejectionReason | null;
  readonly at: Date;
  readonly by: string;
}

export interface PersonalDataRequestSnapshot {
  readonly id: string;
  readonly version: number;
  /** The number of `PRI-12`. */
  readonly sequence: number;
  readonly kind: RequestKind;
  /** `null` once it is closed (ADR-0191 §8). Never in an event or a log. */
  readonly person: RequestPerson | null;
  readonly askedOn: RequestDay;
  /** The last day to answer, with its extension if it has one. */
  readonly dueOn: RequestDay;
  readonly identityCheck: IdentityCheck | null;
  readonly ticket: RequestTicket | null;
  readonly extension: { readonly reason: ExtensionReason; readonly at: Date; readonly by: string } | null;
  /** `null` for what is not an erasure. */
  readonly erasure: ErasurePlan | null;
  /** The erasure once it is confirmed; `null` until then, and again when it is cancelled. */
  readonly run: ErasureRun | null;
  /** Of who asks to see their data or to take them away; `null` for the other kinds. */
  readonly disclosure: Disclosure | null;
  /** Of who asks to freeze their data; `null` for the other kinds. */
  readonly freeze: Freeze | null;
  /** Of who asks to correct their data; `null` for the other kinds. */
  readonly correction: Correction | null;
  readonly outcome: RequestOutcome | null;
  readonly openedBy: string;
  readonly openedAt: Date;
}

export interface NewPersonalDataRequest {
  readonly sequence: number;
  readonly kind: RequestKind;
  readonly person: RequestPerson;
  /** The day the person asked, which may be before the day somebody writes it down. */
  readonly askedOn: RequestDay;
  readonly identityCheck: IdentityCheck | null;
  readonly ticket: RequestTicket | null;
}

export type ErasurePlanRefusal = PersonalDataRequestClosedError | PersonalDataRequestNotErasureError | PersonalDataErasureConfirmedError;
export type DisclosureRefusal = PersonalDataRequestClosedError | PersonalDataRequestNotDisclosureError;
export type CorrectionStateRefusal = PersonalDataRequestClosedError | PersonalDataRequestNotCorrectionError;
export type FreezeRefusal = PersonalDataRequestClosedError | PersonalDataRequestNotFreezeError;
export type AnswerRefusal =
  | PersonalDataRequestClosedError
  | PersonalDataIdentityNotCheckedError
  | PersonalDataErasureNotDoneError
  | PersonalDataFreezeNotDoneError
  | PersonalDataExternalCopiesPendingError;
export type RejectRefusal = PersonalDataRequestClosedError | PersonalDataErasureConfirmedError | PersonalDataErasureStartedError | PersonalDataFrozenError;
type ExternalRefusal = InvalidPersonalDataRequestError | PersonalDataRequestClosedError | PersonalDataRequestNotErasureError;
type RequestFact =
  | 'opened' | 'identity-checked' | 'extended' | 'person-marked' | 'ticket-kept' | 'ticket-not-kept' | 'text-chosen' | 'text-not-chosen' | 'answered' | 'rejected'
  | 'erasure-confirmed' | 'erasure-cancelled' | 'erasure-blocked' | 'erasure-started' | 'erasure-widened' | 'erasure-step-done' | 'erasure-step-failed' | 'erasure-retried' | 'erasure-finished'
  | 'external-copies-erased' | 'external-copies-pending' | 'external-copies-retried'
  | 'ticket-accepted' | 'ticket-not-accepted' | 'frozen' | 'unfrozen'
  | 'corrected'
  | 'extract-written' | 'file-asked' | 'file-ready' | 'file-failed' | 'file-downloaded' | 'file-deleted';

function personOf({ name, email }: RequestPerson): Result<RequestPerson, InvalidPersonalDataRequestError> {
  const address = addressOf(email);
  if (address === undefined) return Err(new InvalidPersonalDataRequestError('email'));
  const text = (name ?? '').trim().normalize('NFC');
  if (characterCount(text) > MAX_NAME) return Err(new InvalidPersonalDataRequestError('name'));
  return Ok({ name: text === '' ? null : text, email: address });
}

/** The policy lets only an agent through. */
function agentOf({ actor }: DomainContext): string {
  if (actor.type !== 'AGENT') throw new Error('Only an agent attends a personal data request');
  return actor.agentId;
}

/**
 * ADR-0191 §1: what somebody asks about their own data, with its number, its deadline and how it ended. Nothing is sent to them from here (golden rule 1): the officer
 * answers by the usual means. Its events carry ids and closed facts, and the person is forgotten when it closes.
 */
export class PersonalDataRequest extends AggregateRoot<string> {
  private constructor(private state: PersonalDataRequestSnapshot) {
    super(state.id, state.version);
  }

  static open(input: NewPersonalDataRequest, ctx: DomainContext): Result<PersonalDataRequest, InvalidPersonalDataRequestError> {
    const person = personOf(input.person);
    if (person.isErr()) return person;
    if (!isRequestDay(input.askedOn, ctx.now)) return Err(new InvalidPersonalDataRequestError('askedOn'));
    const { sequence, kind, askedOn, identityCheck, ticket } = input;
    const request = new PersonalDataRequest({
      id: ctx.nextId(),
      version: 0,
      sequence,
      kind,
      person: person.unwrap(),
      askedOn,
      dueOn: answerDayOf(kind, askedOn),
      identityCheck,
      ticket,
      extension: null,
      erasure: kind === 'ERASURE' ? NOBODY_MARKED : null,
      run: null,
      disclosure: kind === 'ACCESS' || kind === 'PORTABILITY' ? NOTHING_DISCLOSED : null,
      freeze: kind === 'RESTRICTION' ? NOTHING_FROZEN : null,
      correction: kind === 'RECTIFICATION' ? NOTHING_CORRECTED : null,
      outcome: null,
      openedBy: agentOf(ctx),
      openedAt: ctx.now,
    });
    request.emit('opened', { number: request.number, kind, ticketId: ticket?.id ?? null }, ctx);
    return Ok(request);
  }

  static fromSnapshot(snapshot: PersonalDataRequestSnapshot): PersonalDataRequest {
    return new PersonalDataRequest({ ...snapshot });
  }

  /** What the person is given to ask about it later. */
  get number(): string {
    return `${REQUEST_PREFIX}-${this.state.sequence}`;
  }

  get kind(): RequestKind {
    return this.state.kind;
  }

  get dueOn(): RequestDay {
    return this.state.dueOn;
  }

  get isClosed(): boolean {
    return this.state.outcome !== null;
  }

  checkIdentity(check: IdentityCheck, ctx: DomainContext): Result<void, PersonalDataRequestClosedError> {
    if (this.isClosed) return Err(new PersonalDataRequestClosedError());
    if (check === this.state.identityCheck) return Ok(undefined);
    this.state = { ...this.state, identityCheck: check };
    this.emit('identity-checked', { identityCheck: check }, ctx);
    return Ok(undefined);
  }

  extend(reason: ExtensionReason, ctx: DomainContext): Result<void, PersonalDataRequestClosedError | PersonalDataRequestNotExtendableError> {
    if (this.isClosed) return Err(new PersonalDataRequestClosedError());
    if (this.state.kind === 'RESTRICTION') return Err(new PersonalDataRequestNotExtendableError('FREEZE'));
    if (this.state.extension !== null) return Err(new PersonalDataRequestNotExtendableError('ALREADY_EXTENDED'));
    if (this.state.dueOn < dayOf(ctx.now)) return Err(new PersonalDataRequestNotExtendableError('EXPIRED'));
    this.state = { ...this.state, dueOn: extendedDayOf(this.state.dueOn), extension: { reason, at: ctx.now, by: agentOf(ctx) } };
    this.emit('extended', { reason }, ctx);
    return Ok(undefined);
  }

  /** The plan of an erasure that did not start: what it finds is still there. */
  planToRead(): Result<ErasurePlan, PersonalDataRequestClosedError | PersonalDataRequestNotErasureError | PersonalDataErasureStartedError> {
    if (this.state.erasure === null) return Err(new PersonalDataRequestNotErasureError());
    if (this.isClosed) return Err(new PersonalDataRequestClosedError());
    return this.hasStarted ? Err(new PersonalDataErasureStartedError()) : Ok(this.state.erasure);
  }

  /** The plan of an erasure that may still change: nobody confirmed it. */
  planToChange(): Result<ErasurePlan, ErasurePlanRefusal> {
    if (this.state.erasure === null) return Err(new PersonalDataRequestNotErasureError());
    if (this.isClosed) return Err(new PersonalDataRequestClosedError());
    return this.state.run === null ? Ok(this.state.erasure) : Err(new PersonalDataErasureConfirmedError());
  }

  /**
   * Who the person is among our contacts, and the addresses of theirs that are only in copy: what was marked before is replaced. What was told of the internal texts goes when
   * one of them is not the person after all: it may be about that one. So does which tickets go on, when their data are being frozen.
   */
  mark(marks: PersonMarks, ctx: DomainContext): Result<void, InvalidPersonalDataRequestError | ErasurePlanRefusal | PersonalDataFrozenError> {
    const { disclosure, freeze, correction } = this.state;
    const before = this.marksToChange();
    if (before.isErr()) return before;
    const next = marksOf(marks);
    if (next.isErr()) return next;
    const { contactIds, addresses } = next.unwrap();
    if ((freeze !== null || correction !== null) && addresses.length > 0) return Err(new InvalidPersonalDataRequestError('copyAddresses'));
    if (sameMarks(before.unwrap(), next.unwrap())) return Ok(undefined);
    if (disclosure !== null) this.disclose({ contactIds, addresses, ...(leavesOut(disclosure, next.unwrap()) ? { extract: '' } : {}) }, ctx);
    else if (freeze !== null) this.state = { ...this.state, freeze: { ...freeze, contactIds, accepted: leavesOut(freeze, next.unwrap()) ? [] : freeze.accepted } };
    else if (correction !== null) this.state = { ...this.state, correction: { ...correction, contactIds } };
    else this.state = { ...this.state, erasure: { ...(this.state.erasure ?? NOBODY_MARKED), contactIds, addresses } };
    this.emit('person-marked', { contacts: contactIds.length, addresses: addresses.length }, ctx);
    return Ok(undefined);
  }

  private marksToChange(): Result<PersonMarks, ErasurePlanRefusal | PersonalDataFrozenError> {
    const found = this.state.disclosure ?? this.state.freeze ?? this.state.correction;
    if (found === null) return this.planToChange();
    if (this.isClosed) return Err(new PersonalDataRequestClosedError());
    return this.isFrozen ? Err(new PersonalDataFrozenError()) : Ok(found);
  }

  /** Whose data are frozen, or are going to be, while the request is open. */
  freezeToRead(): Result<Freeze, FreezeRefusal> {
    if (this.state.freeze === null) return Err(new PersonalDataRequestNotFreezeError());
    return this.isClosed ? Err(new PersonalDataRequestClosedError()) : Ok(this.state.freeze);
  }

  /** ADR-0191 §5: the person accepts that an open ticket goes on, also once their data are frozen. */
  acceptTicket(ticketId: string, ctx: DomainContext): Result<void, FreezeRefusal> {
    const found = this.freezeToRead();
    if (found.isErr()) return found;
    const freeze = found.unwrap();
    if (freeze.accepted.some((ticket) => ticket.ticketId === ticketId)) return Ok(undefined);
    this.state = { ...this.state, freeze: { ...freeze, accepted: [...freeze.accepted, { ticketId, at: ctx.now, by: agentOf(ctx) }] } };
    this.emit('ticket-accepted', { ticketId }, ctx);
    return Ok(undefined);
  }

  stopAccepting(ticketId: string, ctx: DomainContext): Result<void, FreezeRefusal> {
    const found = this.freezeToRead();
    if (found.isErr()) return found;
    const freeze = found.unwrap();
    const accepted = freeze.accepted.filter((ticket) => ticket.ticketId !== ticketId);
    if (accepted.length === freeze.accepted.length) return Ok(undefined);
    this.state = { ...this.state, freeze: { ...freeze, accepted } };
    this.emit('ticket-not-accepted', { ticketId }, ctx);
    return Ok(undefined);
  }

  /** The data of the person are frozen from now on. Whoever asks for it writes the marks in the same unit of work. */
  freeze({ tickets, goingOn }: FreezeCounts, ctx: DomainContext): Result<void, FreezeRefusal | PersonalDataIdentityNotCheckedError | PersonalDataPersonNotMarkedError> {
    const found = this.freezeToRead();
    if (found.isErr()) return found;
    const freeze = found.unwrap();
    if (freeze.done !== null) return Ok(undefined);
    if (this.state.identityCheck === null) return Err(new PersonalDataIdentityNotCheckedError());
    if (freeze.contactIds.length === 0) return Err(new PersonalDataPersonNotMarkedError());
    this.state = { ...this.state, freeze: { ...freeze, done: { at: ctx.now, by: agentOf(ctx), tickets, goingOn } } };
    this.emit('frozen', { contacts: freeze.contactIds.length, tickets, goingOn }, ctx);
    return Ok(undefined);
  }

  /** Somebody it froze was unfrozen while it is open: it is not done any more, so it may be done again or be about somebody else. Once closed, it is the proof of what was done. */
  unfrozen(contactId: string, ctx: DomainContext): void {
    const { freeze } = this.state;
    if (this.isClosed || freeze === null || freeze.done === null || !freeze.contactIds.includes(contactId)) return;
    this.state = { ...this.state, freeze: { ...freeze, done: null } };
    this.emit('unfrozen', {}, ctx);
  }

  /** Whose data are corrected, while the request is open. */
  correctionToRead(): Result<Correction, CorrectionStateRefusal> {
    if (this.state.correction === null) return Err(new PersonalDataRequestNotCorrectionError());
    return this.isClosed ? Err(new PersonalDataRequestClosedError()) : Ok(this.state.correction);
  }

  /** ADR-0191 §5: whether that contact may be corrected: it is the person, and they proved it. Whoever changed an address without that would be let into the tickets of somebody else. */
  contactToCorrect(contactId: string): Result<void, CorrectionStateRefusal | PersonalDataIdentityNotCheckedError | InvalidPersonalDataRequestError> {
    const found = this.correctionToRead();
    if (found.isErr()) return found;
    if (this.state.identityCheck === null) return Err(new PersonalDataIdentityNotCheckedError());
    return found.unwrap().contactIds.includes(contactId) ? Ok(undefined) : Err(new InvalidPersonalDataRequestError('contactId'));
  }

  /** What was corrected, in the same unit of work. A request may need several: one for each contact, or one more for what was left. */
  noteCorrection({ fields, tickets }: CorrectionCounts, ctx: DomainContext): void {
    const { correction } = this.state;
    if (correction === null || this.isClosed) throw new Error('A correction belongs to an open request that asks for it'); // a bug of the caller, which asks `contactToCorrect` first
    this.state = { ...this.state, correction: { ...correction, done: [...correction.done, { at: ctx.now, by: agentOf(ctx), fields, tickets }] } };
    this.emit('corrected', { fields, tickets }, ctx);
  }

  /** What is read to prepare the file, while the request is open. */
  disclosureToRead(): Result<Disclosure, DisclosureRefusal> {
    if (this.state.disclosure === null) return Err(new PersonalDataRequestNotDisclosureError());
    return this.isClosed ? Err(new PersonalDataRequestClosedError()) : Ok(this.state.disclosure);
  }

  /** What the officer tells of the internal texts. Empty: nothing of them. */
  writeExtract(typed: string, ctx: DomainContext): Result<void, DisclosureRefusal | InvalidPersonalDataRequestError> {
    const disclosure = this.disclosureToRead();
    if (disclosure.isErr()) return disclosure;
    const extract = typed.replace(/\r\n?/g, '\n').normalize('NFC').trim();
    if (characterCount(extract) > MAX_EXTRACT) return Err(new InvalidPersonalDataRequestError('extract'));
    if (extract === disclosure.unwrap().extract) return Ok(undefined);
    this.disclose({ extract }, ctx);
    this.emit('extract-written', {}, ctx);
    return Ok(undefined);
  }

  /** ADR-0191 §3: a new file, with what there is now, in place of the one before. Nothing while one is being prepared. */
  askFile(language: FileLanguage, ctx: DomainContext): Result<void, DisclosureRefusal | PersonalDataIdentityNotCheckedError | PersonalDataPersonNotMarkedError> {
    const disclosure = this.disclosureToRead();
    if (disclosure.isErr()) return disclosure;
    const { contactIds, addresses, file } = disclosure.unwrap();
    if (this.state.identityCheck === null) return Err(new PersonalDataIdentityNotCheckedError());
    if (contactIds.length + addresses.length === 0) return Err(new PersonalDataPersonNotMarkedError());
    if (file?.state === 'PREPARING') return Ok(undefined);
    this.withFile({ id: ctx.nextId(), language, state: 'PREPARING', askedAt: ctx.now, askedBy: agentOf(ctx), endedAt: null, expiresAt: null, size: null, counts: null, downloads: 0, attempts: 0, attempt: null });
    this.emit('file-asked', { language }, ctx);
    return Ok(undefined);
  }

  /**
   * Somebody begins to write the file: the number of their content, which nobody else ever has. `undefined` when it is not being prepared any more, or was begun too many times.
   * It is no event: what is told is how it ends.
   */
  fileAttempted(fileId: string): number | undefined {
    const file = this.preparing(fileId);
    if (file === undefined || file.attempts >= MAX_FILE_ATTEMPTS) return undefined;
    const attempts = file.attempts + 1;
    this.withFile({ ...file, attempts });
    return attempts;
  }

  /** Nothing when it is not the file that is being prepared: another try ended first, another file took its place, or the request closed. */
  fileReady(fileId: string, { attempt, size, counts }: { readonly attempt: number; readonly size: number; readonly counts: DataFileCounts }, ctx: DomainContext): void {
    const file = this.preparing(fileId);
    if (file === undefined) return;
    this.withFile({ ...file, state: 'READY', endedAt: ctx.now, expiresAt: new Date(ctx.now.getTime() + FILE_KEPT_MS), size, counts, attempt });
    this.emit('file-ready', { ...counts }, ctx);
  }

  fileFailed(fileId: string, ctx: DomainContext): void {
    const file = this.preparing(fileId);
    if (file === undefined) return;
    this.withFile({ ...file, state: 'FAILED', endedAt: ctx.now });
    this.emit('file-failed', {}, ctx);
  }

  /** The file, for whoever is going to give it: each time is written down. */
  fileToDownload(ctx: DomainContext): Result<DataFile, DisclosureRefusal | PersonalDataFileNotReadyError> {
    const disclosure = this.disclosureToRead();
    if (disclosure.isErr()) return disclosure;
    const { file } = disclosure.unwrap();
    if (file?.state !== 'READY' || file.expiresAt === null || file.expiresAt <= ctx.now) return Err(new PersonalDataFileNotReadyError());
    const downloaded = { ...file, downloads: file.downloads + 1 };
    this.withFile(downloaded);
    this.emit('file-downloaded', {}, ctx);
    return Ok(downloaded);
  }

  /** Its seven days are over. One that failed stays so: it never was. */
  fileDeleted(fileId: string, ctx: DomainContext): void {
    const file = this.state.disclosure?.file;
    if (file?.id !== fileId || file.state !== 'READY') return;
    this.withFile({ ...file, state: 'DELETED' });
    this.emit('file-deleted', {}, ctx);
  }

  /** Leaves one ticket out of the erasure, never all of them at once. */
  keep(ticketId: string, reason: KeepReason, ctx: DomainContext): Result<void, ErasurePlanRefusal> {
    const plan = this.planToChange();
    if (plan.isErr()) return plan;
    const { kept } = plan.unwrap();
    const before = kept.find((ticket) => ticket.ticketId === ticketId);
    if (before?.reason === reason) return Ok(undefined);
    const now = { ticketId, reason, at: ctx.now, by: agentOf(ctx) };
    this.state = { ...this.state, erasure: { ...plan.unwrap(), kept: before === undefined ? [...kept, now] : kept.map((ticket) => (ticket === before ? now : ticket)) } };
    this.emit('ticket-kept', { ticketId, reason }, ctx);
    return Ok(undefined);
  }

  stopKeeping(ticketId: string, ctx: DomainContext): Result<void, ErasurePlanRefusal> {
    const plan = this.planToChange();
    if (plan.isErr()) return plan;
    const kept = plan.unwrap().kept.filter((ticket) => ticket.ticketId !== ticketId);
    if (kept.length === plan.unwrap().kept.length) return Ok(undefined);
    this.state = { ...this.state, erasure: { ...plan.unwrap(), kept } };
    this.emit('ticket-not-kept', { ticketId }, ctx);
    return Ok(undefined);
  }

  /** A message of somebody else that names the person is erased too. */
  eraseText(textId: string, ctx: DomainContext): Result<void, ErasurePlanRefusal> {
    const plan = this.planToChange();
    if (plan.isErr()) return plan;
    const { texts } = plan.unwrap();
    if (texts.includes(textId)) return Ok(undefined);
    this.state = { ...this.state, erasure: { ...plan.unwrap(), texts: [...texts, textId] } };
    this.emit('text-chosen', { textId }, ctx);
    return Ok(undefined);
  }

  leaveText(textId: string, ctx: DomainContext): Result<void, ErasurePlanRefusal> {
    const plan = this.planToChange();
    if (plan.isErr()) return plan;
    const { texts } = plan.unwrap();
    if (!texts.includes(textId)) return Ok(undefined);
    this.state = { ...this.state, erasure: { ...plan.unwrap(), texts: texts.filter((text) => text !== textId) } };
    this.emit('text-not-chosen', { textId }, ctx);
    return Ok(undefined);
  }

  /** ADR-0191 §4: `typed` is the number of the request, written by hand. It starts a day later, and until then it may be cancelled. */
  confirmErasure(typed: string, ctx: DomainContext, issues: IssueEnding = 'EMPTY'): Result<void, ErasurePlanRefusal | InvalidPersonalDataRequestError | PersonalDataPersonNotMarkedError | PersonalDataIdentityNotCheckedError> {
    const plan = this.planToChange();
    if (plan.isErr()) return plan;
    if (this.state.identityCheck === null) return Err(new PersonalDataIdentityNotCheckedError());
    if (plan.unwrap().contactIds.length + plan.unwrap().addresses.length === 0) return Err(new PersonalDataPersonNotMarkedError());
    if (typed.trim().toUpperCase() !== this.number) return Err(new InvalidPersonalDataRequestError('number'));
    const startsAt = new Date(ctx.now.getTime() + ERASURE_DELAY_MS);
    this.state = { ...this.state, run: { confirmedAt: ctx.now, confirmedBy: agentOf(ctx), startsAt, startedAt: null, finishedAt: null, reach: null, counts: null, steps: NOT_TRIED, issues, external: [] } };
    this.emit('erasure-confirmed', { startsAt: startsAt.toISOString() }, ctx);
    return Ok(undefined);
  }

  cancelErasure(ctx: DomainContext): Result<void, PersonalDataErasureStartedError> {
    if (this.hasStarted) return Err(new PersonalDataErasureStartedError());
    if (this.state.run === null) return Ok(undefined);
    this.state = { ...this.state, run: null };
    this.emit('erasure-cancelled', {}, ctx);
    return Ok(undefined);
  }

  /** Its time came with a ticket of the person open again: nothing was erased, and somebody has to confirm it again. */
  blockErasure(ctx: DomainContext): void {
    if (this.state.run === null || this.hasStarted) throw new Error('Only an erasure that waits for its time is blocked');
    this.state = { ...this.state, run: null };
    this.emit('erasure-blocked', {}, ctx);
  }

  /** From here on there is no way back. `reach`: everything it goes over; `external`: where that is copied, which nobody could find afterwards. */
  startErasure(reach: ErasureReach, external: readonly ExternalCopies[], ctx: DomainContext): void {
    const { run } = this.state;
    if (run === null || this.hasStarted || ctx.now < run.startsAt) throw new Error('The time of this erasure did not come');
    this.state = { ...this.state, run: { ...run, startedAt: ctx.now, reach, counts: countsOf(reach), external: externalWith([], external) } };
    this.emit('erasure-started', { ...countsOf(reach) }, ctx);
  }

  /** What is found now is added to what it goes over; when there is more, every context goes again. */
  widenErasure(found: ErasureReach, external: readonly ExternalCopies[], ctx: DomainContext): void {
    const { run, reach } = this.running();
    const next = widened(reach, found);
    if (sameReach(reach, next)) return;
    this.state = { ...this.state, run: { ...run, reach: next, counts: countsOf(next), steps: NOT_TRIED, external: externalWith(run.external, external) } };
    this.emit('erasure-widened', { ...countsOf(next) }, ctx);
  }

  /** The contexts that are not done, in the order they go. */
  contextsToErase(): readonly ErasingContext[] {
    return this.running().run.steps.filter(({ state }) => state !== 'DONE').map(({ context }) => context);
  }

  completeStep(context: ErasingContext, ctx: DomainContext): void {
    if (this.running().run.steps.some((step) => step.context === context && step.state === 'DONE')) return;
    this.replaceStep({ context, state: 'DONE', at: ctx.now, remaining: 0 });
    this.emit('erasure-step-done', { context }, ctx);
  }

  /** `remaining`: what it still found of the person, `null` when it broke. */
  failStep(context: ErasingContext, remaining: number | null, ctx: DomainContext): void {
    this.replaceStep({ context, state: 'FAILED', at: ctx.now, remaining });
    this.emit('erasure-step-failed', { context, remaining }, ctx);
  }

  /** Whoever asks for it schedules it: here it is only written down who did. */
  retryErasure(ctx: DomainContext): Result<void, PersonalDataErasureNotStoppedError> {
    const { run } = this.state;
    if (run === null || run.finishedAt !== null || ctx.now < run.startsAt) return Err(new PersonalDataErasureNotStoppedError());
    this.emit('erasure-retried', {}, ctx);
    return Ok(undefined);
  }

  /** Every context is done and the person was looked for again. The request stays open: the officer still has to tell them. */
  finishErasure(ctx: DomainContext): void {
    const { run } = this.running();
    if (run.finishedAt !== null) return;
    if (this.contextsToErase().length > 0) throw new Error('An erasure with a context left does not finish');
    this.state = { ...this.state, run: { ...run, finishedAt: ctx.now } };
    this.emit('erasure-finished', {}, ctx);
  }

  /** Tasuke Desk removed these copies there (ADR-0191 §7). It settles nothing while there is another, which is for a person, nor what somebody settled before. */
  externalRemoved(destination: ExternalDestination, removed: ReadonlySet<string>, ctx: DomainContext): void {
    const found = this.state.run?.external.find((one) => one.destination === destination);
    if (this.isClosed || found === undefined || found.doneAt !== null || found.copies.some(({ id }) => !removed.has(id))) return;
    this.settle(destination, ctx.now, null, ctx);
  }

  /** What stopped there is tried again. Whoever asks for it schedules it: here it is only written down who did. */
  retryExternal(destination: ExternalDestination, ctx: DomainContext): Result<void, ExternalRefusal> {
    const before = this.externalToChange(destination);
    if (before.isErr()) return before;
    if (before.unwrap().doneAt === null) this.emit('external-copies-retried', { destination }, ctx);
    return Ok(undefined);
  }

  /** Somebody says that they erased what is copied there (ADR-0191 §7): Tasuke Desk does not see it. */
  externalErased(destination: ExternalDestination, ctx: DomainContext): Result<void, ExternalRefusal> {
    return this.settleExternal(destination, true, ctx);
  }

  /** It was a mistake: it is still there. */
  externalPending(destination: ExternalDestination, ctx: DomainContext): Result<void, ExternalRefusal> {
    return this.settleExternal(destination, false, ctx);
  }

  /** It was attended and the person has their answer. An erasure has to be carried out first, here and wherever there is a copy, and a freeze too. */
  answer(ctx: DomainContext): Result<void, AnswerRefusal> {
    if (this.isClosed) return Err(new PersonalDataRequestClosedError());
    if (this.state.kind === 'ERASURE' && this.state.run?.finishedAt == null) return Err(new PersonalDataErasureNotDoneError());
    if (this.state.freeze !== null && !this.isFrozen) return Err(new PersonalDataFreezeNotDoneError());
    if (this.state.run?.external.some(({ doneAt }) => doneAt === null) === true) return Err(new PersonalDataExternalCopiesPendingError());
    if (this.state.identityCheck === null) return Err(new PersonalDataIdentityNotCheckedError());
    this.close('ANSWERED', null, ctx);
    this.emit('answered', {}, ctx);
    return Ok(undefined);
  }

  /** An erasure that was confirmed is cancelled first; one that started, or data that are frozen, are not rejected any more. */
  reject(reason: RejectionReason, ctx: DomainContext): Result<void, RejectRefusal> {
    if (this.isClosed) return Err(new PersonalDataRequestClosedError());
    if (this.isFrozen) return Err(new PersonalDataFrozenError());
    if (this.state.run !== null) return Err(this.hasStarted ? new PersonalDataErasureStartedError() : new PersonalDataErasureConfirmedError());
    this.close('REJECTED', reason, ctx);
    this.emit('rejected', { reason }, ctx);
    return Ok(undefined);
  }

  toSnapshot(): PersonalDataRequestSnapshot {
    return { ...this.state, version: this.version };
  }

  get hasChanges(): boolean {
    return this.peekEvents().length > 0;
  }

  private get isFrozen(): boolean {
    return this.state.freeze !== null && this.state.freeze.done !== null;
  }

  private get hasStarted(): boolean {
    return this.state.run !== null && this.state.run.startedAt !== null;
  }

  /** Asked of an erasure that did not start, or whose request closed, it is a bug of the caller. */
  private running(): { readonly run: ErasureRun; readonly reach: ErasureReach } {
    const { run } = this.state;
    if (run === null || run.reach === null) throw new Error('The erasure is not under way');
    return { run, reach: run.reach };
  }

  private preparing(fileId: string): DataFile | undefined {
    const file = this.state.disclosure?.file;
    return file?.state === 'PREPARING' && file.id === fileId ? file : undefined;
  }

  private withFile(file: DataFile): void {
    if (this.state.disclosure !== null) this.state = { ...this.state, disclosure: { ...this.state.disclosure, file } };
  }

  /** A file prepared before says something else from now on: nobody may give it. */
  private disclose(change: Partial<Omit<Disclosure, 'file'>>, ctx: DomainContext): void {
    const { disclosure } = this.state;
    if (disclosure === null) return;
    this.state = { ...this.state, disclosure: { ...disclosure, ...change, file: null } };
    if (storedFileOf(disclosure) !== null) this.emit('file-deleted', {}, ctx);
  }

  private externalToChange(destination: ExternalDestination): Result<ExternalErasure, ExternalRefusal> {
    const { erasure, run } = this.state;
    if (erasure === null) return Err(new PersonalDataRequestNotErasureError());
    if (this.isClosed) return Err(new PersonalDataRequestClosedError());
    const found = run?.external.find((one) => one.destination === destination);
    return found === undefined ? Err(new InvalidPersonalDataRequestError('destination')) : Ok(found);
  }

  private settleExternal(destination: ExternalDestination, done: boolean, ctx: DomainContext): Result<void, ExternalRefusal> {
    const before = this.externalToChange(destination);
    if (before.isErr()) return before;
    if ((before.unwrap().doneAt !== null) !== done) this.settle(destination, done ? ctx.now : null, done ? agentOf(ctx) : null, ctx);
    return Ok(undefined);
  }

  private settle(destination: ExternalDestination, doneAt: Date | null, doneBy: string | null, ctx: DomainContext): void {
    const { run } = this.state;
    if (run === null) return;
    this.state = { ...this.state, run: { ...run, external: run.external.map((one) => (one.destination === destination ? { ...one, doneAt, doneBy } : one)) } };
    this.emit(doneAt === null ? 'external-copies-pending' : 'external-copies-erased', { destination }, ctx);
  }

  private replaceStep(step: ErasureStep): void {
    const { run } = this.running();
    this.state = { ...this.state, run: { ...run, steps: run.steps.map((before) => (before.context === step.context ? step : before)) } };
  }

  /** ADR-0191 §8: what stays is the proof of what was done, without who they were: not the name, nor an address, nor their contacts, nor which tickets. */
  private close(result: RequestOutcome['result'], reason: RejectionReason | null, ctx: DomainContext): void {
    const erasure = this.state.erasure === null ? null : { ...NOBODY_MARKED, kept: this.state.erasure.kept };
    const run = this.state.run === null ? null : { ...this.state.run, reach: null, external: this.state.run.external.map((one) => ({ ...one, copies: [] })) };
    const file = this.state.disclosure?.file ?? null;
    const disclosure = this.state.disclosure === null ? null : { ...NOTHING_DISCLOSED, file: file === null ? null : { ...file, state: 'DELETED' as const } };
    const freeze = this.state.freeze === null ? null : { ...NOTHING_FROZEN, done: this.state.freeze.done };
    const correction = this.state.correction === null ? null : { ...NOTHING_CORRECTED, done: this.state.correction.done };
    this.state = { ...this.state, person: null, erasure, run, disclosure, freeze, correction, outcome: { result, reason, at: ctx.now, by: agentOf(ctx) } };
  }

  private emit(what: RequestFact, payload: Record<string, unknown>, ctx: DomainContext): void {
    this.record(eventOf(`privacy.request-${what}`, { type: 'PersonalDataRequest', id: this.id, productId: null }, { requestId: this.id, ...payload }, ctx));
  }
}
