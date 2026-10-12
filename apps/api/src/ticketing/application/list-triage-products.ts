import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { TriageNotAllowedError } from '../domain/triage.errors.js';
import type { TriageDirectory, TriageProduct } from './ports/triage.directory.js';
import type { TicketAccessPolicy } from './ticket-access.policy.js';

/**
 * The products a ticket in triage can be classified into (ADR-0018): every product of the organization that takes tickets, whatever the agent's own memberships
 * (ADR-0018, ADR-0051: any agent with a team classifies into any product). Their names and prefixes only, sorted by name for people. For whoever works triage only. It writes nothing.
 */
export class ListTriageProducts {
  constructor(
    private readonly directory: TriageDirectory,
    private readonly access: TicketAccessPolicy,
  ) {}

  async execute(query: { readonly actor: ActorRef }): Promise<Result<readonly TriageProduct[], TriageNotAllowedError>> {
    if (!this.access.canWorkTriage(query.actor)) return Err(new TriageNotAllowedError());
    const products = await this.directory.productsForTriage();
    return Ok([...products].sort((a, b) => a.name.localeCompare(b.name) || a.prefix.localeCompare(b.prefix)));
  }
}
