import type { AppLogger } from '../../shared/application/app-logger.js';
import { TaskOutcome } from '../../shared/application/scheduled-task-handler.js';
import type { ScheduleTask } from '../../shared/application/scheduler.js';
import type { Clock } from '../../shared/kernel/clock.js';
import type { TenantId } from '../../shared/kernel/tenant-id.js';
import { ScanStatus } from '../domain/attachment.js';
import type { Attachment } from '../domain/attachment.js';
import type { AttachmentRepository } from '../domain/attachment.repository.js';
import type { AttachmentStore } from './ports/attachment.store.js';
import { MalwareScannerUnavailable } from './ports/malware.scanner.js';
import type { MalwareScanner } from './ports/malware.scanner.js';

/** The scheduler task that scans the files an antivirus that did not answer left held (ADR-0193 §3). Its payload is empty: it works on the organization it runs in. */
export const SCAN_HELD_ATTACHMENTS_TASK = 'ticketing.scan-held-attachments';

/** How many files one run scans before it lets another task run (it is rescheduled at once when there are more). */
export const SCAN_BATCH = 20;

const MIN_WAIT_MS = 60_000;
/** The longest wait while the antivirus does not answer, and how often an organization that had a held file looks again. */
const MAX_WAIT_MS = 15 * 60_000;

/** The task, due a minute after `heldAt`. One per organization at a time (dedupe key): with one pending, a new held file waits for its run, 15 minutes at most. */
export const scanHeldTaskOf = (heldAt: Date): ScheduleTask => ({
  type: SCAN_HELD_ATTACHMENTS_TASK,
  payload: {},
  runAt: new Date(heldAt.getTime() + MIN_WAIT_MS),
  dedupeKey: SCAN_HELD_ATTACHMENTS_TASK,
});

/**
 * ADR-0193 §2: what the scanner says of a file nobody is there to send again (an e-mail's, an import's). A scanner that does not answer leaves it `PENDING`:
 * the message enters, and `ScanHeldAttachments` scans the file later. Never `NOT_SCANNED`, which would let it out unseen (ADR-0111 §3).
 */
export async function scanOrHold(scanner: MalwareScanner, content: Uint8Array): Promise<ScanStatus> {
  try {
    return await scanner.scan(content);
  } catch (error) {
    if (error instanceof MalwareScannerUnavailable) return ScanStatus.PENDING;
    throw error;
  }
}

export interface ScanHeldAttachmentsDeps {
  readonly attachments: AttachmentRepository;
  readonly store: AttachmentStore;
  readonly scanner: MalwareScanner;
  readonly clock: Clock;
  readonly logger: AppLogger;
}

/**
 * Scans the held files of the organization of the run, oldest first and one at a time (each is read whole), and keeps what the scanner says. With no antivirus
 * any more they become `NOT_SCANNED`: nobody is left with a file blocked by a scanner that is gone. The change is conditional, so a file the retention took
 * meanwhile stays as it is. A file that fails on its own (a store fault, bytes that are not there) stays held and does not stop the others.
 *
 * It answers when to run again, and never gives up: while the scanner does not answer, after as long as it has waited already, from 1 to 15 minutes, without
 * spending an attempt; at once when a batch was full. With nothing held it looks again in 15 minutes and is never "completed": a file held while this run
 * decides would find the task still running, schedule nothing, and stay blocked.
 */
export class ScanHeldAttachments {
  constructor(private readonly deps: ScanHeldAttachmentsDeps) {}

  async execute(tenantId: TenantId, waitingSince?: Date): Promise<TaskOutcome> {
    const { attachments, clock, logger } = this.deps;
    const held = await attachments.findHeldByScan(SCAN_BATCH);
    let settled = 0;
    let left = 0;
    for (const attachment of held) {
      try {
        if (await this.settle(tenantId, attachment)) settled += 1;
        else left += 1;
      } catch (error) {
        left += 1;
        if (error instanceof MalwareScannerUnavailable) break; // it would not answer for the others either
        logger.warn('held_attachment_scan_failed', { attachmentId: attachment.id });
      }
    }
    const now = clock.now();
    const after = (ms: number): Date => new Date(now.getTime() + ms);
    if (held.length > 0) logger.info('held_attachments_scanned', { settled, left });
    if (left === 0) return TaskOutcome.rescheduled(held.length === SCAN_BATCH ? now : after(MAX_WAIT_MS));
    if (settled > 0) return TaskOutcome.rescheduled(after(MIN_WAIT_MS)); // it answered: the wait starts over
    const waited = waitingSince === undefined ? 0 : now.getTime() - waitingSince.getTime();
    return TaskOutcome.deferred(after(Math.min(Math.max(waited, MIN_WAIT_MS), MAX_WAIT_MS)));
  }

  /** Whether the file is no longer held: the scanner answered, or the retention took it first. */
  private async settle(tenantId: TenantId, attachment: Attachment): Promise<boolean> {
    const { attachments, store, scanner, logger } = this.deps;
    const stored = await store.open({ tenantId, attachmentId: attachment.id });
    if (stored.isNone()) {
      logger.warn('held_attachment_without_bytes', { attachmentId: attachment.id });
      return false;
    }
    const parts: Uint8Array[] = [];
    for await (const part of stored.unwrap()) parts.push(part);
    const status = await scanner.scan(Buffer.concat(parts));
    if (status === ScanStatus.PENDING) return false; // the scanner is still at it
    if (status === ScanStatus.INFECTED) logger.warn('held_attachment_infected', { attachmentId: attachment.id });
    await attachments.settleScan(attachment.id, status);
    return true;
  }
}
