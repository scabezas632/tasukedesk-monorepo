import type { ScheduleTask } from '../../shared/application/scheduler.js';
import { instantPageBounds, instantPageOf } from '../../shared/application/page-query.js';
import type { PageQuery } from '../../shared/application/page-query.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContext } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { InvalidListQueryError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { Freeze, FreezeCounts } from '../domain/freeze.js';
import type { FreezeRefusal, PersonalDataRequest } from '../domain/personal-data-request.js';
import { FrozenContactNotFoundError, InvalidPersonalDataRequestError } from '../domain/privacy.errors.js';
import type { PersonalDataIdentityNotCheckedError, PersonalDataNotAllowedError, PersonalDataPersonNotMarkedError, PersonalDataRequestNotFoundError } from '../domain/privacy.errors.js';
import { loadRequest } from './load-request.js';
import { changeRequest } from './personal-data-request-writing.js';
import type { PersonalDataRequestWritingDeps, RequestCommand, RequestRefusal } from './personal-data-request-writing.js';
import type { ContactFreezer, TicketFreezer } from './ports/freezers.js';
import type { FrozenContact, KnownContact, PersonDirectory } from './ports/person-directory.js';
import type { PersonTicket, PersonTickets } from './ports/person-tickets.js';
import type { PersonalDataRequestReader } from './ports/personal-data-request.reader.js';

/** The scheduled task that looks again for the tickets of who is frozen (ADR-0191 §5). */
export const FREEZE_MISSING_TICKETS_TASK = 'privacy.freeze-missing-tickets';
/** More than what it takes to open a ticket: one that was being opened while its person was frozen is there by then. */
export const MISSING_TICKETS_AFTER_MS = 10 * 60 * 1000;
const missingTicketsOf = (requestId: string, now: Date): ScheduleTask => ({
  type: FREEZE_MISSING_TICKETS_TASK,
  payload: {},
  runAt: new Date(now.getTime() + MISSING_TICKETS_AFTER_MS),
  dedupeKey: `${FREEZE_MISSING_TICKETS_TASK}:${requestId}:${now.getTime()}`, // one for each freeze: a request may freeze again
});

export interface FreezingDeps extends PersonalDataRequestWritingDeps {
  readonly people: Pick<PersonDirectory, 'byIds' | 'frozen' | 'frozenAmong'>;
  readonly personTickets: Pick<PersonTickets, 'ownedBy' | 'openedBy' | 'requestsFrom'>;
  /** The open requests: one that froze somebody has to know that they are not frozen any more. */
  readonly openRequests: Pick<PersonalDataRequestReader, 'open'>;
  readonly contactFreezer: ContactFreezer;
  readonly ticketFreezer: TicketFreezer;
}

interface FreezeScope {
  /** Every ticket of the person and the copies of them, internal requests included. */
  readonly tickets: readonly PersonTicket[];
  /** Those of `tickets` that go on until they end: the open ones that the person accepted, with the internal requests born from them, which are what they wait for. */
  readonly goingOn: readonly string[];
}

/** What a freeze reaches, as it is now. The preview and the freeze ask it here, so that they cannot differ. */
async function freezeScopeOf({ personTickets }: FreezingDeps, { contactIds, accepted }: Freeze): Promise<FreezeScope> {
  const tickets = await personTickets.openedBy(contactIds);
  const goesOn = new Set(accepted.map(({ ticketId }) => ticketId));
  const open = tickets.filter((ticket) => ticket.open && goesOn.has(ticket.id)).map(({ id }) => id);
  const requests = open.length === 0 ? [] : [...(await personTickets.requestsFrom(open)).values()].flat();
  const openRequests = tickets.filter((ticket) => ticket.open && requests.includes(ticket.id)).map(({ id }) => id);
  return { tickets, goingOn: [...new Set([...open, ...openRequests])] };
}
const countsOf = ({ tickets, goingOn }: FreezeScope): FreezeCounts => ({ tickets: tickets.length - goingOn.length, goingOn: goingOn.length });

export interface FreezePreview {
  readonly contacts: readonly KnownContact[];
  /** The tickets of the person that somebody still attends, which go on only when the person accepts it. Never an internal request: they do not know of it. */
  readonly open: ReadonlyArray<Pick<PersonTicket, 'id' | 'number' | 'subject' | 'openedAt'> & { readonly accepted: boolean }>;
  readonly counts: FreezeCounts;
}

/** ADR-0191 §5: what would be frozen, and the open tickets to ask the person about. It changes nothing. */
export class PreviewFreeze {
  constructor(private readonly deps: FreezingDeps) {}

  async execute(query: { readonly actor: ActorRef; readonly requestId: string }): Promise<Result<FreezePreview, PersonalDataNotAllowedError | PersonalDataRequestNotFoundError | FreezeRefusal>> {
    const loaded = await loadRequest(this.deps, query);
    if (loaded.isErr()) return loaded;
    const found = loaded.unwrap().freezeToRead();
    if (found.isErr()) return found;
    const freeze = found.unwrap();
    const { people, personTickets } = this.deps;
    const [contacts, owned, scope] = await Promise.all([people.byIds(freeze.contactIds), personTickets.ownedBy(freeze.contactIds), freezeScopeOf(this.deps, freeze)]);
    const accepted = new Set(freeze.accepted.map(({ ticketId }) => ticketId));
    const open = owned.filter((ticket) => ticket.open).map(({ id, number, subject, openedAt }) => ({ id, number, subject, openedAt, accepted: accepted.has(id) }));
    return Ok({ contacts, open, counts: countsOf(scope) });
  }
}

type TicketCommand = RequestCommand & { readonly ticketId: string };
type AcceptRefusal = RequestRefusal | FreezeRefusal | InvalidPersonalDataRequestError;

/** The ticket and the internal requests born from it: they stop or go on together. */
const withRequests = async ({ personTickets }: FreezingDeps, ticketId: string): Promise<readonly string[]> => [ticketId, ...((await personTickets.requestsFrom([ticketId])).get(ticketId) ?? [])];

/**
 * Whether the mark of a ticket changes with what the person accepts: when whoever opened it is frozen now, and the officer knows that it is them. It asks the contact and not the
 * request, which is not done any more when only one of its contacts was unfrozen.
 */
async function changesNow({ people, personTickets }: FreezingDeps, request: PersonalDataRequest, ticketId: string): Promise<boolean> {
  const { freeze, identityCheck } = request.toSnapshot();
  if (freeze === null || identityCheck === null) return false;
  const frozen = await people.frozenAmong(freeze.contactIds);
  return frozen.length > 0 && (await personTickets.ownedBy(frozen)).some(({ id }) => id === ticketId);
}

/** ADR-0191 §5: the person accepts that one of their open tickets goes on. When their data are frozen already, it goes on from now. */
export class AcceptTicket {
  constructor(private readonly deps: FreezingDeps) {}

  execute(command: TicketCommand): Promise<Result<void, AcceptRefusal>> {
    return changeRequest(this.deps, command, async (request, ctx): Promise<Result<void, FreezeRefusal | InvalidPersonalDataRequestError>> => {
      const found = request.freezeToRead();
      if (found.isErr()) return found;
      const ticketId = canonicalUuid(command.ticketId);
      const theirs = await this.deps.personTickets.ownedBy(found.unwrap().contactIds);
      if (ticketId === undefined || !theirs.some(({ id, open }) => open && id === ticketId)) return Err(new InvalidPersonalDataRequestError('ticketId'));
      const accepted = request.acceptTicket(ticketId, ctx);
      if (accepted.isOk() && request.hasChanges && (await changesNow(this.deps, request, ticketId))) await this.deps.ticketFreezer.goOn(await withRequests(this.deps, ticketId), ctx.now);
      return accepted;
    });
  }
}

/** The person does not accept it any more, or it was written down by mistake. */
export class StopAcceptingTicket {
  constructor(private readonly deps: FreezingDeps) {}

  execute(command: TicketCommand): Promise<Result<void, RequestRefusal | FreezeRefusal>> {
    return changeRequest(this.deps, command, async (request, ctx) => {
      const ticketId = canonicalUuid(command.ticketId) ?? command.ticketId;
      const stopped = request.stopAccepting(ticketId, ctx);
      if (stopped.isOk() && request.hasChanges && (await changesNow(this.deps, request, ticketId))) await this.deps.ticketFreezer.freeze(await withRequests(this.deps, ticketId), ctx.now);
      return stopped;
    });
  }
}

/**
 * ADR-0191 §5: freezes the contacts of the person and their tickets, in one unit of work with the request. Only the open ones that the person accepted go on, and they are frozen when
 * they end. One that somebody was opening at the same time is looked for a little later.
 */
export class FreezePerson {
  constructor(private readonly deps: FreezingDeps) {}

  execute(command: RequestCommand): Promise<Result<void, RequestRefusal | FreezeRefusal | PersonalDataIdentityNotCheckedError | PersonalDataPersonNotMarkedError>> {
    const { contactFreezer, ticketFreezer, scheduler } = this.deps;
    return changeRequest(
      this.deps,
      command,
      async (request, ctx): Promise<Result<void, FreezeRefusal | PersonalDataIdentityNotCheckedError | PersonalDataPersonNotMarkedError | ConcurrencyError>> => {
        const found = request.freezeToRead();
        if (found.isErr()) return found;
        const scope = await freezeScopeOf(this.deps, found.unwrap());
        const frozen = request.freeze(countsOf(scope), ctx);
        if (frozen.isErr() || !request.hasChanges) return frozen;
        const contacts = await contactFreezer.freezeContacts(found.unwrap().contactIds, ctx);
        if (contacts.isErr()) return contacts;
        await ticketFreezer.freeze(scope.tickets.map(({ id }) => id).filter((id) => !scope.goingOn.includes(id)), ctx.now);
        await ticketFreezer.goOn(scope.goingOn, ctx.now);
        await scheduler.schedule(missingTicketsOf(request.id, ctx.now));
        return frozen;
      },
    );
  }
}

const PAGE = 100;

/** Gives its mark to every ticket of who is frozen that has none (ADR-0191 §5), and takes it back from who was unfrozen meanwhile. Said again, it changes nothing. */
export class FreezeMissingTickets {
  constructor(private readonly deps: Pick<FreezingDeps, 'people' | 'personTickets' | 'ticketFreezer'>) {}

  async execute(at: Date): Promise<void> {
    const { people, personTickets, ticketFreezer } = this.deps;
    for (let page = await people.frozen({ limit: PAGE }); page.length > 0; page = page.length < PAGE ? [] : await people.frozen({ limit: PAGE, after: page.at(-1) })) {
      const contactIds = page.map(({ contactId }) => contactId);
      await ticketFreezer.freezeMissing((await personTickets.openedBy(contactIds)).map(({ id }) => id), at);
      const still = new Set(await people.frozenAmong(contactIds));
      const unfrozen = contactIds.filter((id) => !still.has(id));
      if (unfrozen.length > 0) await ticketFreezer.unfreeze((await personTickets.openedBy(unfrozen)).map(({ id }) => id));
    }
  }
}

/** ADR-0191 §5: who has their data frozen, the latest first. */
export class ListFrozenContacts {
  constructor(private readonly deps: Pick<FreezingDeps, 'people' | 'policy'>) {}

  async execute(
    query: PageQuery & { readonly actor: ActorRef },
  ): Promise<Result<{ readonly items: readonly FrozenContact[]; readonly nextCursor: string | null }, PersonalDataNotAllowedError | InvalidListQueryError>> {
    const allowed = this.deps.policy.mayAttend(query.actor);
    if (allowed.isErr()) return allowed;
    const bounds = instantPageBounds(query);
    if (!bounds.ok) return Err(new InvalidListQueryError(bounds.field));
    const after = bounds.after === undefined ? undefined : { contactId: bounds.after.id, frozenAt: bounds.after.at };
    const rows = await this.deps.people.frozen({ limit: bounds.limit + 1, after });
    const { items, nextCursor } = instantPageOf(rows.map((contact) => ({ contact, id: contact.contactId, at: contact.frozenAt })), bounds.limit);
    return Ok({ items: items.map(({ contact }) => contact), nextCursor });
  }
}

export interface UnfreezeContactCommand extends Omit<RequestCommand, 'requestId'> {
  readonly contactId: string;
  /** The officer says that the person was told before (GDPR, art. 18.3). */
  readonly personTold: boolean;
}

/** ADR-0191 §5: everything of the contact is as it was. It is not asked from a request, because the one that froze it usually closed long before; one that is still open is not done any more. */
export class UnfreezeContact {
  constructor(private readonly deps: FreezingDeps) {}

  async execute(
    command: UnfreezeContactCommand,
  ): Promise<Result<void, PersonalDataNotAllowedError | InvalidPersonalDataRequestError | FrozenContactNotFoundError | ConcurrencyError>> {
    const { actor, correlationId, personTold } = command;
    const { contactFreezer, contexts, personTickets, policy, ticketFreezer, unitOfWork } = this.deps;
    const allowed = policy.mayAttend(actor);
    if (allowed.isErr()) return allowed;
    if (!personTold) return Err(new InvalidPersonalDataRequestError('personTold'));
    const contactId = canonicalUuid(command.contactId);
    if (contactId === undefined) return Err(new FrozenContactNotFoundError());
    const ctx = contexts.create({ actor, correlationId });
    return unitOfWork.run(async (): Promise<Result<void, FrozenContactNotFoundError | ConcurrencyError>> => {
      const unfrozen = await contactFreezer.unfreezeContact(contactId, ctx);
      if (unfrozen.isErr()) return unfrozen;
      if (!unfrozen.unwrap()) return Err(new FrozenContactNotFoundError());
      await ticketFreezer.unfreeze((await personTickets.openedBy([contactId])).map(({ id }) => id));
      return this.tellOpenRequests(contactId, ctx);
    });
  }

  private async tellOpenRequests(contactId: string, ctx: DomainContext): Promise<Result<void, ConcurrencyError>> {
    const { openRequests, requests } = this.deps;
    const ids: string[] = [];
    for (let page = await openRequests.open({ limit: PAGE }); page.length > 0; page = page.length < PAGE ? [] : await openRequests.open({ limit: PAGE, after: page.at(-1)?.id })) {
      for (const { id, freeze } of page) if (freeze?.contactIds.includes(contactId)) ids.push(id);
    }
    for (const id of ids) {
      const found = await requests.findById(id);
      if (found.isNone()) continue;
      const request = found.unwrap();
      request.unfrozen(contactId, ctx);
      const saved = request.hasChanges ? await requests.save(request) : Ok(undefined);
      if (saved.isErr()) return saved;
    }
    return Ok(undefined);
  }
}
