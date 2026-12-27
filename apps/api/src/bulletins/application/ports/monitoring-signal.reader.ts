import type { SignalContent } from '../../domain/monitoring-signal.js';

export interface MonitoringSignalReader {
  /** What the message of a tool says, bounded; `undefined` when it cannot be read. `serviceLabel`: the label that names the service in the original format of some tools. */
  read(message: Uint8Array, serviceLabel: string): SignalContent | undefined;
}
