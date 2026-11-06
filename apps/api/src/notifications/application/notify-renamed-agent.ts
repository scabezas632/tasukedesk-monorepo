import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { Clock } from '../../shared/kernel/clock.js';
import type { IdGenerator } from '../../shared/kernel/id-generator.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { AgentNotification, NotificationKind } from '../domain/agent-notification.js';
import type { AgentNotificationRepository } from '../domain/agent-notification.repository.js';
import { NotificationsNotAllowedError } from '../domain/notification.errors.js';

export interface NotifyRenamedAgentCommand {
  /** The system, in the tenant of the event. */
  readonly actor: ActorRef;
  /** The id of the `identity.agent-renamed` event: the dedupe key of the notice. */
  readonly sourceEventId: string;
  /** The renamed agent: the one recipient. */
  readonly agentId: string;
  /** The provider slug the name came from, or `null` when an admin renamed the agent (who did is not said: the audit has it). */
  readonly provider: string | null;
}

export interface NotifyRenamedAgentDeps {
  readonly notifications: AgentNotificationRepository;
  readonly clock: Clock;
  readonly ids: IdGenerator;
}

/**
 * ADR-0102 §3.6: tells an agent their display name changed, because it changes what customers read in the sender of a reply. The notice goes to the renamed agent
 * only and does not pass through `NotificationPolicy` (the organization's rules decide who hears of tickets, not of a person's own name). It has no ticket and no
 * name: the bell words it with the agent's current name and the provider. Idempotent per event, like every notice.
 */
export class NotifyRenamedAgent {
  constructor(private readonly deps: NotifyRenamedAgentDeps) {}

  async execute(command: NotifyRenamedAgentCommand): Promise<Result<void, NotificationsNotAllowedError>> {
    if (command.actor.type !== 'SYSTEM') return Err(new NotificationsNotAllowedError());
    const notice = AgentNotification.create(
      {
        id: this.deps.ids.next(),
        recipientId: command.agentId,
        kind: NotificationKind.AGENT_RENAMED,
        ticketId: null,
        ticketNumber: null,
        productId: null,
        slaClock: null,
        bounceCode: null,
        rename: { provider: command.provider },
        sourceEventId: command.sourceEventId,
      },
      this.deps.clock.now(),
    );
    await this.deps.notifications.add(notice);
    return Ok(undefined);
  }
}
