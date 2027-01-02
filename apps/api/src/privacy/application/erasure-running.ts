import type { AppLogger } from '../../shared/application/app-logger.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContext } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { TenantId } from '../../shared/kernel/tenant-id.js';
import { ERASING_CONTEXTS } from '../domain/erasure-run.js';
import type { ErasingContext, ErasureReach, ErasureRun } from '../domain/erasure-run.js';
import type { ExternalDestination, IssueEnding } from '../domain/external-erasure.js';
import type { ErasurePlanRefusal, PersonalDataRequest } from '../domain/personal-data-request.js';
import { PersonalDataErasureBlockedError, PersonalDataExternalCopiesPendingError } from '../domain/privacy.errors.js';
import type {
  InvalidPersonalDataRequestError,
  PersonalDataErasureNotStoppedError,
  PersonalDataErasureStartedError,
  PersonalDataIdentityNotCheckedError,
  PersonalDataPersonNotMarkedError,
  PersonalDataRequestClosedError,
  PersonalDataRequestNotErasureError,
} from '../domain/privacy.errors.js';
import type { ErasurePlanningDeps } from './erasure-planning.js';
import { erasureScopeOf } from './erasure-scope.js';
import type { ErasureScope } from './erasure-scope.js';
import { findCopies, NO_COPIES, startRemovals } from './external-copies-removing.js';
import type { CopiesFound } from './external-copies-removing.js';
import { loadRequest } from './load-request.js';
import { changeRequest } from './personal-data-request-writing.js';
import type { PersonalDataRequestWritingDeps, RequestCommand, RequestRefusal } from './personal-data-request-writing.js';
import type { ErasureRegister } from './ports/erasure-register.js';
import type { TicketReference } from './ports/person-tickets.js';
import type { ErasureTarget, PersonalDataHolders } from './ports/personal-data-holder.js';
import type { PrivacyOfficers } from './ports/privacy-officers.js';
import type { ErasureNotice, PrivacyNotifier } from './ports/privacy.notifier.js';

/** The scheduled task that carries out one erasure (ADR-0191 §4). */
export const ERASE_PERSON_TASK = 'privacy.erase-person';
const taskOf = (requestId: string, startsAt: Date) => {
  const payload = { requestId, startsAt: startsAt.toISOString() };
  return { type: ERASE_PERSON_TASK, payload, dedupeKey: `${ERASE_PERSON_TASK}:${requestId}:${payload.startsAt}` };
};

/** The officer may change the request while it is erased: the result of a step is written over what they left. */
const WRITE_TRIES = 5;

export interface ErasureRunningDeps extends ErasurePlanningDeps {
  readonly holders: PersonalDataHolders;
  readonly register: Pick<ErasureRegister, 'note'>;
  readonly officers: PrivacyOfficers;
  readonly notifier: PrivacyNotifier;
  readonly logger: AppLogger;
}

type ConfirmRefusal = RequestRefusal | ErasurePlanRefusal | InvalidPersonalDataRequestError | PersonalDataErasureBlockedError | PersonalDataPersonNotMarkedError | PersonalDataIdentityNotCheckedError;

/** ADR-0191 §4: the officer types the number of the request, and the erasure starts a day later. An open ticket of the person does not let it, kept or not. */
export class ConfirmErasure {
  constructor(private readonly deps: ErasurePlanningDeps) {}

  async execute(command: RequestCommand & { readonly number: string; readonly issues?: IssueEnding | undefined }): Promise<Result<void, ConfirmRefusal>> {
    const loaded = await loadRequest(this.deps, command);
    if (loaded.isErr()) return loaded;
    const plan = loaded.unwrap().planToChange();
    if (plan.isErr()) return plan;
    const tickets = await this.deps.personTickets.openedBy(plan.unwrap().contactIds);
    if (tickets.some(({ open }) => open)) return Err(new PersonalDataErasureBlockedError());
    return changeRequest(this.deps, command, async (request, ctx): Promise<Result<void, ConfirmRefusal>> => {
      const confirmed = request.confirmErasure(command.number, ctx, command.issues);
      const { run } = request.toSnapshot();
      if (confirmed.isErr() || run === null) return confirmed;
      await this.deps.scheduler.schedule({ ...taskOf(request.id, run.startsAt), runAt: run.startsAt });
      return confirmed;
    });
  }
}

export class CancelErasure {
  constructor(private readonly deps: ErasurePlanningDeps) {}

  execute(command: RequestCommand): Promise<Result<void, RequestRefusal | PersonalDataErasureStartedError>> {
    return changeRequest(this.deps, command, async (request, ctx) => {
      const { run } = request.toSnapshot();
      const cancelled = request.cancelErasure(ctx);
      // One that is already running finds that nobody confirms it any more.
      if (cancelled.isOk() && run !== null) await this.deps.scheduler.cancelByKey(taskOf(request.id, run.startsAt).dedupeKey);
      return cancelled;
    });
  }
}

/** Tries again, now, an erasure that stopped. One that is already waiting or running is not doubled. */
export class RetryErasure {
  constructor(private readonly deps: ErasurePlanningDeps) {}

  execute(command: RequestCommand): Promise<Result<void, RequestRefusal | PersonalDataErasureNotStoppedError>> {
    return changeRequest(this.deps, command, async (request, ctx) => {
      const { run } = request.toSnapshot();
      const retried = request.retryErasure(ctx);
      if (retried.isOk() && run !== null) await this.deps.scheduler.schedule({ ...taskOf(request.id, run.startsAt), runAt: ctx.now });
      return retried;
    });
  }
}

type SettleRefusal = RequestRefusal | InvalidPersonalDataRequestError | PersonalDataExternalCopiesPendingError | PersonalDataRequestClosedError | PersonalDataRequestNotErasureError;

/**
 * ADR-0191 §7: the officer erased, there, what is for a person in one destination; `erased: false` takes it back. Not while Tasuke Desk still has to remove another: saying it would
 * settle that one too, and nobody would remove it. What was written down goes: nothing says any more which tickets were of one person.
 */
export class SettleExternalCopies {
  constructor(private readonly deps: Omit<PersonalDataRequestWritingDeps, 'tickets'> & Pick<ErasurePlanningDeps, 'removals'>) {}

  execute(command: RequestCommand & { readonly destination: ExternalDestination; readonly erased: boolean }): Promise<Result<void, SettleRefusal>> {
    const { destination, erased } = command;
    return changeRequest<SettleRefusal>(this.deps, command, async (request, ctx) => {
      if (!erased) return request.externalPending(destination, ctx);
      const settled = request.externalErased(destination, ctx);
      if (settled.isErr()) return settled;
      const ofIt = (await this.deps.removals.ofRequests([request.id])).filter((one) => one.destination === destination);
      if (ofIt.some(({ state }) => state === 'PENDING')) return Err(new PersonalDataExternalCopiesPendingError());
      await this.deps.removals.forget(ofIt.map(({ id }) => id));
      return settled;
    });
  }
}

/** What a log line may say of a failure: its message could name the person. */
const nameOf = (failure: unknown): string => (failure instanceof Error ? failure.name : 'unknown');

/** A context answered that it still has something of the person. Its message says which and how much, never of whom. */
export class ErasureIncompleteError extends Error {
  constructor(context: ErasingContext, remaining: number) {
    super(`${context} still holds ${remaining} documents of the person`);
    this.name = 'ErasureIncompleteError';
  }
}

export interface RunErasureCommand {
  readonly tenantId: TenantId;
  /** Whoever is told is told once by each task. */
  readonly taskId: string;
  readonly requestId: string;
  /** The start the task was planned for: one that was cancelled and confirmed again has another. */
  readonly startsAt: Date;
  /** When it fails, nobody tries again by itself. */
  readonly lastAttempt: boolean;
}

/**
 * Carries out an erasure whose time came (ADR-0191 §4): what it reaches is written down before anything is erased, each context erases and is asked whether something is left, and
 * at the end every one of them looks for the person again. It is not one transaction, because there are files: each step may be repeated, and its result is kept. It throws when
 * something is left, so that the scheduler tries again from there.
 */
export class RunErasure {
  constructor(private readonly deps: ErasureRunningDeps) {}

  async execute(command: RunErasureCommand): Promise<void> {
    const actor: ActorRef = { type: 'SYSTEM', tenantId: command.tenantId, reason: 'personal-data-erasure' };
    try {
      const target = await this.begin(command, actor);
      if (target === undefined) return;
      await this.note(command, target);
      await this.carryOut(command, actor, target);
    } catch (error) {
      // Why it stopped is what has to be known: not that the notice did not go out either. The reminders of the request keep coming until it is answered.
      if (command.lastAttempt) await this.tell(command, 'STOPPED').catch((failure: unknown) => this.deps.logger.error('erasure_notice_not_sent', { requestId: command.requestId, reason: nameOf(failure) }));
      throw error;
    }
  }

  /**
   * What there is to erase now; `undefined` when there is nothing to do: it was cancelled, it is finished, or a ticket was opened again before it started. One opened after that
   * stops it: nobody erases a ticket that is being attended, and the officers have to know that there is one more.
   */
  private async begin(command: RunErasureCommand, actor: ActorRef): Promise<ErasureTarget | undefined> {
    for (let tries = 1; ; tries += 1) {
      const request = await this.due(command);
      if (request === undefined) return undefined;
      const { erasure, person, run } = request.toSnapshot();
      if (erasure === null || run === null) return undefined;
      const plan = run.reach === null ? erasure : { ...erasure, addresses: run.reach.addresses }; // the contact and its address may be gone already
      const scope = await erasureScopeOf(this.deps, plan, person?.name ?? null);
      const ctx = this.deps.contexts.create({ actor });
      const found: ErasureReach = {
        contactIds: erasure.contactIds,
        addresses: scope.addresses,
        erased: scope.erased.map(({ id }) => id),
        inCopy: scope.inCopy.map(({ id }) => id),
        texts: scope.mentions.filter(({ erased }) => erased).map(({ textId }) => textId),
      };
      const open = scope.tickets.filter((ticket) => ticket.open).length;
      if (run.startedAt !== null && open > 0) return this.incomplete(command, actor, 'ticketing', open);
      const blocked = open > 0;
      const copies = blocked ? NO_COPIES : await this.copiesOf(request.id, scope, found, run, ctx);
      if (blocked) request.blockErasure(ctx);
      else if (run.startedAt === null) request.startErasure(found, copies.found, ctx);
      else request.widenErasure(found, copies.found, ctx);
      const saved = await this.save(command, request, blocked ? 'BLOCKED' : undefined, () => this.deps.removals.add(copies.removals));
      if (saved.isOk()) {
        const reach = request.toSnapshot().run?.reach ?? null;
        return blocked || reach === null ? undefined : { ...reach, kept: erasure.kept.map(({ ticketId }) => ticketId), at: run.startedAt ?? ctx.now };
      }
      if (tries >= WRITE_TRIES) throw saved.unwrapErr();
    }
  }

  /** Where the tickets it reaches for the first time are copied outside: what each integration knows of them goes away with them. */
  private async copiesOf(requestId: string, { erased, inCopy }: ErasureScope, { contactIds, texts }: ErasureReach, { reach, issues }: ErasureRun, ctx: DomainContext): Promise<CopiesFound> {
    const before = new Set([...(reach?.erased ?? []), ...(reach?.inCopy ?? [])]);
    const first = (tickets: readonly TicketReference[]) => tickets.filter(({ id }) => !before.has(id));
    const others = first(inCopy);
    const going = await this.deps.personTickets.textsToErase(others.map(({ id }) => id), contactIds, texts);
    const somebodyElses = others.map((ticket) => ({ ...ticket, ...(going.get(ticket.id) ?? { messageIds: [], describes: false }) }));
    return findCopies(this.deps.external, { requestId, tickets: first(erased), somebodyElses, deleteIssue: issues === 'DELETE' }, ctx);
  }

  /** Before anything is erased, and again each time: without it, a restored backup would bring the person back and nobody would know (ADR-0191 §8). */
  private async note({ requestId }: RunErasureCommand, { contactIds, addresses, erased, inCopy, kept, texts, at }: ErasureTarget): Promise<void> {
    const traces = await this.deps.personTickets.tracesOf({ contactIds, erased, inCopy });
    await this.deps.register.note({ requestId, contactIds, addresses, erased, inCopy, kept, texts, at, traces });
  }

  private async carryOut(command: RunErasureCommand, actor: ActorRef, target: ErasureTarget): Promise<void> {
    const write = (change: (request: PersonalDataRequest, ctx: DomainContext) => void, outcome?: ErasureNotice['outcome']) => this.write(command, actor, change, outcome);
    const pending = (await this.due(command))?.contextsToErase() ?? [];
    for (const context of pending) {
      const holder = this.deps.holders.of(context);
      let left: number;
      try {
        await holder.erase(target);
        left = await holder.remaining(target);
      } catch (error) {
        await write((request, ctx) => request.failStep(context, null, ctx)).catch((failure: unknown) =>
          this.deps.logger.error('erasure_step_not_written', { requestId: command.requestId, context, reason: nameOf(failure) }),
        );
        throw error;
      }
      if (left > 0) return this.incomplete(command, actor, context, left);
      await write((request, ctx) => request.completeStep(context, ctx));
    }
    for (const context of ERASING_CONTEXTS) {
      const left = await this.deps.holders.of(context).remaining(target);
      if (left > 0) return this.incomplete(command, actor, context, left);
    }
    // Nothing is removed outside before: whoever looks for what went wrong here still has it there, and no ticket that is in use loses its copies.
    await this.write(command, actor, (request, ctx) => request.finishErasure(ctx), 'FINISHED', async (now) =>
      startRemovals(this.deps, await this.deps.removals.ofRequests([command.requestId]), now),
    );
  }

  private async incomplete(command: RunErasureCommand, actor: ActorRef, context: ErasingContext, left: number): Promise<never> {
    await this.write(command, actor, (request, ctx) => request.failStep(context, left, ctx));
    throw new ErasureIncompleteError(context, left);
  }

  /** The request while this task is still the one that erases it. */
  private async due({ requestId, startsAt }: RunErasureCommand): Promise<PersonalDataRequest | undefined> {
    const found = await this.deps.requests.findById(requestId);
    if (found.isNone()) return undefined;
    const request = found.unwrap();
    const { run } = request.toSnapshot();
    return request.isClosed || run === null || run.finishedAt !== null || run.startsAt.getTime() !== startsAt.getTime() ? undefined : request;
  }

  /** Another run of the same task may have finished meanwhile: then there is nothing to write. */
  private async write(
    command: RunErasureCommand,
    actor: ActorRef,
    change: (request: PersonalDataRequest, ctx: DomainContext) => void,
    outcome?: ErasureNotice['outcome'],
    withIt?: (now: Date) => Promise<void>,
  ): Promise<void> {
    for (let tries = 1; ; tries += 1) {
      const request = await this.due(command);
      if (request === undefined) return;
      const ctx = this.deps.contexts.create({ actor });
      change(request, ctx);
      const saved = await this.save(command, request, outcome, withIt === undefined ? undefined : () => withIt(ctx.now));
      if (saved.isOk()) return;
      if (tries >= WRITE_TRIES) throw saved.unwrapErr();
    }
  }

  /** The change, what goes `withIt` and the notice of it, together or not at all. */
  private save(command: RunErasureCommand, request: PersonalDataRequest, outcome?: ErasureNotice['outcome'], withIt?: () => Promise<void>): Promise<Result<void, ConcurrencyError>> {
    if (!request.hasChanges) return Promise.resolve(Ok(undefined));
    return this.deps.unitOfWork.run(async () => {
      const saved = await this.deps.requests.save(request);
      if (saved.isOk()) await withIt?.();
      if (saved.isOk() && outcome !== undefined) await this.tell(command, outcome, request.number);
      return saved;
    });
  }

  private async tell({ tenantId, taskId, requestId }: RunErasureCommand, outcome: ErasureNotice['outcome'], known?: string): Promise<void> {
    const number = known ?? (await this.deps.requests.findById(requestId)).map((request) => request.number).unwrapOr('');
    await this.deps.notifier.tellErasure({ tenantId, taskId, requestId, number, outcome, recipientIds: await this.deps.officers.officerIds() });
  }
}
