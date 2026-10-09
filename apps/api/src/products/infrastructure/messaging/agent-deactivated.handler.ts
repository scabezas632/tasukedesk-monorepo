import { identityEventSchemas } from '@tasuke/contracts';
import type { EventEnvelope } from '../../../shared/application/event-envelope.js';
import type { EventHandler } from '../../../shared/application/event-handler.js';
import { PermanentHandlerError } from '../../../shared/application/permanent-handler-error.js';
import type { RemoveAgentFromProductTeams } from '../../application/remove-agent-from-product-teams.js';

const EVENT = 'identity.agent-deactivated';
const REASON = 'agent-deactivated';

/**
 * Products' reaction to `identity.agent-deactivated` (ADR-0017: a team member holds at least AGENT in the team's
 * product, and a deactivated agent holds nothing): the agent leaves every team it belongs to. Like the handler of
 * `identity.product-role-revoked` it only translates the event into a command of the system (golden rule 3), parses the
 * payload with the event's contract (a row that breaks it fails for good) and throws a conflict so the dispatcher retries.
 */
export class AgentDeactivatedHandler implements EventHandler {
  /** Part of the inbox key. Never rename it. */
  readonly consumer = 'products-team-membership-deactivation';
  readonly eventTypes = [EVENT] as const;

  constructor(private readonly removeAgent: RemoveAgentFromProductTeams) {}

  async handle(event: EventEnvelope): Promise<void> {
    const payload = identityEventSchemas[EVENT].safeParse(event.payload);
    if (!payload.success) throw new PermanentHandlerError('The payload of identity.agent-deactivated breaks its contract', 'INVALID_PAYLOAD'); // never echoes it
    const result = await this.removeAgent.execute({
      actor: { type: 'SYSTEM', tenantId: event.tenantId, reason: REASON }, // the system, in the tenant of the event
      agentId: payload.data.agentId,
      correlationId: event.correlationId,
      causationId: event.id,
    });
    if (result.isErr()) throw result.unwrapErr();
  }
}
