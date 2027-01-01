import type { AgentActors } from '../../shared/application/agent-actors.js';
import type { ScheduleTask } from '../../shared/application/scheduler.js';
import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import { Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { TenantId } from '../../shared/kernel/tenant-id.js';
import type { RelatedLinkSkip, RelatedLinkSkipReason } from '../domain/escalation.js';
import {
  EscalatedTicketNotFoundError,
  EscalationActionNotAllowedError,
  EscalationFrozenError,
  EscalationLimitReachedError,
  EscalationNotFoundError,
  EscalationTransitionNotAllowedError,
  TicketNotLinkableError,
} from '../domain/escalation.errors.js';
import type { EscalationRepository } from '../domain/escalation.repository.js';
import type { LinkTicketToEscalation, LinkTicketToEscalationError } from './link-ticket-to-escalation.js';
import type { RelatedTicketsReader } from './ports/related-tickets.reader.js';

/** ADR-0076 §2: the scheduler task that links the related tickets of an escalated ticket to its new escalation. */
export const LINK_RELATED_TICKETS_TASK = 'escalations.link-related-tickets';

export interface LinkRelatedTicketsPayload {
  readonly escalationId: string;
  /** The escalated ticket, whose related tickets are linked. */
  readonly ticketId: string;
  /** The agent who escalated, whom the links act as. */
  readonly agentId: string;
}

/** One task per escalation (its id is the dedupe key), due at once. Ids only (golden rule 7). */
export const linkRelatedTicketsTaskOf = (payload: LinkRelatedTicketsPayload, runAt: Date): ScheduleTask => ({
  type: LINK_RELATED_TICKETS_TASK,
  payload: { escalationId: payload.escalationId, ticketId: payload.ticketId, agentId: payload.agentId },
  runAt,
  dedupeKey: `${LINK_RELATED_TICKETS_TASK}:${payload.escalationId}`,
});

export interface LinkRelatedTicketsDeps {
  readonly escalations: Pick<EscalationRepository, 'findById' | 'save'>;
  readonly related: RelatedTicketsReader;
  readonly actors: AgentActors;
  readonly link: Pick<LinkTicketToEscalation, 'execute'>;
  readonly unitOfWork: UnitOfWork;
}

export interface LinkRelatedTicketsCommand extends LinkRelatedTicketsPayload {
  readonly tenantId: TenantId;
}

export interface RelatedTicketsLinked {
  /** The links this run made. */
  readonly linked: number;
  /** The related tickets left out, with why: what the escalation records. */
  readonly skipped: readonly RelatedLinkSkip[];
}

/** Why a refused link left the ticket out; `undefined` for a failure that is not about the ticket (a concurrent write), which the run retries. */
function skipReasonOf(error: LinkTicketToEscalationError): RelatedLinkSkipReason | undefined {
  if (error instanceof TicketNotLinkableError) return error.reason;
  if (error instanceof EscalationLimitReachedError) return 'ESCALATION_LIMIT_REACHED';
  if (error instanceof EscalationActionNotAllowedError || error instanceof EscalationNotFoundError) return 'NOT_ALLOWED';
  if (error instanceof EscalatedTicketNotFoundError) return 'NOT_FOUND';
  if (error instanceof EscalationFrozenError) return 'FROZEN';
  if (error instanceof EscalationTransitionNotAllowedError) return 'ESCALATION_CLOSED';
  return undefined;
}

/**
 * ADR-0076 §2: the related tickets of an escalated ticket are linked to its new escalation as if the agent who escalated linked each one (ADR-0066), one ticket
 * at a time, each in its own unit of work (`LinkTicketToEscalation`), so each linked ticket gets the effects of ADR-0066 §3 (its window, its status, the
 * ADR-0053 notice) and no failure undoes the others.
 *
 * - Only the tickets related by the time of the escalation: a relation made afterwards links nothing on its own.
 * - The agent acts as what it is NOW (golden rule 9): deactivated, or out of the help desk, it links nothing and every ticket is left out (`NOT_ALLOWED`).
 * - A ticket the link refuses is left out with the reason (ADR-0066 §2: in triage, discarded, SOLVED, which is not reopened, CLOSED, another product; over the
 *   cap of 50; gone; the escalation closed meanwhile). The list is recorded on the escalation, for whoever escalated to see.
 * - Idempotent: a ticket linked already is passed by, and the list of a run replaces the last one. A failure that is not about a ticket (a concurrent write)
 *   throws, and the scheduler runs it all again.
 */
export class LinkRelatedTickets {
  constructor(private readonly deps: LinkRelatedTicketsDeps) {}

  async execute(command: LinkRelatedTicketsCommand): Promise<RelatedTicketsLinked> {
    const { escalations, related, actors, link } = this.deps;
    const found = await escalations.findById(command.escalationId);
    if (found.isNone()) return { linked: 0, skipped: [] }; // an escalation is never deleted: a task that names none is not ours to act on
    const escalation = found.unwrap();
    const ids = (await related.relatedTicketIdsOf(command.ticketId, escalation.openedAt)).filter((id) => id !== command.ticketId);
    if (ids.length === 0) return { linked: 0, skipped: [] };

    const actor = await actors.actorOf(command.tenantId, command.agentId);
    let linked = 0;
    const skipped: RelatedLinkSkip[] = [];
    for (const ticketId of ids) {
      if (escalation.windowKeyOf(ticketId) !== undefined) continue; // linked by an earlier run, or by hand
      if (actor.isNone()) {
        skipped.push({ ticketId, reason: 'NOT_ALLOWED' });
        continue;
      }
      const result = await link.execute({ actor: actor.unwrap(), escalationId: escalation.id, ticketId });
      if (result.isOk()) {
        if (result.unwrap().linked) linked += 1;
        continue;
      }
      const error = result.unwrapErr();
      const reason = skipReasonOf(error);
      if (reason === undefined) throw error; // not about this ticket: the scheduler retries the whole run, which is idempotent
      skipped.push({ ticketId, reason });
    }
    await this.record(escalation.id, skipped);
    return { linked, skipped };
  }

  /** The list on the escalation as it is now (each link saved it): a concurrent change makes the save fail, and the run is retried. */
  private async record(escalationId: string, skipped: readonly RelatedLinkSkip[]): Promise<void> {
    const outcome = await this.deps.unitOfWork.run(async (): Promise<Result<void, Error>> => {
      const current = (await this.deps.escalations.findById(escalationId)).unwrap(); // it was there a moment ago, and is never deleted
      if (!current.recordRelatedLinkSkips(skipped)) return Ok(undefined);
      return this.deps.escalations.save(current);
    });
    if (outcome.isErr()) throw outcome.unwrapErr();
  }
}
