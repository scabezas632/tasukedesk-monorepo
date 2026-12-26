import type { MaintenanceNotice, MaintenanceNotifier } from '../../bulletins/application/ports/maintenance.notifier.js';
import type { Clock } from '../../shared/kernel/clock.js';
import type { IdGenerator } from '../../shared/kernel/id-generator.js';
import { storeNotice } from '../application/record-notice.js';
import type { NoticeAnnouncing } from '../application/record-notice.js';
import { AgentNotification, NotificationKind } from '../domain/agent-notification.js';
import type { AgentNotificationRepository } from '../domain/agent-notification.repository.js';

export interface MaintenanceNotifierDeps {
  readonly notifications: AgentNotificationRepository;
  readonly clock: Clock;
  readonly ids: IdGenerator;
  readonly announcing: NoticeAnnouncing;
}

/** Implements the bulletins port `MaintenanceNotifier` (ADR-0173 §2). The task takes the place of the event that other notices come from: it may run again, and tells each of them once. */
export class NotificationsMaintenanceNotifier implements MaintenanceNotifier {
  constructor(private readonly deps: MaintenanceNotifierDeps) {}

  async remind({ tenantId, taskId, recipientIds, bulletinId, title, moment }: MaintenanceNotice): Promise<void> {
    const { notifications, clock, ids, announcing } = this.deps;
    const about = { kind: NotificationKind.MAINTENANCE_DUE, ticketId: null, ticketNumber: null, productId: null, slaClock: null, bounceCode: null, maintenance: { bulletinId, title, moment }, sourceEventId: taskId };
    for (const recipientId of recipientIds) {
      const notice = AgentNotification.create({ id: ids.next(), recipientId, ...about }, clock.now());
      await storeNotice(notifications, announcing, notice, { actor: { type: 'SYSTEM', tenantId, reason: 'maintenance-reminder' }, sourceEventId: taskId });
    }
  }
}
