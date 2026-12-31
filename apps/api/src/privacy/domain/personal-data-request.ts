import { AggregateRoot } from '../../shared/kernel/aggregate-root.js';
import type { DomainContext } from '../../shared/kernel/domain-context.js';
import { eventOf } from '../../shared/kernel/event-factory.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { characterCount } from '../../shared/kernel/text.js';
import { answerDayOf, dayOf, extendedDayOf, isRequestDay } from './deadline.js';
import type { RequestDay } from './deadline.js';
import { addressOf, marksOf, NOBODY_MARKED, sameMarks } from './erasure-plan.js';
import type { ErasurePlan, KeepReason, PersonMarks } from './erasure-plan.js';
import {
  InvalidPersonalDataRequestError,
  PersonalDataErasureNotDoneError,
  PersonalDataIdentityNotCheckedError,
  PersonalDataRequestClosedError,
  PersonalDataRequestNotErasureError,
  PersonalDataRequestNotExtendableError,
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

export type ErasurePlanRefusal = PersonalDataRequestClosedError | PersonalDataRequestNotErasureError;
type RequestFact = 'opened' | 'identity-checked' | 'extended' | 'person-marked' | 'ticket-kept' | 'ticket-not-kept' | 'text-chosen' | 'text-not-chosen' | 'answered' | 'rejected';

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

  /** The plan of an erasure that may still change. */
  planToChange(): Result<ErasurePlan, ErasurePlanRefusal> {
    if (this.state.erasure === null) return Err(new PersonalDataRequestNotErasureError());
    return this.isClosed ? Err(new PersonalDataRequestClosedError()) : Ok(this.state.erasure);
  }

  /** Who the person is among our contacts, and the addresses of theirs that are only in copy: what was marked before is replaced. */
  mark(marks: PersonMarks, ctx: DomainContext): Result<void, InvalidPersonalDataRequestError | ErasurePlanRefusal> {
    const plan = this.planToChange();
    if (plan.isErr()) return plan;
    const next = marksOf(marks);
    if (next.isErr()) return next;
    const { contactIds, addresses } = next.unwrap();
    if (sameMarks(plan.unwrap(), next.unwrap())) return Ok(undefined);
    this.state = { ...this.state, erasure: { ...plan.unwrap(), contactIds, addresses } };
    this.emit('person-marked', { contacts: contactIds.length, addresses: addresses.length }, ctx);
    return Ok(undefined);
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
  eraseText(messageId: string, ctx: DomainContext): Result<void, ErasurePlanRefusal> {
    const plan = this.planToChange();
    if (plan.isErr()) return plan;
    const { texts } = plan.unwrap();
    if (texts.includes(messageId)) return Ok(undefined);
    this.state = { ...this.state, erasure: { ...plan.unwrap(), texts: [...texts, messageId] } };
    this.emit('text-chosen', { messageId }, ctx);
    return Ok(undefined);
  }

  leaveText(messageId: string, ctx: DomainContext): Result<void, ErasurePlanRefusal> {
    const plan = this.planToChange();
    if (plan.isErr()) return plan;
    const { texts } = plan.unwrap();
    if (!texts.includes(messageId)) return Ok(undefined);
    this.state = { ...this.state, erasure: { ...plan.unwrap(), texts: texts.filter((text) => text !== messageId) } };
    this.emit('text-not-chosen', { messageId }, ctx);
    return Ok(undefined);
  }

  /** It was attended by hand and the person has their answer. An erasure ends by itself, once it is done. */
  answer(ctx: DomainContext): Result<void, PersonalDataRequestClosedError | PersonalDataIdentityNotCheckedError | PersonalDataErasureNotDoneError> {
    if (this.isClosed) return Err(new PersonalDataRequestClosedError());
    if (this.state.kind === 'ERASURE') return Err(new PersonalDataErasureNotDoneError());
    if (this.state.identityCheck === null) return Err(new PersonalDataIdentityNotCheckedError());
    this.close('ANSWERED', null, ctx);
    this.emit('answered', {}, ctx);
    return Ok(undefined);
  }

  reject(reason: RejectionReason, ctx: DomainContext): Result<void, PersonalDataRequestClosedError> {
    if (this.isClosed) return Err(new PersonalDataRequestClosedError());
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

  /** ADR-0191 §8: what stays is the proof of what was done, without who they were: not the name, nor an address, nor their contacts. */
  private close(result: RequestOutcome['result'], reason: RejectionReason | null, ctx: DomainContext): void {
    const erasure = this.state.erasure === null ? null : { ...NOBODY_MARKED, kept: this.state.erasure.kept };
    this.state = { ...this.state, person: null, erasure, outcome: { result, reason, at: ctx.now, by: agentOf(ctx) } };
  }

  private emit(what: RequestFact, payload: Record<string, unknown>, ctx: DomainContext): void {
    this.record(eventOf(`privacy.request-${what}`, { type: 'PersonalDataRequest', id: this.id, productId: null }, { requestId: this.id, ...payload }, ctx));
  }
}
