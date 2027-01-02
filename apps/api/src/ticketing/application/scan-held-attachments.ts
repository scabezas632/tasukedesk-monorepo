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

/** ADR-0193 §3: how many times a scanner that works may not finish with a file before the file is one it cannot look into. */
export const SCAN_ATTEMPTS = 5;

/** The shortest wait, and how often an organization that had a held file looks again: a customer may be waiting for theirs (ADR-0194 §5). */
const MIN_WAIT_MS = 60_000;
/** The longest wait while the antivirus does not answer. */
const MAX_WAIT_MS = 15 * 60_000;

/** The task, due a minute after `heldAt`. One per organization at a time (dedupe key): with one pending, a new held file waits for its run, 15 minutes at most. */
export const scanHeldTaskOf = (heldAt: Date): ScheduleTask => ({
  type: SCAN_HELD_ATTACHMENTS_TASK,
  payload: {},
  runAt: new Date(heldAt.getTime() + MIN_WAIT_MS),
  dedupeKey: SCAN_HELD_ATTACHMENTS_TASK,
});

/** What the files of one e-mail, of one imported ticket or of one answer to the public page share while they are scanned. */
export interface ScanRound {
  /** The scanner already left one of them without an answer. */
  unanswered?: boolean;
}

/**
 * ADR-0193 §2, ADR-0194 §1: what the scanner says of a file that comes in (a customer's, an e-mail's, an import's). A scanner that does not answer leaves it
 * `PENDING`: the message enters, and `ScanHeldAttachments` scans the file later. Never `NOT_SCANNED`, which would let it out unseen (ADR-0111 §3). The rest of the
 * `round` is then held without asking: ten files would wait for ten timeouts, and the message with them.
 */
export async function scanOrHold(scanner: MalwareScanner, file: { readonly id: string; readonly content: Uint8Array }, round: ScanRound): Promise<ScanStatus> {
  if (round.unanswered === true) return ScanStatus.PENDING;
  try {
    return await scanner.scan(file.content, file.id);
  } catch (error) {
    if (!(error instanceof MalwareScannerUnavailable)) throw error;
    round.unanswered = true;
    return ScanStatus.PENDING;
  }
}

export interface ScanHeldAttachmentsDeps {
  readonly attachments: AttachmentRepository;
  readonly store: AttachmentStore;
  readonly scanner: MalwareScanner;
  readonly clock: Clock;
  readonly logger: AppLogger;
}

/** What came of asking about one held file. `FAILED`: the scanner works and did not finish with it; `LEFT`: it could not be asked, or is still at it. */
type Try = 'SETTLED' | 'FAILED' | 'LEFT' | 'SCANNER_DOWN';

/**
 * Scans the held files of the organization of the run, one at a time (each is read whole), and keeps what the scanner says. With no antivirus any more they
 * become `NOT_SCANNED`: nobody is left with a file blocked by a scanner that is gone. The change is conditional, so a file the retention took meanwhile stays
 * as it is. One that gets no answer goes behind the others, so it never holds them up:
 *
 * - The scanner works and does not finish with it: after `SCAN_ATTEMPTS` tries it is one the scanner cannot look into (§4), `UNSCANNABLE`.
 * - Its bytes could not be read (a store fault, bytes that are not there): it stays held. That says nothing of the file, so it never lets it out.
 *
 * It answers when to run again, and never gives up: while the scanner is down, after as long as it has waited already, from 1 to 15 minutes, without spending
 * an attempt; at once when a batch was full and some of it was settled. With nothing held it looks again in a minute and is never "completed": a file held
 * while this run decides would find the task still running, schedule nothing, and stay blocked.
 */
export class ScanHeldAttachments {
  constructor(private readonly deps: ScanHeldAttachmentsDeps) {}

  async execute(tenantId: TenantId, waitingSince?: Date): Promise<TaskOutcome> {
    const { attachments, clock, logger } = this.deps;
    const held = await attachments.findHeldByScan(SCAN_BATCH);
    const count: Record<Try, number> = { SETTLED: 0, FAILED: 0, LEFT: 0, SCANNER_DOWN: 0 };
    for (const attachment of held) {
      const result = await this.try(tenantId, attachment);
      count[result] += 1;
      if (result === 'SCANNER_DOWN') break; // it would not answer for the others either
    }
    const settled = count.SETTLED;
    const left = held.length - settled;
    if (count.SCANNER_DOWN > 0) logger.warn('malware_scanner_unavailable', { held: left });
    if (held.length > 0) logger.info('held_attachments_scanned', { settled, left });

    const now = clock.now();
    const after = (ms: number): Date => new Date(now.getTime() + ms);
    const full = held.length === SCAN_BATCH;
    if (count.SCANNER_DOWN === 0) {
      if (full && settled > 0) return TaskOutcome.rescheduled(now);
      if (!full && left === 0) return TaskOutcome.rescheduled(after(MIN_WAIT_MS));
    }
    // There is more to ask about, or it just answered: the wait starts over.
    if (settled > 0 || count.FAILED > 0 || (full && count.SCANNER_DOWN === 0)) return TaskOutcome.rescheduled(after(MIN_WAIT_MS));
    const waited = waitingSince === undefined ? 0 : now.getTime() - waitingSince.getTime();
    return TaskOutcome.deferred(after(Math.min(Math.max(waited, MIN_WAIT_MS), MAX_WAIT_MS)));
  }

  private async try(tenantId: TenantId, attachment: Attachment): Promise<Try> {
    const { attachments, clock, logger } = this.deps;
    const attachmentId = attachment.id;
    let failed = false;
    try {
      if (await this.settle(tenantId, attachment)) return 'SETTLED';
    } catch (error) {
      failed = error instanceof MalwareScannerUnavailable;
      if (error instanceof MalwareScannerUnavailable && !error.onlyThisFile) {
        await attachments.noteScanTry(attachmentId, clock.now(), false); // no attempt spent, but behind the others: this file may be what takes it down
        return 'SCANNER_DOWN';
      }
      if (!failed) logger.warn('held_attachment_scan_failed', { attachmentId, errorName: error instanceof Error ? error.name : 'unknown' });
    }
    const attempts = await attachments.noteScanTry(attachmentId, clock.now(), failed);
    if (!failed) return 'LEFT';
    if (attempts < SCAN_ATTEMPTS) return 'FAILED';
    logger.warn('held_attachment_given_up', { attachmentId, attempts });
    await attachments.settleScan(attachmentId, ScanStatus.UNSCANNABLE);
    return 'SETTLED';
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
    const status = await scanner.scan(Buffer.concat(parts), attachment.id);
    if (status === ScanStatus.PENDING) return false; // the scanner is still at it
    await attachments.settleScan(attachment.id, status);
    return true;
  }
}
