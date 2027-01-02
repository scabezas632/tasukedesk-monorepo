import type { AppLogger } from '../../shared/application/app-logger.js';
import type { EventRecorder } from '../../shared/application/event-recorder.js';
import type { Scheduler } from '../../shared/application/scheduler.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContext } from '../../shared/kernel/domain-context.js';
import { eventOf } from '../../shared/kernel/event-factory.js';
import { Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { TenantId } from '../../shared/kernel/tenant-id.js';
import type { ExternalCopies, ExternalCopy, ExternalDestination } from '../domain/external-erasure.js';
import type { ExternalRemoval, ExternalTrace, RemovalStop, StoppedCopies } from '../domain/external-removal.js';
import type { InvalidPersonalDataRequestError, PersonalDataNotAllowedError, PersonalDataRequestClosedError, PersonalDataRequestNotErasureError } from '../domain/privacy.errors.js';
import { changeRequest } from './personal-data-request-writing.js';
import type { PersonalDataRequestWritingDeps, RequestCommand, RequestRefusal } from './personal-data-request-writing.js';
import type { ExternalCopySources } from './ports/external-copies.js';
import type { ExternalRemovals, RemovalEnd } from './ports/external-removals.js';
import type { TextsOfTicket, TicketReference } from './ports/person-tickets.js';

/** The scheduled task that removes one copy outside (ADR-0191 §7). */
export const REMOVE_EXTERNAL_COPY_TASK = 'privacy.remove-external-copy';

/** How long a service may ask to wait, one time after another, before a person is told. */
const LONGEST_WAIT_MS = 24 * 60 * 60 * 1000;
/** How many are read at once to be tried again. */
const AGAIN_AT_ONCE = 200;
/** How many copies of each group the officer sees, and may settle at once: `test/privacy-contract-limits.spec.ts` ties it to the contract. */
export const SHOWN_COPIES = 50;
/** The officer may change the request while its copies are removed. */
const WRITE_TRIES = 5;

export interface CopiesFound {
  readonly found: readonly ExternalCopies[];
  readonly removals: readonly ExternalRemoval[];
}
export const NO_COPIES: CopiesFound = { found: [], removals: [] };

export interface CopiesWanted {
  /** `null` for a ticket whose period is over. */
  readonly requestId: string | null;
  readonly tickets: readonly TicketReference[];
  /**
   * The ones of somebody else, where only some messages have to go. A copy that nobody can tell apart is for a person, and so is everything of a ticket that is known by what goes:
   * the thread and the issue repeat it, and they are also of whoever stays.
   */
  readonly somebodyElses: ReadonlyArray<TicketReference & TextsOfTicket>;
  readonly deleteIssue: boolean;
}

/** Where some tickets are copied outside, and what has to be written down, before they are erased, to remove it. */
export async function findCopies(sources: ExternalCopySources, { requestId, tickets, somebodyElses, deleteIssue }: CopiesWanted, { now, nextId }: Pick<DomainContext, 'now' | 'nextId'>): Promise<CopiesFound> {
  const numbers = new Map([...tickets, ...somebodyElses].map(({ id, number }) => [id, number]));
  if (numbers.size === 0) return NO_COPIES;
  const removals: ExternalRemoval[] = [];
  const whole = new Set(tickets.map(({ id }) => id));
  const asked = [...whole, ...somebodyElses.filter(({ describes }) => describes).map(({ id }) => id)];
  const texts = somebodyElses.filter(({ describes }) => !describes).map(({ id, messageIds }) => ({ ticketId: id, messageIds }));
  const found = await Promise.all(
    sources.all().map(async (source) => {
      const [ofTickets, ofTexts] = await Promise.all([asked.length === 0 ? [] : source.copiesOf(asked), texts.length === 0 ? [] : source.copiesOfTexts(texts)]);
      return { destination: source.destination, copies: [...ofTickets.map((copy) => (whole.has(copy.ticketId) ? copy : { ...copy, trace: null })), ...ofTexts] };
    }),
  );
  return {
    found: found.map(({ destination, copies }) => ({
      destination,
      copies: copies.map(({ trace, ...place }): ExternalCopy => {
        const ofTicket = whole.has(place.ticketId);
        const copy = { ...place, id: nextId(), ticketNumber: numbers.get(place.ticketId) ?? '' };
        if (!ofTicket && trace === null) return { ...copy, byHand: 'SOMEBODY_ELSES' };
        const removal = { ...copy, requestId, destination, deleteIssue: deleteIssue && ofTicket, round: 1, createdAt: now };
        if (trace !== null) removals.push({ ...removal, trace, state: 'PENDING', reason: null });
        else if (requestId === null) removals.push({ ...removal, trace: {}, state: 'PENDING', reason: 'NOT_KNOWN' }); // no request says it
        return { ...copy, byHand: trace === null ? 'NOT_KNOWN' : null };
      }),
    })),
    removals,
  };
}

export interface RemovalStartingDeps {
  readonly scheduler: Pick<Scheduler, 'schedule'>;
  readonly removals: Pick<ExternalRemovals, 'settle'>;
}

/** Plans the ones that wait, each in a task of its own: one that fails does not stop the others. What nobody knows how to find is for a person from now on. */
export async function startRemovals({ scheduler, removals }: RemovalStartingDeps, ones: readonly ExternalRemoval[], now: Date): Promise<void> {
  for (const { id, round, state, reason } of ones) {
    if (state !== 'PENDING') continue;
    if (reason !== null) await removals.settle({ id, round }, { state: 'STOPPED', reason });
    else await scheduler.schedule({ type: REMOVE_EXTERNAL_COPY_TASK, payload: { removalId: id, round }, runAt: now, dedupeKey: `${REMOVE_EXTERNAL_COPY_TASK}:${id}:${round}` });
  }
}

export interface ExternalCopiesDeps extends Omit<PersonalDataRequestWritingDeps, 'tickets'> {
  readonly external: ExternalCopySources;
  readonly removals: ExternalRemovals;
  readonly events: EventRecorder;
  readonly logger: AppLogger;
}

/** What the scheduler writes down of a failure. What the service answered could name somebody, so it stays out. */
export class ExternalCopyNotRemovedError extends Error {
  constructor(destination: ExternalDestination, reason: string) {
    super(`A copy in ${destination} could not be removed: ${reason}`);
    this.name = 'ExternalCopyNotRemovedError';
  }
}

export interface RemoveExternalCopyCommand {
  readonly tenantId: TenantId;
  readonly removalId: string;
  readonly round: number;
  /** When it fails, nobody tries again by itself. */
  readonly lastAttempt: boolean;
  /** Since when it was told to wait. */
  readonly waitingSince?: Date | undefined;
  /** What the last run answered of where it was. */
  readonly position?: ExternalTrace | undefined;
}

/** When it has to be asked again, since when it waits, and from where it goes on. */
export interface RemovalContinuing {
  readonly at: Date;
  readonly since: Date;
  readonly position?: ExternalTrace | undefined;
}

/**
 * Removes one copy outside (ADR-0191 §7), once its ticket is erased here. What could not be removed is for a person, with the reason, and the last copy of a destination settles it in
 * the request. A failure here never undoes the erasure.
 */
export class RemoveExternalCopy {
  constructor(private readonly deps: ExternalCopiesDeps) {}

  /** `undefined` when there is nothing left to do. */
  async execute(command: RemoveExternalCopyCommand): Promise<RemovalContinuing | undefined> {
    const { removals } = this.deps;
    const found = await removals.findById(command.removalId);
    if (found.isNone() || found.unwrap().round !== command.round) return undefined; // somebody settled it, or asked for it again
    const removal = found.unwrap();
    if (removal.state === 'PENDING') {
      const end = await this.remove(removal, command);
      if ('at' in end) return end;
      if (removal.requestId === null && end.state === 'REMOVED') await removals.forget([removal.id]);
      else await removals.settle(removal, end);
    }
    if (removal.requestId !== null) await this.tell(removal.requestId, removal.destination, command.tenantId);
    return undefined;
  }

  private async remove(
    { id, requestId, destination, trace, deleteIssue }: ExternalRemoval,
    { tenantId, lastAttempt, waitingSince, position }: RemoveExternalCopyCommand,
  ): Promise<RemovalEnd | RemovalContinuing> {
    const { external, logger } = this.deps;
    try {
      const answer = await external.of(destination).remove(trace, { deleteIssue, position });
      switch (answer.kind) {
        case 'REMOVED':
          // What people wrote in Slack or in Linear about an expired ticket is not of Tasuke Desk, and nobody asked for it: only a request makes somebody look at it.
          return answer.peopleWrote && requestId !== null ? { state: 'STOPPED', reason: 'PEOPLE_WROTE' } : { state: 'REMOVED' };
        case 'STOPPED':
          return { state: 'STOPPED', reason: answer.reason };
        case 'LATER': {
          const { now } = this.contextOf(tenantId);
          const since = waitingSince ?? now;
          return now.getTime() - since.getTime() >= LONGEST_WAIT_MS ? { state: 'STOPPED', reason: 'FAILED' } : { at: answer.at, since, position: answer.position };
        }
      }
    } catch (error) {
      const reason = error instanceof Error ? error.name : 'unknown';
      logger.error('external_copy_not_removed', { destination, removalId: id, reason });
      if (!lastAttempt) throw new ExternalCopyNotRemovedError(destination, reason);
      return { state: 'STOPPED', reason: 'FAILED' };
    }
  }

  /** Each copy is written down first and the others are looked at afterwards, so that, of two that end at once, one sees that it was the last. */
  private async tell(requestId: string, destination: ExternalDestination, tenantId: TenantId): Promise<void> {
    const { removals, requests, unitOfWork } = this.deps;
    for (let tries = 1; ; tries += 1) {
      const ofIt = (await removals.ofRequests([requestId])).filter((one) => one.destination === destination);
      if (ofIt.length === 0 || ofIt.some(({ state }) => state !== 'REMOVED')) return;
      const removed = new Set(ofIt.map(({ id }) => id));
      const found = await requests.findById(requestId);
      if (found.isNone()) return;
      const request = found.unwrap();
      const closed = request.isClosed;
      request.externalRemoved(destination, removed, this.contextOf(tenantId));
      if (!request.hasChanges && !closed) return; // one of its copies is for a person
      const saved = await unitOfWork.run(async (): Promise<Result<void, Error>> => {
        const written = request.hasChanges ? await requests.save(request) : Ok(undefined);
        if (written.isOk()) await removals.forget([...removed]);
        return written;
      });
      if (saved.isOk()) return;
      if (tries >= WRITE_TRIES) throw saved.unwrapErr();
    }
  }

  private contextOf(tenantId: TenantId): DomainContext {
    return this.deps.contexts.create({ actor: { type: 'SYSTEM', tenantId, reason: 'personal-data-erasure' } });
  }
}

type RetryRefusal = RequestRefusal | InvalidPersonalDataRequestError | PersonalDataRequestClosedError | PersonalDataRequestNotErasureError;

/** The officer tries again what stopped in one destination: they connected it again, or erased there what people wrote. */
export class RetryExternalCopies {
  constructor(private readonly deps: ExternalCopiesDeps) {}

  execute(command: RequestCommand & { readonly destination: ExternalDestination }): Promise<Result<void, RetryRefusal>> {
    const { removals } = this.deps;
    return changeRequest(this.deps, command, async (request, ctx) => {
      const retried = request.retryExternal(command.destination, ctx);
      for (let more = retried.isOk(); more; ) {
        const again = await removals.again({ requestId: request.id, destination: command.destination }, AGAIN_AT_ONCE);
        await startRemovals(this.deps, again, ctx.now);
        more = again.length === AGAIN_AT_ONCE;
      }
      return retried;
    });
  }
}

/** What could not be removed of the tickets whose period was over (ADR-0191 §6): no request says it. */
export class ListExpiredCopies {
  constructor(private readonly deps: Pick<ExternalCopiesDeps, 'policy' | 'removals'>) {}

  async execute({ actor }: { readonly actor: ActorRef }): Promise<Result<readonly StoppedCopies[], PersonalDataNotAllowedError>> {
    const allowed = this.deps.policy.mayAttend(actor);
    return allowed.isErr() ? allowed : Ok(await this.deps.removals.stoppedOfExpired(SHOWN_COPIES));
  }
}

export interface ExpiredCopiesCommand {
  readonly actor: ActorRef;
  readonly correlationId?: string | undefined;
  readonly destination: ExternalDestination;
  readonly reason: RemovalStop;
}

/** How many copies of expired tickets somebody tried again or settled, in the audit trail. */
const factOf = (fact: 'retried' | 'erased', { destination, reason }: ExpiredCopiesCommand, copies: number, ctx: DomainContext) =>
  eventOf(`privacy.expired-copies-${fact}`, { type: 'ExpiredCopies', id: ctx.actor.tenantId, productId: null }, { destination, reason, copies }, ctx);

export class RetryExpiredCopies {
  constructor(private readonly deps: ExternalCopiesDeps) {}

  async execute(command: ExpiredCopiesCommand): Promise<Result<void, PersonalDataNotAllowedError>> {
    const { contexts, events, policy, removals, unitOfWork } = this.deps;
    const allowed = policy.mayAttend(command.actor);
    if (allowed.isErr()) return allowed;
    const ctx = contexts.create({ actor: command.actor, correlationId: command.correlationId });
    const { destination, reason } = command;
    for (let more = true; more; ) {
      const started = await unitOfWork.run(async () => {
        const again = await removals.again({ requestId: null, destination, reason }, AGAIN_AT_ONCE);
        await startRemovals(this.deps, again, ctx.now);
        if (again.length > 0) await events.record([factOf('retried', command, again.length, ctx)]);
        return Ok(again.length);
      });
      more = started.unwrap() === AGAIN_AT_ONCE;
    }
    return Ok(undefined);
  }
}

/** The officer erased them there: the ones they saw, and no other that stopped for the same reason. */
export class SettleExpiredCopies {
  constructor(private readonly deps: ExternalCopiesDeps) {}

  async execute(command: ExpiredCopiesCommand & { readonly ids: readonly string[] }): Promise<Result<void, PersonalDataNotAllowedError>> {
    const { contexts, events, policy, removals, unitOfWork } = this.deps;
    const allowed = policy.mayAttend(command.actor);
    if (allowed.isErr()) return allowed;
    const ctx = contexts.create({ actor: command.actor, correlationId: command.correlationId });
    return unitOfWork.run(async () => {
      const copies = await removals.forgetExpired(command);
      if (copies > 0) await events.record([factOf('erased', command, copies, ctx)]);
      return Ok(undefined);
    });
  }
}
