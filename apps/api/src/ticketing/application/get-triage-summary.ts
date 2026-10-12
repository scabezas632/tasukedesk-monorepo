import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { TriageNotAllowedError } from '../domain/triage.errors.js';
import type { TriageQueueReader } from './ports/triage-queue.reader.js';
import type { TicketAccessPolicy } from './ticket-access.policy.js';

export interface TriageSummary {
  /** Whether the agent works the queue: an agent with at least one team (ADR-0051). */
  readonly member: boolean;
  /** How many tickets wait in triage, for a member only (`null` for anybody else: the size of a queue they cannot read is not theirs to know). */
  readonly pending: number | null;
}

/** What the panel asks of triage for any agent (ADR-0018, ADR-0051): whether to show the queue, and its badge. It writes nothing. */
export class GetTriageSummary {
  constructor(
    private readonly queue: TriageQueueReader,
    private readonly access: TicketAccessPolicy,
  ) {}

  async execute(query: { readonly actor: ActorRef }): Promise<Result<TriageSummary, TriageNotAllowedError>> {
    if (query.actor.type !== 'AGENT') return Err(new TriageNotAllowedError());
    const member = this.access.canWorkTriage(query.actor);
    return Ok({ member, pending: member ? await this.queue.count() : null });
  }
}
