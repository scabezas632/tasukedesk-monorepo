import type { TenantId } from '../../../shared/kernel/tenant-id.js';

/** An hour of a maintenance came, and somebody has to say what happened (ADR-0173 §2). */
export interface MaintenanceNotice {
  readonly tenantId: TenantId;
  /** The task that tells it: each of them is told once by it. */
  readonly taskId: string;
  readonly bulletinId: string;
  /** As the customers read it: for the panel only. */
  readonly title: string;
  readonly moment: 'START' | 'END';
  readonly recipientIds: readonly string[];
}

/** Implemented by the notifications context: a personal notice to each agent. Never to a customer. */
export interface MaintenanceNotifier {
  remind(notice: MaintenanceNotice): Promise<void>;
}
