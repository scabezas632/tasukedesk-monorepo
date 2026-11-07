import { identityEventSchemas } from '@tasuke/contracts';
import type { EventEnvelope } from '../../../shared/application/event-envelope.js';
import type { EventHandler } from '../../../shared/application/event-handler.js';
import { PermanentHandlerError } from '../../../shared/application/permanent-handler-error.js';
import type { NotifyAgentOfAvatarRemoval } from '../../application/notify-agent-of-avatar-removal.js';

const AGENT_AVATAR_REMOVED = 'identity.agent-avatar-removed';
const REASON = 'agent-avatar-removed-notifications';

/**
 * ADR-0102 §2.10: the `AGENT_AVATAR_REMOVED` notice from identity's event, for the agent whose image an administrator removed. It only translates the event into a
 * command of the system (golden rule 3); the use case decides which removals are told. Its own consumer, so its inbox is apart from the other notices'. The event
 * carries ids, the version and the reason only, never the image, so neither does the notice. A payload that breaks its contract fails for good; anything the store
 * throws is retried.
 */
export class AgentAvatarRemovedNotificationsHandler implements EventHandler {
  /** Part of the inbox key. Never rename it. */
  readonly consumer = 'notifications-agent-avatar-removed';
  readonly eventTypes = [AGENT_AVATAR_REMOVED] as const;

  constructor(private readonly notify: NotifyAgentOfAvatarRemoval) {}

  async handle(event: EventEnvelope): Promise<void> {
    const payload = identityEventSchemas[AGENT_AVATAR_REMOVED].safeParse(event.payload);
    if (!payload.success) throw new PermanentHandlerError(`The payload of ${event.type} breaks its contract`, 'INVALID_PAYLOAD'); // never echoes it
    const result = await this.notify.execute({
      actor: { type: 'SYSTEM', tenantId: event.tenantId, reason: REASON },
      sourceEventId: event.id,
      agentId: payload.data.agentId,
      removedBy: payload.data.removedBy ?? null,
      reason: payload.data.reason ?? null,
    });
    if (result.isErr()) throw result.unwrapErr(); // the system is always allowed: an Err here is a bug, retried and then failed
  }
}
