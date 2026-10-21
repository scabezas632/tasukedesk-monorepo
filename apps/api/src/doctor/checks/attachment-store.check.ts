import type { AppLogger } from '../../shared/application/app-logger.js';
import type { Clock } from '../../shared/kernel/clock.js';
import { AttachmentStoreProbeError, AttachmentStoreReadiness } from '../../ticketing/infrastructure/attachments/attachment-store.probe.js';
import type { AttachmentStoreProbe } from '../../ticketing/infrastructure/attachments/attachment-store.probe.js';
import { DoctorStatus, finding } from '../doctor-finding.js';
import type { DoctorFinding } from '../doctor-finding.js';

/** The report says what failed: the readiness logger has nothing to add. */
const SILENT: AppLogger = { info: () => undefined, warn: () => undefined, error: () => undefined };

/**
 * The attachment store's own readiness probe (ADR-0049 §1), with its timeout: it writes, reads back and deletes an object of its own, and its error names the
 * bucket and the missing permission (`s3:PutObject`), never a credential. During a change of store (ADR-0072 §4) the probe covers both stores, and the error
 * says which one failed.
 */
export async function checkAttachmentStore(
  store: AttachmentStoreProbe,
  options: { readonly store: string; readonly previousStore?: string; readonly clock: Clock; readonly timeoutMs: number },
): Promise<DoctorFinding[]> {
  const stores = { store: options.store, ...(options.previousStore === undefined ? {} : { previousStore: options.previousStore }) };
  try {
    await new AttachmentStoreReadiness(store, options.clock, SILENT, { timeoutMs: options.timeoutMs }).check();
  } catch (error) {
    const failure = error instanceof AttachmentStoreProbeError ? error : new AttachmentStoreProbeError('ATTACHMENT_STORE_UNAVAILABLE', 'The attachment store failed its probe');
    return [
      finding('attachments', DoctorStatus.FAIL, 'ATTACHMENT_STORE_FAILED', {
        ...stores,
        probeCode: failure.code,
        detail: failure.message,
        ...(failure.permission !== undefined && { permission: failure.permission }),
      }),
    ];
  }
  return [finding('attachments', DoctorStatus.OK, 'ATTACHMENT_STORE_READY', stores)];
}
