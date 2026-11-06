import { identityEventSchemas } from '@tasuke/contracts';
import type { EventEnvelope } from '../../../shared/application/event-envelope.js';
import type { EventHandler } from '../../../shared/application/event-handler.js';
import { PermanentHandlerError } from '../../../shared/application/permanent-handler-error.js';
import type { EraseDeactivatedAgentProfile } from '../../application/erase-deactivated-agent-profile.js';

const EVENT = 'identity.agent-deactivated';

/**
 * Identity's own reaction to `identity.agent-deactivated` (ADR-0102 §9.2): erases the agent's image and preferences. It only translates the event into the
 * system's command, in the tenant of the event; a payload outside its contract fails for good and is never echoed, and a conflict throws so the dispatcher
 * retries. The inbox makes a redelivery a no-op, and the use case is idempotent anyway.
 */
export class EraseDeactivatedAgentProfileHandler implements EventHandler {
  /** Part of the inbox key. Never rename it. */
  readonly consumer = 'identity-profile-erasure-on-deactivation';
  readonly eventTypes = [EVENT] as const;

  constructor(private readonly erase: EraseDeactivatedAgentProfile) {}

  async handle(event: EventEnvelope): Promise<void> {
    const payload = identityEventSchemas[EVENT].safeParse(event.payload);
    if (!payload.success) throw new PermanentHandlerError(`The payload of ${EVENT} breaks its contract`, 'INVALID_PAYLOAD');
    const result = await this.erase.execute({ tenantId: event.tenantId, agentId: payload.data.agentId, correlationId: event.correlationId, causationId: event.id });
    if (result.isErr()) throw result.unwrapErr();
  }
}
