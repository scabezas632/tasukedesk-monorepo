import type { Scheduler } from '../../shared/application/scheduler.js';
import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { TenantId } from '../../shared/kernel/tenant-id.js';
import type { BulletinRepository } from '../domain/bulletin.repository.js';
import { discardsAt } from '../domain/incident-alerts.js';
import type { AlertedIncident, AlertedIncidents } from './ports/alerted-incidents.js';

/** The scheduled task that discards a draft of the monitoring that nobody published (ADR-0173 §6). */
export const DISCARD_RECOVERED_DRAFT_TASK = 'bulletins.discard-recovered-draft';

/** When a draft is discarded by itself, as things are now; `null` for one that is not. */
const discardedAt = ({ bulletin, alerts }: AlertedIncident): Date | null => (alerts === null || !bulletin.discardsItself ? null : discardsAt(alerts));

/** Plans it for an incident whose alert just recovered, in the same unit of work. The task of a day that moved stays, and does nothing when it runs. */
export async function planDiscarding(scheduler: Pick<Scheduler, 'schedule'>, incident: AlertedIncident): Promise<void> {
  const runAt = discardedAt(incident);
  if (runAt === null) return;
  const bulletinId = incident.bulletin.id;
  await scheduler.schedule({ type: DISCARD_RECOVERED_DRAFT_TASK, payload: { bulletinId }, runAt, dedupeKey: `${DISCARD_RECOVERED_DRAFT_TASK}:${bulletinId}:${runAt.toISOString()}` });
}

export interface DiscardRecoveredDraftDeps {
  readonly bulletins: Pick<AlertedIncidents, 'findAlerted'> & Pick<BulletinRepository, 'save'>;
  readonly unitOfWork: UnitOfWork;
  readonly contexts: DomainContextFactory;
}

/**
 * ADR-0173 §6: «Un borrador recuperado que nadie publicó se descarta solo a las 24 horas y queda en el historial.» It looks again when the hour comes: an alert that fired since then,
 * or a person who published it or discarded it, leave it nothing to do.
 */
export class DiscardRecoveredDraft {
  constructor(private readonly deps: DiscardRecoveredDraftDeps) {}

  execute({ tenantId, bulletinId }: { readonly tenantId: TenantId; readonly bulletinId: string }): Promise<Result<void, ConcurrencyError>> {
    const { bulletins, unitOfWork, contexts } = this.deps;
    const ctx = contexts.create({ actor: { type: 'SYSTEM', tenantId, reason: 'recovered-draft' } });
    return unitOfWork.run(async (): Promise<Result<void, ConcurrencyError>> => {
      const found = await bulletins.findAlerted(bulletinId);
      const at = found.isNone() ? null : discardedAt(found.unwrap());
      if (at === null || at > ctx.now) return Ok(undefined);
      const { bulletin } = found.unwrap();
      bulletin.discard(ctx).unwrap();
      return bulletins.save(bulletin);
    });
  }
}
