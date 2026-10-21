import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { TicketRelationDeps } from './relate-tickets.js';

export interface UnrelateAllOfCommand {
  /** The system (ADR-0076 §1: `tickets-unrelated` carries the actor `system` when a relation goes because the owner of a ticket changed). */
  readonly actor: ActorRef;
  readonly ticketId: string;
  readonly correlationId?: string;
}

/**
 * ADR-0076 §1: when the owner help desk of a ticket changes, the ticket is unrelated from every ticket it was related with, each one recorded as an unrelate (its
 * event and audit entry) by the actor given, the system. It joins the unit of work of the caller, so the use case that changes the owner removes the relations
 * in the same transaction and a relation always joins two tickets of one help desk.
 *
 * NOT WIRED: no code path changes `ownerTeamId` today (`Ticket.triage` fixes it for good, ADR-0025); the future one must call this.
 */
export class UnrelateAllOf {
  constructor(private readonly deps: Pick<TicketRelationDeps, 'relations' | 'unitOfWork' | 'contexts'>) {}

  async execute(command: UnrelateAllOfCommand): Promise<Result<{ readonly unrelated: number }, never>> {
    const ctx = this.deps.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    return this.deps.unitOfWork.run(async (): Promise<Result<{ readonly unrelated: number }, never>> => {
      const relations = await this.deps.relations.relatedOf(command.ticketId);
      for (const relation of relations) relation.unrelate(command.ticketId, ctx);
      return Ok({ unrelated: await this.deps.relations.removeAllOf(relations) });
    });
  }
}
