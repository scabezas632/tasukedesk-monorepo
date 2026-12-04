import { NOTIFICATIONS_AGENT_NOTIFIED } from '@tasuke/contracts';
import type { EventRecorder } from '../../shared/application/event-recorder.js';
import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import { eventOf } from '../../shared/kernel/event-factory.js';
import { Ok } from '../../shared/kernel/result.js';
import type { AgentNotification } from '../domain/agent-notification.js';
import type { AgentNotificationRepository } from '../domain/agent-notification.repository.js';

/**
 * What storing a notice needs to announce it (ADR-0140 §3): the same unit of work the store joins, the recorder of the event and the factory of its context. The
 * use cases that store notices take it as one value, so the step is wired once.
 */
export interface NoticeAnnouncing {
  readonly events: EventRecorder;
  readonly unitOfWork: UnitOfWork;
  readonly contexts: DomainContextFactory;
}

export interface StoredNoticeSource {
  /** The system, in the tenant of the notice: the actor of the event. */
  readonly actor: ActorRef;
  /** The event that caused the notice: the causation of the event of the notice. */
  readonly sourceEventId: string;
}

/**
 * The one way a use case stores a personal notice (ADR-0140 §3): the notice and, when it is NEW, the event `notifications.agent-notified` (ids and the kind only) are
 * one unit of work, so no notice exists without its event and a redelivered source event records nothing twice. Says whether the notice was stored. Without `announcing`
 * (a use case built for a test that does not read the events) it only stores.
 */
export async function storeNotice(notifications: AgentNotificationRepository, announcing: NoticeAnnouncing | undefined, notice: AgentNotification, source: StoredNoticeSource): Promise<boolean> {
  if (announcing === undefined) return notifications.add(notice);
  const stored = await announcing.unitOfWork.run(async () => {
    const added = await notifications.add(notice);
    if (added) {
      const ctx = announcing.contexts.create({ actor: source.actor, causationId: source.sourceEventId });
      await announcing.events.record([
        eventOf(NOTIFICATIONS_AGENT_NOTIFIED, { type: 'AgentNotification', id: notice.id, productId: notice.productId }, { noticeId: notice.id, recipientId: notice.recipientId, kind: notice.kind }, ctx),
      ]);
    }
    return Ok(added);
  });
  return stored.unwrap();
}
