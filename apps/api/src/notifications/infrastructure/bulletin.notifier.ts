import type { BulletinNotice, BulletinNotifier, IncidentDraftNotice, MaintenanceNotice } from '../../bulletins/application/ports/bulletin.notifier.js';
import type { Clock } from '../../shared/kernel/clock.js';
import type { IdGenerator } from '../../shared/kernel/id-generator.js';
import { storeNotice } from '../application/record-notice.js';
import type { NoticeAnnouncing } from '../application/record-notice.js';
import { AgentNotification, NotificationKind } from '../domain/agent-notification.js';
import type { NewAgentNotification } from '../domain/agent-notification.js';
import type { AgentNotificationRepository } from '../domain/agent-notification.repository.js';

export interface BulletinNotifierDeps {
  readonly notifications: AgentNotificationRepository;
  readonly clock: Clock;
  readonly ids: IdGenerator;
  readonly announcing: NoticeAnnouncing;
}

/** Implements the bulletins port `BulletinNotifier` (ADR-0173 §2, §6). The task takes the place of the event that other notices come from: it may run again, and tells each of them once. */
export class NotificationsBulletinNotifier implements BulletinNotifier {
  constructor(private readonly deps: BulletinNotifierDeps) {}

  remind({ title, moment, ...notice }: MaintenanceNotice): Promise<void> {
    return this.tell(notice, 'maintenance-reminder', { kind: NotificationKind.MAINTENANCE_DUE, maintenance: { bulletinId: notice.bulletinId, title, moment } });
  }

  announce({ components, groups, since, ...notice }: IncidentDraftNotice): Promise<void> {
    return this.tell(notice, 'incident-drafted', { kind: NotificationKind.INCIDENT_DRAFTED, incident: { bulletinId: notice.bulletinId, components, groups, since } });
  }

  private async tell({ tenantId, taskId, recipientIds }: BulletinNotice, reason: string, about: Pick<NewAgentNotification, 'kind' | 'maintenance' | 'incident'>): Promise<void> {
    const { notifications, clock, ids, announcing } = this.deps;
    for (const recipientId of recipientIds) {
      const notice = AgentNotification.create({ id: ids.next(), recipientId, ticketId: null, ticketNumber: null, productId: null, slaClock: null, bounceCode: null, sourceEventId: taskId, ...about }, clock.now());
      await storeNotice(notifications, announcing, notice, { actor: { type: 'SYSTEM', tenantId, reason }, sourceEventId: taskId });
    }
  }
}
