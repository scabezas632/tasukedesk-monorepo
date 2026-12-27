import type { MonitoringKey } from '../../domain/monitoring-connection.js';

export interface GeneratedMonitoringKey extends MonitoringKey {
  /** `tsm_<prefix>_<secret>`. Shown once to who created or changed it; never stored, never logged. */
  readonly plaintext: string;
}

/** Everything that touches the material of the keys of the monitoring tools (ADR-0173 §6): random generation, hashing and constant-time comparison. */
export interface MonitoringKeySecrets {
  generate(): GeneratedMonitoringKey;
  /** `undefined` when the value is not shaped like one of these keys (nothing is looked up for it): an API key or a personal access token never is one. */
  parse(presented: string): MonitoringKey | undefined;
  /** Constant time. */
  matches(presentedHash: string, storedHash: string): boolean;
}
