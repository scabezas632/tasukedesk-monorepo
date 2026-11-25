import { identityEventSchemas } from '@tasuke/contracts';
import type { EventEnvelope } from '../../../shared/application/event-envelope.js';
import type { EventHandler } from '../../../shared/application/event-handler.js';
import { PermanentHandlerError } from '../../../shared/application/permanent-handler-error.js';
import { hasAtLeast } from '../../../shared/kernel/actor-ref.js';
import type { RemoveAgentFromProductTeams } from '../../application/remove-agent-from-product-teams.js';

const EVENT = 'identity.product-role-changed';
const REASON = 'product-role-changed';

/**
 * Products' reaction to `identity.product-role-changed` (ADR-0121 §4, ADR-0017: a team member holds at least AGENT in the team's product): a change to a
 * role below AGENT (VIEWER) takes the agent out of that product's teams; a change that keeps at least AGENT does nothing. It only translates the event into a
 * command with an identified actor (golden rule 3): the system, naming the event as the cause. The use case decides from the CURRENT role, so a downgrade
 * undone before it is processed removes nothing. A payload that breaks the event's contract fails for good; a conflict is thrown so the dispatcher retries.
 */
export class ProductRoleChangedHandler implements EventHandler {
  /** Part of the inbox key. Never rename it. Apart from the revocation consumer (`products-team-membership`), whose key must never change. */
  readonly consumer = 'products-team-membership-role-changed';
  readonly eventTypes = [EVENT] as const;

  constructor(private readonly removeAgent: RemoveAgentFromProductTeams) {}

  async handle(event: EventEnvelope): Promise<void> {
    const payload = identityEventSchemas[EVENT].safeParse(event.payload);
    if (!payload.success) throw new PermanentHandlerError('The payload of identity.product-role-changed breaks its contract', 'INVALID_PAYLOAD'); // never echoes it
    const { agentId, productId, to } = payload.data;
    if (hasAtLeast(to, 'AGENT')) return; // still entitled to be in the product's teams
    const result = await this.removeAgent.execute({
      actor: { type: 'SYSTEM', tenantId: event.tenantId, reason: REASON },
      agentId,
      productId,
      correlationId: event.correlationId,
      causationId: event.id,
    });
    if (result.isErr()) throw result.unwrapErr();
  }
}
