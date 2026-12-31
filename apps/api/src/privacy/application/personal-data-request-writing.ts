import type { Scheduler } from '../../shared/application/scheduler.js';
import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContext, DomainContextFactory } from '../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { PersonalDataRequest } from '../domain/personal-data-request.js';
import type { ExtensionReason, IdentityCheck, RejectionReason, RequestKind, RequestTicket } from '../domain/personal-data-request.js';
import type { PersonalDataRequestRepository } from '../domain/personal-data-request.repository.js';
import { InvalidPersonalDataRequestError, PersonalDataRequestNotFoundError } from '../domain/privacy.errors.js';
import type {
  PersonalDataErasureNotDoneError,
  PersonalDataIdentityNotCheckedError,
  PersonalDataNotAllowedError,
  PersonalDataRequestClosedError,
  PersonalDataRequestNotExtendableError,
} from '../domain/privacy.errors.js';
import type { RequestTicketDirectory } from './ports/request-ticket.directory.js';
import type { PrivacyPolicy } from './privacy.policy.js';
import { planReminders } from './request-reminders.js';

/** Two officers who open one at the same time get the same number: whoever comes second takes the next. */
const NUMBER_TRIES = 5;

export interface PersonalDataRequestWritingDeps {
  readonly requests: PersonalDataRequestRepository;
  readonly tickets: RequestTicketDirectory;
  readonly policy: PrivacyPolicy;
  readonly unitOfWork: UnitOfWork;
  readonly contexts: DomainContextFactory;
  readonly scheduler: Pick<Scheduler, 'schedule'>;
}

interface Command {
  readonly actor: ActorRef;
  readonly correlationId?: string | undefined;
}
type RequestCommand = Command & { readonly requestId: string };
type Refusal = PersonalDataNotAllowedError | PersonalDataRequestNotFoundError | ConcurrencyError;

export interface OpenPersonalDataRequestCommand extends Command {
  readonly kind: RequestKind;
  readonly name?: string | undefined;
  readonly email: string;
  readonly askedOn: string;
  /** Left out when nobody checked it yet. */
  readonly identityCheck?: IdentityCheck | undefined;
  /** `IBU-1042`: the ticket it came in, if it did. */
  readonly ticketNumber?: string | undefined;
}

export interface OpenedPersonalDataRequest {
  readonly requestId: string;
  readonly number: string;
}

/** ADR-0191 §1: somebody asked about their data, and the officer writes it down. */
export class OpenPersonalDataRequest {
  constructor(private readonly deps: PersonalDataRequestWritingDeps) {}

  async execute(command: OpenPersonalDataRequestCommand): Promise<Result<OpenedPersonalDataRequest, PersonalDataNotAllowedError | InvalidPersonalDataRequestError | ConcurrencyError>> {
    const { contexts, policy, requests, scheduler, unitOfWork } = this.deps;
    const { actor, kind, askedOn } = command;
    const allowed = policy.mayAttend(actor);
    if (allowed.isErr()) return allowed;
    const ticket = await this.ticketOf(command.ticketNumber);
    if (ticket.isErr()) return ticket;
    const ctx = contexts.create({ actor, correlationId: command.correlationId });
    const person = { name: command.name ?? null, email: command.email };
    const attempt = () =>
      unitOfWork.run(async (): Promise<Result<OpenedPersonalDataRequest, InvalidPersonalDataRequestError | ConcurrencyError>> => {
        const sequence = await requests.nextSequence();
        const opened = PersonalDataRequest.open({ sequence, kind, person, askedOn, identityCheck: command.identityCheck ?? null, ticket: ticket.unwrap() }, ctx);
        if (opened.isErr()) return opened;
        const saved = await requests.save(opened.unwrap());
        if (saved.isErr()) return saved;
        await planReminders(scheduler, opened.unwrap(), ctx.now);
        return Ok({ requestId: opened.unwrap().id, number: opened.unwrap().number });
      });
    let result = await attempt();
    for (let tries = 1; tries < NUMBER_TRIES && result.isErr() && result.unwrapErr() instanceof ConcurrencyError; tries += 1) result = await attempt();
    return result;
  }

  private async ticketOf(number: string | undefined): Promise<Result<RequestTicket | null, InvalidPersonalDataRequestError>> {
    const text = number?.trim().toUpperCase() ?? '';
    if (text === '') return Ok(null);
    const found = await this.deps.tickets.findByNumber(text);
    return found.isNone() ? Err(new InvalidPersonalDataRequestError('ticketNumber')) : Ok(found.unwrap());
  }
}

/** Policy first, store second: the request is loaded, decides, and is saved under its version only when it changed. */
async function change<E>(
  deps: PersonalDataRequestWritingDeps,
  { actor, requestId, correlationId }: RequestCommand,
  decide: (request: PersonalDataRequest, ctx: DomainContext) => Result<void, E>,
): Promise<Result<void, E | Refusal>> {
  const allowed = deps.policy.mayAttend(actor);
  if (allowed.isErr()) return allowed;
  const id = canonicalUuid(requestId);
  if (id === undefined) return Err(new PersonalDataRequestNotFoundError());
  const ctx = deps.contexts.create({ actor, correlationId });
  return deps.unitOfWork.run(async (): Promise<Result<void, E | Refusal>> => {
    const found = await deps.requests.findById(id);
    if (found.isNone()) return Err(new PersonalDataRequestNotFoundError());
    const request = found.unwrap();
    const { dueOn } = request;
    const decided = decide(request, ctx);
    if (decided.isErr() || !request.hasChanges) return decided;
    const saved = await deps.requests.save(request);
    if (saved.isOk() && request.dueOn !== dueOn) await planReminders(deps.scheduler, request, ctx.now);
    return saved;
  });
}

/** How the officer knew that it was them. It may be written down later than the request, and corrected while it is open. */
export class CheckRequesterIdentity {
  constructor(private readonly deps: PersonalDataRequestWritingDeps) {}

  execute(command: RequestCommand & { readonly identityCheck: IdentityCheck }): Promise<Result<void, Refusal | PersonalDataRequestClosedError>> {
    return change(this.deps, command, (request, ctx) => request.checkIdentity(command.identityCheck, ctx));
  }
}

/** Thirty days more, once. */
export class ExtendPersonalDataRequest {
  constructor(private readonly deps: PersonalDataRequestWritingDeps) {}

  execute(command: RequestCommand & { readonly reason: ExtensionReason }): Promise<Result<void, Refusal | PersonalDataRequestClosedError | PersonalDataRequestNotExtendableError>> {
    return change(this.deps, command, (request, ctx) => request.extend(command.reason, ctx));
  }
}

/** It was attended by hand. An erasure is not: it ends by itself, once it is done (ADR-0191 §4). */
export class AnswerPersonalDataRequest {
  constructor(private readonly deps: PersonalDataRequestWritingDeps) {}

  execute(command: RequestCommand): Promise<Result<void, Refusal | PersonalDataRequestClosedError | PersonalDataIdentityNotCheckedError | PersonalDataErasureNotDoneError>> {
    return change(this.deps, command, (request, ctx) => request.answer(ctx));
  }
}

/** With a reason from a closed list. The officer tells the person, and that they may complain to the authority. */
export class RejectPersonalDataRequest {
  constructor(private readonly deps: PersonalDataRequestWritingDeps) {}

  execute(command: RequestCommand & { readonly reason: RejectionReason }): Promise<Result<void, Refusal | PersonalDataRequestClosedError>> {
    return change(this.deps, command, (request, ctx) => request.reject(command.reason, ctx));
  }
}
