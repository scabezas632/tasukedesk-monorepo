import { createHash } from 'node:crypto';
import type { GeneratedMonitoringKey, MonitoringKeySecrets } from '../../src/bulletins/application/ports/monitoring-key-secrets.js';
import type { MonitoringKey } from '../../src/bulletins/domain/monitoring-connection.js';

const KEY_FORMAT = /^tsm_([0-9a-f]{16})_([A-Za-z0-9_-]{43})$/;

/** Deterministic keys (a counter) with the real `tsm_` format, so application tests need no randomness and no infrastructure. */
export class FakeMonitoringKeySecrets implements MonitoringKeySecrets {
  private counter = 0;

  generate(): GeneratedMonitoringKey {
    this.counter += 1;
    const prefix = this.counter.toString(16).padStart(16, '0');
    const secret = `fake-secret-${this.counter}`.padEnd(43, 'x');
    return { plaintext: `tsm_${prefix}_${secret}`, prefix, secretHash: createHash('sha256').update(secret).digest('hex') };
  }

  parse(presented: string): MonitoringKey | undefined {
    const match = KEY_FORMAT.exec(presented);
    return match === null ? undefined : { prefix: match[1] as string, secretHash: createHash('sha256').update(match[2] as string).digest('hex') };
  }

  matches(presentedHash: string, storedHash: string): boolean {
    return presentedHash === storedHash;
  }
}
