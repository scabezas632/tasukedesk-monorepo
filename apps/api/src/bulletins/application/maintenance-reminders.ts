import type { Scheduler } from '../../shared/application/scheduler.js';
import type { TenantId } from '../../shared/kernel/tenant-id.js';
import type { Bulletin, MaintenanceReminder } from '../domain/bulletin.js';
import type { BulletinRepository } from '../domain/bulletin.repository.js';
import type { BulletinPublishers } from './ports/bulletin-publishers.js';
import type { BulletinNotifier } from './ports/bulletin.notifier.js';

/** The scheduled task of one hour of a maintenance (ADR-0173 §2). */
export const MAINTENANCE_REMINDER_TASK = 'bulletins.maintenance-reminder';

/**
 * Plans the reminders of a bulletin that was just saved, in the same unit of work. The task of an hour that moved stays, and says nothing when it runs. An hour that passed has
 * none: whoever writes it is looking at it.
 */
export async function planReminders(scheduler: Pick<Scheduler, 'schedule'>, bulletin: Bulletin, now: Date): Promise<void> {
  for (const { moment, at } of bulletin.reminders) {
    if (at <= now) continue;
    const payload = { bulletinId: bulletin.id, moment, at: at.toISOString() };
    await scheduler.schedule({ type: MAINTENANCE_REMINDER_TASK, payload, runAt: at, dedupeKey: `${MAINTENANCE_REMINDER_TASK}:${payload.bulletinId}:${moment}:${payload.at}` });
  }
}

export interface RemindOfMaintenanceCommand {
  readonly tenantId: TenantId;
  /** Whoever is told is told once by each task, however many times it runs. */
  readonly taskId: string;
  readonly bulletinId: string;
  readonly moment: MaintenanceReminder['moment'];
  /** The hour the task was planned for. */
  readonly at: Date;
}

export interface RemindOfMaintenanceDeps {
  readonly bulletins: Pick<BulletinRepository, 'findById'>;
  readonly publishers: BulletinPublishers;
  readonly notifier: Pick<BulletinNotifier, 'remind'>;
}

/**
 * ADR-0173 §2: «Una mantención no cambia de etapa sola. Al llegar la hora, el panel lo recuerda a quien publica.» Who published it, or, once they no longer publish, everybody who
 * does: somebody has to tell the customers. It says nothing of an hour the maintenance no longer has, nor of what somebody already said.
 */
export class RemindOfMaintenance {
  constructor(private readonly deps: RemindOfMaintenanceDeps) {}

  async execute({ tenantId, taskId, bulletinId, moment, at }: RemindOfMaintenanceCommand): Promise<void> {
    const found = await this.deps.bulletins.findById(bulletinId);
    if (found.isNone()) return;
    const bulletin = found.unwrap();
    if (!bulletin.reminders.some((reminder) => reminder.moment === moment && reminder.at.getTime() === at.getTime())) return;
    const publishers = await this.deps.publishers.publisherIds();
    const recipientIds = publishers.filter((id) => id === bulletin.publishedBy);
    await this.deps.notifier.remind({ tenantId, taskId, bulletinId, title: bulletin.toSnapshot().title, moment, recipientIds: recipientIds.length === 0 ? publishers : recipientIds });
  }
}
