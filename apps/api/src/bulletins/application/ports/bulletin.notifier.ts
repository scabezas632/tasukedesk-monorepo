import type { TenantId } from '../../../shared/kernel/tenant-id.js';
import type { FewNames } from '../../domain/few-names.js';

/** What who publishes is told of a bulletin. */
export interface BulletinNotice {
  readonly tenantId: TenantId;
  /** The task that tells it: each of them is told once by it. */
  readonly taskId: string;
  readonly bulletinId: string;
  readonly recipientIds: readonly string[];
}

/** An hour of a maintenance came, and somebody has to say what happened (ADR-0173 §2). */
export interface MaintenanceNotice extends BulletinNotice {
  /** As the customers read it: for the panel only. */
  readonly title: string;
  readonly moment: 'START' | 'END';
}

/** An alert left a draft, and somebody has to decide whether the customers are told (ADR-0173 §6). Never the services it named. */
export interface IncidentDraftNotice extends BulletinNotice {
  /** As the customers call them: for the panel only. None while nobody said what the services of the alert affect. */
  readonly components: FewNames;
  /** Of those components. */
  readonly groups: FewNames;
  readonly since: Date;
}

/** Implemented by the notifications context: a personal notice to each agent. Never to a customer. */
export interface BulletinNotifier {
  remind(notice: MaintenanceNotice): Promise<void>;
  announce(notice: IncidentDraftNotice): Promise<void>;
}
