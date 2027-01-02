import type { Scheduler } from '../../shared/application/scheduler.js';
import { Err } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { KeepReason } from '../domain/erasure-plan.js';
import { InvalidPersonalDataRequestError } from '../domain/privacy.errors.js';
import type { PersonalDataFrozenError } from '../domain/privacy.errors.js';
import type { ErasurePlanRefusal } from '../domain/personal-data-request.js';
import { erasureScopeOf } from './erasure-scope.js';
import { loadRequest } from './load-request.js';
import { changeRequest } from './personal-data-request-writing.js';
import type { PersonalDataRequestWritingDeps, RequestCommand, RequestRefusal } from './personal-data-request-writing.js';
import type { ExternalCopySources } from './ports/external-copies.js';
import type { ExternalRemovals } from './ports/external-removals.js';
import type { PersonDirectory } from './ports/person-directory.js';
import type { PersonTickets } from './ports/person-tickets.js';

export interface ErasurePlanningDeps extends PersonalDataRequestWritingDeps {
  readonly people: PersonDirectory;
  readonly personTickets: PersonTickets;
  readonly external: ExternalCopySources;
  readonly removals: ExternalRemovals;
  readonly scheduler: Pick<Scheduler, 'schedule' | 'cancelByKey'>;
}

type PlanRefusal = RequestRefusal | ErasurePlanRefusal | InvalidPersonalDataRequestError;

/** ADR-0191 §1: the officer says which contacts are the person, and which addresses of theirs are only in copy. What was marked before is replaced. */
export class MarkPerson {
  constructor(private readonly deps: ErasurePlanningDeps) {}

  execute(command: RequestCommand & { readonly contactIds: readonly string[]; readonly copyAddresses: readonly string[] }): Promise<Result<void, PlanRefusal | PersonalDataFrozenError>> {
    return changeRequest(this.deps, command, async (request, ctx): Promise<Result<void, ErasurePlanRefusal | InvalidPersonalDataRequestError | PersonalDataFrozenError>> => {
      const contactIds = [...new Set(command.contactIds.map((id) => canonicalUuid(id) ?? id))];
      const known = contactIds.length === 0 ? [] : await this.deps.people.byIds(contactIds);
      if (known.length < contactIds.length) return Err(new InvalidPersonalDataRequestError('contactIds'));
      return request.mark({ contactIds, addresses: command.copyAddresses }, ctx);
    });
  }
}

type TicketCommand = RequestCommand & { readonly ticketId: string };

/** ADR-0191 §4: one ticket stays, because the law orders to keep it or it is needed for a claim. Only one the erasure would take. */
export class KeepTicket {
  constructor(private readonly deps: ErasurePlanningDeps) {}

  execute(command: TicketCommand & { readonly reason: KeepReason }): Promise<Result<void, PlanRefusal>> {
    return changeRequest(this.deps, command, async (request, ctx): Promise<Result<void, ErasurePlanRefusal | InvalidPersonalDataRequestError>> => {
      const plan = request.planToChange();
      if (plan.isErr()) return plan;
      const ticketId = canonicalUuid(command.ticketId);
      const theirs = await this.deps.personTickets.openedBy(plan.unwrap().contactIds);
      if (ticketId === undefined || !theirs.some(({ id }) => id === ticketId)) return Err(new InvalidPersonalDataRequestError('ticketId'));
      return request.keep(ticketId, command.reason, ctx);
    });
  }
}

export class StopKeepingTicket {
  constructor(private readonly deps: ErasurePlanningDeps) {}

  execute(command: TicketCommand): Promise<Result<void, PlanRefusal>> {
    return changeRequest(this.deps, command, (request, ctx) => request.stopKeeping(canonicalUuid(command.ticketId) ?? command.ticketId, ctx));
  }
}

type TextCommand = RequestCommand & { readonly textId: string };

/** ADR-0191 §4: a text that somebody else wrote is erased too, because it names the person: a message, a note or a subject. Only one of those the preview lists. */
export class EraseText {
  constructor(private readonly deps: ErasurePlanningDeps) {}

  /** The mentions are looked for before the unit of work: it goes over every ticket of the organization. */
  async execute(command: TextCommand): Promise<Result<void, PlanRefusal>> {
    const loaded = await loadRequest(this.deps, command);
    if (loaded.isErr()) return loaded;
    const plan = loaded.unwrap().planToChange();
    if (plan.isErr()) return plan;
    const textId = canonicalUuid(command.textId);
    const { mentions } = await erasureScopeOf(this.deps, plan.unwrap(), loaded.unwrap().toSnapshot().person?.name ?? null);
    if (textId === undefined || !mentions.some((mention) => mention.textId === textId)) return Err(new InvalidPersonalDataRequestError('textId'));
    return changeRequest(this.deps, command, (request, ctx) => request.eraseText(textId, ctx));
  }
}

export class LeaveText {
  constructor(private readonly deps: ErasurePlanningDeps) {}

  execute(command: TextCommand): Promise<Result<void, PlanRefusal>> {
    return changeRequest(this.deps, command, (request, ctx) => request.leaveText(canonicalUuid(command.textId) ?? command.textId, ctx));
  }
}
