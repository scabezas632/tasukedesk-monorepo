import type { TenantId } from '../../../shared/kernel/tenant-id.js';
import type { RequestDay } from '../../domain/deadline.js';

/** What an officer is told of a request that is about to be due (ADR-0191 §1). Never who asked. */
export interface RequestDueNotice {
  readonly tenantId: TenantId;
  /** The task that tells it: each of them is told once by it. */
  readonly taskId: string;
  readonly requestId: string;
  /** `PRI-12`. */
  readonly number: string;
  readonly dueOn: RequestDay;
  readonly recipientIds: readonly string[];
}

/** What an officer is told of an erasure that was confirmed (ADR-0191 §4). Never whose it is. */
export interface ErasureNotice {
  readonly tenantId: TenantId;
  /** The task that tells it: each of them is told once by it. */
  readonly taskId: string;
  readonly requestId: string;
  /** `PRI-12`. */
  readonly number: string;
  /** `BLOCKED`: it did not start, because a ticket was opened again. `STOPPED`: it needs somebody. `FINISHED`: the person has to be told. */
  readonly outcome: 'BLOCKED' | 'STOPPED' | 'FINISHED';
  readonly recipientIds: readonly string[];
}

/** Implemented by the notifications context: a personal notice to each agent. Never to the person who asked. */
export interface PrivacyNotifier {
  remind(notice: RequestDueNotice): Promise<void>;
  tellErasure(notice: ErasureNotice): Promise<void>;
}
