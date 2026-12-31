import type { BulletinNotifier, IncidentDraftNotice, MaintenanceNotice } from '../../bulletins/application/ports/bulletin.notifier.js';
import { NotificationKind } from '../domain/agent-notification.js';
import { tellEach } from './tell-each.js';
import type { TellEachDeps } from './tell-each.js';

/** Implements the bulletins port `BulletinNotifier` (ADR-0173 §2, §6). */
export class NotificationsBulletinNotifier implements BulletinNotifier {
  constructor(private readonly deps: TellEachDeps) {}

  remind({ title, moment, ...notice }: MaintenanceNotice): Promise<void> {
    return tellEach(this.deps, notice, 'maintenance-reminder', { kind: NotificationKind.MAINTENANCE_DUE, maintenance: { bulletinId: notice.bulletinId, title, moment } });
  }

  announce({ components, groups, since, ...notice }: IncidentDraftNotice): Promise<void> {
    return tellEach(this.deps, notice, 'incident-drafted', { kind: NotificationKind.INCIDENT_DRAFTED, incident: { bulletinId: notice.bulletinId, components, groups, since } });
  }
}
