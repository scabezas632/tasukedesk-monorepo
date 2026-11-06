import { identityEventSchemas } from '@tasuke/contracts';
import type { EventEnvelope } from '../../../shared/application/event-envelope.js';
import type { EventHandler } from '../../../shared/application/event-handler.js';
import { PermanentHandlerError } from '../../../shared/application/permanent-handler-error.js';
import type { NotifyRenamedAgent } from '../../application/notify-renamed-agent.js';

const AGENT_RENAMED = 'identity.agent-renamed';
const REASON = 'agent-renamed-notifications';

/**
 * ADR-0102 §3.6: the `AGENT_RENAMED` notice from identity's event, for the renamed agent only. It only translates the event into a command of the system (golden
 * rule 3). Its own consumer, so its inbox is apart from the ticket notices'. The event carries no name (only the agent, and the provider or the admin), so neither
 * does the notice. A payload that breaks its contract fails for good; anything the store throws is retried.
 */
export class AgentRenamedNotificationsHandler implements EventHandler {
  /** Part of the inbox key. Never rename it. */
  readonly consumer = 'notifications-agent-renamed';
  readonly eventTypes = [AGENT_RENAMED] as const;

  constructor(private readonly notify: NotifyRenamedAgent) {}

  async handle(event: EventEnvelope): Promise<void> {
    const payload = identityEventSchemas[AGENT_RENAMED].safeParse(event.payload);
    if (!payload.success) throw new PermanentHandlerError(`The payload of ${event.type} breaks its contract`, 'INVALID_PAYLOAD'); // never echoes it
    const result = await this.notify.execute({
      actor: { type: 'SYSTEM', tenantId: event.tenantId, reason: REASON },
      sourceEventId: event.id,
      agentId: payload.data.agentId,
      provider: payload.data.provider ?? null,
    });
    if (result.isErr()) throw result.unwrapErr(); // the system is always allowed: an Err here is a bug, retried and then failed
  }
}
