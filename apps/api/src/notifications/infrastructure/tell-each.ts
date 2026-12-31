import type { Clock } from '../../shared/kernel/clock.js';
import type { IdGenerator } from '../../shared/kernel/id-generator.js';
import type { TenantId } from '../../shared/kernel/tenant-id.js';
import { storeNotice } from '../application/record-notice.js';
import type { NoticeAnnouncing } from '../application/record-notice.js';
import { AgentNotification } from '../domain/agent-notification.js';
import type { NewAgentNotification } from '../domain/agent-notification.js';
import type { AgentNotificationRepository } from '../domain/agent-notification.repository.js';

export interface TellEachDeps {
  readonly notifications: AgentNotificationRepository;
  readonly clock: Clock;
  readonly ids: IdGenerator;
  readonly announcing: NoticeAnnouncing;
}

/** Whom a scheduled task tells something that has no ticket. */
export interface TaskNotice {
  readonly tenantId: TenantId;
  readonly taskId: string;
  readonly recipientIds: readonly string[];
}

/** One notice to each agent. The task takes the place of the event that other notices come from: it may run again, and tells each of them once. */
export async function tellEach({ notifications, clock, ids, announcing }: TellEachDeps, { tenantId, taskId, recipientIds }: TaskNotice, reason: string, about: Pick<NewAgentNotification, 'kind' | 'maintenance' | 'incident' | 'personalDataRequest' | 'personalDataErasure'>): Promise<void> {
  for (const recipientId of recipientIds) {
    const notice = AgentNotification.create({ id: ids.next(), recipientId, ticketId: null, ticketNumber: null, productId: null, slaClock: null, bounceCode: null, sourceEventId: taskId, ...about }, clock.now());
    await storeNotice(notifications, announcing, notice, { actor: { type: 'SYSTEM', tenantId, reason }, sourceEventId: taskId });
  }
}
