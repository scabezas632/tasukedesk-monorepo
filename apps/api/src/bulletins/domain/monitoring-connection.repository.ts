import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import type { Option, Result } from '../../shared/kernel/result.js';
import type { MonitoringConnection } from './monitoring-connection.js';

export interface MonitoringConnectionRepository {
  findById(id: string): Promise<Option<MonitoringConnection>>;
  /** The connection one of whose two keys, the one it has or the previous one, has this prefix. Whether that key still works, the connection says. */
  findByKeyPrefix(prefix: string): Promise<Option<MonitoringConnection>>;
  /** How many are not revoked. */
  countInUse(): Promise<number>;
  /** Aggregate + outbox rows, one transaction, with where each new key is found before its organization is known. `Err(ConcurrencyError)` on a stale write. */
  save(connection: MonitoringConnection): Promise<Result<void, ConcurrencyError>>;
}
