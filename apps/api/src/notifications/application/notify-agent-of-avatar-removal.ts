import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { Clock } from '../../shared/kernel/clock.js';
import type { IdGenerator } from '../../shared/kernel/id-generator.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { AgentNotification, NotificationKind } from '../domain/agent-notification.js';
import type { AvatarRemovalNoticeReason } from '../domain/agent-notification.js';
import type { AgentNotificationRepository } from '../domain/agent-notification.repository.js';
import { NotificationsNotAllowedError } from '../domain/notification.errors.js';
import type { NoticeAnnouncing } from './record-notice.js';
import { storeNotice } from './record-notice.js';

export interface NotifyAgentOfAvatarRemovalCommand {
  /** The system, in the tenant of the event. */
  readonly actor: ActorRef;
  /** The id of the `identity.agent-avatar-removed` event: the dedupe key of the notice. */
  readonly sourceEventId: string;
  /** The agent whose image was removed: the one recipient. */
  readonly agentId: string;
  /** Who removed it, when an administrator did; `null` when the agent did, or the erasure of a deactivation or a reactivation (ADR-0102 §9.2). */
  readonly removedBy: string | null;
  /** The administrator's reason, a closed set; `null` exactly when `removedBy` is. */
  readonly reason: AvatarRemovalNoticeReason | null;
}

export interface NotifyAgentOfAvatarRemovalDeps {
  readonly notifications: AgentNotificationRepository;
  readonly clock: Clock;
  readonly ids: IdGenerator;
  /**
   * ADR-0140 §3: what announces every new notice (`notifications.agent-notified`). The module always wires it; only a test that does not read the events leaves it out.
   */
  readonly announcing?: NoticeAnnouncing;
}

/**
 * ADR-0102 §2.10: tells an agent that an administrator removed their image, and why, so the change is never a surprise. Only a removal by ANOTHER agent with a reason
 * is told: the agent removing their own image (from the profile or, as an admin, through the administration route) and the system's erasures are not. Like
 * `AGENT_RENAMED` (§3.6) it reaches the agent alone, outside the organization's rules, and carries no ticket, no name and no image: only the reason, which the bell
 * words. Who removed it is not said (the audit has it). Idempotent per event, like every notice.
 */
export class NotifyAgentOfAvatarRemoval {
  constructor(private readonly deps: NotifyAgentOfAvatarRemovalDeps) {}

  async execute(command: NotifyAgentOfAvatarRemovalCommand): Promise<Result<{ readonly notified: boolean }, NotificationsNotAllowedError>> {
    if (command.actor.type !== 'SYSTEM') return Err(new NotificationsNotAllowedError());
    if (command.reason === null || command.removedBy === null || command.removedBy === command.agentId) return Ok({ notified: false });
    const notice = AgentNotification.create(
      {
        id: this.deps.ids.next(),
        recipientId: command.agentId,
        kind: NotificationKind.AGENT_AVATAR_REMOVED,
        ticketId: null,
        ticketNumber: null,
        productId: null,
        slaClock: null,
        bounceCode: null,
        avatarRemoval: { reason: command.reason },
        sourceEventId: command.sourceEventId,
      },
      this.deps.clock.now(),
    );
    await storeNotice(this.deps.notifications, this.deps.announcing, notice, { actor: command.actor, sourceEventId: command.sourceEventId });
    return Ok({ notified: true });
  }
}
