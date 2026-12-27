import type { Option } from '../../../shared/kernel/result.js';
import type { MonitoringTool } from '../../domain/monitoring-connection.js';

/** What is read of a connection to show it: never the hash of a key, which is not even asked of the store (golden rule 10). */
export interface MonitoringConnectionRow {
  readonly id: string;
  readonly tool: MonitoringTool;
  readonly name: string;
  readonly serviceLabel: string | null;
  /** The part of the key that finds it: not a secret. */
  readonly keyPrefix: string;
  readonly keyCreatedAt: Date;
  /** Until when the key before this one was left working, a moment that may have passed. `null`: there is none. */
  readonly previousKeyValidUntil: Date | null;
  readonly createdBy: string;
  readonly createdAt: Date;
  /** When a signal last arrived with a key of it, one that was ignored too. */
  readonly lastSignalAt: Date | null;
  readonly revokedAt: Date | null;
}

/** How many revoked connections the list shows, the newest: those in use are bounded by `MAX_MONITORING_CONNECTIONS`. */
export const LISTED_REVOKED_CONNECTIONS = 50;

export interface MonitoringConnectionReader {
  /** The ones in use, then the last `LISTED_REVOKED_CONNECTIONS` revoked; each part, the newest first. */
  list(): Promise<readonly MonitoringConnectionRow[]>;
  find(id: string): Promise<Option<MonitoringConnectionRow>>;
  /** How each of those is called, however long ago it was revoked. */
  namesOf(ids: readonly string[]): Promise<ReadonlyMap<string, string>>;
}
