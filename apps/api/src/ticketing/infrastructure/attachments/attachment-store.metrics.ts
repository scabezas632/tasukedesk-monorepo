import { gauge } from '../../../shared/application/metrics.js';
import type { Metrics } from '../../../shared/application/metrics.js';
import type { AttachmentStoreReadiness } from './attachment-store.probe.js';

export const ATTACHMENT_STORE_UP = gauge(
  'tasuke_attachment_store_up',
  'Outcome of the last probe of the attachment store (write, read back, delete): 1 passed, 0 failed. The readiness checks run the probe.',
  {},
);

/** The gauge over the readiness of the store: no series before the first probe (at boot), then its last outcome. No query of its own. */
export function registerAttachmentStoreGauge(metrics: Metrics, readiness: Pick<AttachmentStoreReadiness, 'lastOutcome'>): void {
  metrics.gauge(ATTACHMENT_STORE_UP, () => {
    const outcome = readiness.lastOutcome();
    return Promise.resolve(outcome === undefined ? [] : [{ value: outcome === 'PASSED' ? 1 : 0, labels: {} }]);
  });
}
