import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import type { Option, Result } from '../../shared/kernel/result.js';
import type { MonitoredService } from './monitored-service.js';

export interface MonitoredServiceRepository {
  findById(id: string): Promise<Option<MonitoredService>>;
  /** Those of these names that are in the table, whatever the case they are written in. */
  findByNames(names: readonly string[]): Promise<readonly MonitoredService[]>;
  count(): Promise<number>;
  /**
   * Aggregate + outbox rows, one transaction; one that was removed is deleted. `Err(ConcurrencyError)` on a stale write, and when somebody saved another one with its name first.
   */
  save(service: MonitoredService): Promise<Result<void, ConcurrencyError>>;
  /** Keeps one that an alert brought, unless there is one with its name already. Two alerts at once may bring the same one. */
  keepArrived(service: MonitoredService): Promise<void>;
  /** An alert of a connection named those services at a moment; an earlier one that is written later changes nothing. It is no decision of anybody, so their versions stay. */
  recordAlert(names: readonly string[], alert: { readonly at: Date; readonly connectionId: string }): Promise<void>;
}
