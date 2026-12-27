import type { Scheduler } from '../../shared/application/scheduler.js';
import type { TenantId } from '../../shared/kernel/tenant-id.js';
import type { BulletinRepository } from '../domain/bulletin.repository.js';
import { fewNames } from '../domain/few-names.js';
import { beginsToFail } from '../domain/incident-alerts.js';
import type { ServiceCatalogRepository } from '../domain/service-catalog.repository.js';
import type { AlertedIncident } from './ports/alerted-incidents.js';
import type { BulletinPublishers } from './ports/bulletin-publishers.js';
import type { BulletinNotifier } from './ports/bulletin.notifier.js';

/** The scheduled task that tells who publishes that an alert left a draft (ADR-0173 §6). */
export const ANNOUNCE_DRAFT_TASK = 'bulletins.announce-draft';

/**
 * Plans it for an incident that an alert is of from `at` on, in the same unit of work. `alerts` are those it had before: only a draft whose alerts begin to fire is news. The
 * customers already know of a published one.
 */
export async function planAnnouncing(scheduler: Pick<Scheduler, 'schedule'>, { bulletin, alerts }: AlertedIncident, at: Date): Promise<void> {
  if (!bulletin.isDraft || !beginsToFail(alerts, at)) return;
  const payload = { bulletinId: bulletin.id, since: at.toISOString() };
  await scheduler.schedule({ type: ANNOUNCE_DRAFT_TASK, payload, runAt: at, dedupeKey: `${ANNOUNCE_DRAFT_TASK}:${payload.bulletinId}:${payload.since}` });
}

export interface AnnounceDraftCommand {
  readonly tenantId: TenantId;
  /** Whoever is told is told once by each task, however many times it runs. */
  readonly taskId: string;
  readonly bulletinId: string;
  /** When its alerts began to fire. */
  readonly since: Date;
}

export interface AnnounceDraftDeps {
  readonly bulletins: Pick<BulletinRepository, 'findById'>;
  readonly catalogs: Pick<ServiceCatalogRepository, 'findByTenant'>;
  readonly publishers: BulletinPublishers;
  readonly notifier: Pick<BulletinNotifier, 'announce'>;
}

/** ADR-0173 §6: «Crea un borrador y avisa a quien publica.» It says nothing of one that somebody published or discarded meanwhile: they already know. */
export class AnnounceDraft {
  constructor(private readonly deps: AnnounceDraftDeps) {}

  async execute({ tenantId, taskId, bulletinId, since }: AnnounceDraftCommand): Promise<void> {
    const found = await this.deps.bulletins.findById(bulletinId);
    if (found.isNone() || !found.unwrap().isDraft) return;
    const catalog = await this.deps.catalogs.findByTenant(tenantId);
    const components = found.unwrap().toSnapshot().components.flatMap(({ componentId }) => (catalog.isNone() ? [] : (catalog.unwrap().describe(componentId) ?? [])));
    await this.deps.notifier.announce({
      ...{ tenantId, taskId, bulletinId, since, recipientIds: await this.deps.publishers.publisherIds() },
      components: fewNames(components.map(({ name }) => name)),
      groups: fewNames(components.flatMap(({ groupName }) => groupName ?? [])),
    });
  }
}
