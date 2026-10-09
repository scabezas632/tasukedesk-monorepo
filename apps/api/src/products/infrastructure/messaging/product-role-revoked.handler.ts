import { identityEventSchemas } from '@tasuke/contracts';
import type { EventEnvelope } from '../../../shared/application/event-envelope.js';
import type { EventHandler } from '../../../shared/application/event-handler.js';
import { PermanentHandlerError } from '../../../shared/application/permanent-handler-error.js';
import type { RemoveAgentFromProductTeams } from '../../application/remove-agent-from-product-teams.js';

const EVENT = 'identity.product-role-revoked';
const REASON = 'product-role-revoked';

/**
 * Products' reaction to `identity.product-role-revoked` (ADR-0017: a team member holds at least AGENT in the team's
 * product): the agent leaves that product's teams. It only translates the event into a command with an identified
 * actor (golden rule 3): the system, naming the event as the cause. The payload is parsed with the contract of the
 * event, so a row that breaks it fails for good instead of being retried forever. A business outcome that a retry can
 * fix (a concurrent write) is thrown, so the dispatcher retries it; the inbox keeps the effect to once.
 */
export class ProductRoleRevokedHandler implements EventHandler {
  /** Part of the inbox key. Never rename it. */
  readonly consumer = 'products-team-membership';
  readonly eventTypes = [EVENT] as const;

  constructor(private readonly removeAgent: RemoveAgentFromProductTeams) {}

  async handle(event: EventEnvelope): Promise<void> {
    const payload = identityEventSchemas[EVENT].safeParse(event.payload);
    if (!payload.success) throw new PermanentHandlerError('The payload of identity.product-role-revoked breaks its contract', 'INVALID_PAYLOAD'); // never echoes it
    const { agentId, productId } = payload.data;
    const result = await this.removeAgent.execute({
      actor: { type: 'SYSTEM', tenantId: event.tenantId, reason: REASON }, // the system, in the tenant of the event
      agentId,
      productId,
      correlationId: event.correlationId,
      causationId: event.id,
    });
    if (result.isErr()) throw result.unwrapErr();
  }
}
