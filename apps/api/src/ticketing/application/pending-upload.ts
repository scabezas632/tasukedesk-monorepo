import type { Scheduler } from '../../shared/application/scheduler.js';
import type { DomainContext } from '../../shared/kernel/domain-context.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { AttachmentState, attachmentNameOf } from '../domain/attachment.js';
import type { Attachment, AttachmentLimitsConfig, ScanStatus } from '../domain/attachment.js';
import type { AttachmentRepository } from '../domain/attachment.repository.js';
import { classifyAttachment, MEDIA_TYPE_OF } from '../domain/attachment-type.js';
import type { AttachmentType } from '../domain/attachment-type.js';
import { AttachmentScanUnavailableError, AttachmentTooLargeError, InvalidAttachmentError } from '../domain/ticketing.errors.js';
import type { AttachmentTypeNotAllowedError } from '../domain/ticketing.errors.js';
import { expireTaskOf } from './attachment-expiry.js';
import { purgeTaskOf } from './pending-attachments-purge.js';
import type { AttachmentStore, StoredAttachmentContent } from './ports/attachment.store.js';
import { MalwareScannerUnavailable } from './ports/malware.scanner.js';
import type { MalwareScanner } from './ports/malware.scanner.js';
import { sniffAttachment } from './sniff-attachment.js';

/** What an upload answers, an agent's (ADR-0049 §1) or a customer's (ADR-0111 §1): what the client shows of the file. */
export interface UploadedAttachment {
  readonly attachmentId: string;
  readonly filename: string;
  readonly contentType: string;
  readonly size: number;
  readonly scanStatus: ScanStatus;
}

export type UploadCheckError = InvalidAttachmentError | AttachmentTooLargeError | AttachmentTypeNotAllowedError;

/**
 * The checks every upload makes before anything is stored (ADR-0049 §2-§3): a file, a name left once cleaned, bytes, the per-file limit and the type read from
 * the content, checked against the name and the allowlist of the installation. Answers the bytes and their type.
 */
export function checkUpload(
  filename: string,
  content: Uint8Array | undefined,
  rules: { readonly limits: AttachmentLimitsConfig; readonly allowedTypes: readonly AttachmentType[] },
): Result<{ readonly content: Uint8Array; readonly type: AttachmentType }, UploadCheckError> {
  if (content === undefined) return Err(new InvalidAttachmentError('FILE_MISSING'));
  if (attachmentNameOf(filename) === undefined) return Err(new InvalidAttachmentError('FILENAME'));
  if (content.length === 0) return Err(new InvalidAttachmentError('EMPTY'));
  if (content.length > rules.limits.maxFileBytes) return Err(new AttachmentTooLargeError('FILE'));
  const type = classifyAttachment(sniffAttachment(content, rules.allowedTypes), filename, rules.allowedTypes);
  if (type.isErr()) return type;
  return Ok({ content, type: type.unwrap() });
}

/**
 * What the scanner says of an agent's upload, before anything of it is stored. The agent is there to try again, and what they send must not leave without its
 * file, so a scanner that does not answer refuses it (ADR-0193 §2); the files of a customer, an e-mail or an import are held instead (`scanOrHold`).
 */
export async function scanUpload(scanner: MalwareScanner, content: Uint8Array, attachmentId: string): Promise<Result<ScanStatus, AttachmentScanUnavailableError>> {
  try {
    return Ok(await scanner.scan(content, attachmentId));
  } catch (error) {
    if (error instanceof MalwareScannerUnavailable) return Err(new AttachmentScanUnavailableError());
    throw error;
  }
}

export interface PendingUploadDeps {
  readonly attachments: AttachmentRepository;
  readonly store: AttachmentStore;
  readonly scheduler: Scheduler;
}

/**
 * Stores checked bytes and the row `make` builds from what the store wrote, as a PENDING upload of the organization of `ctx`, then schedules its cleanup
 * (ADR-0049 §1) and the expiry of the organization (ADR-0072 §7). Bytes whose row is refused or fails to be written never stay behind.
 */
export async function storePendingUpload(
  deps: PendingUploadDeps,
  ctx: DomainContext,
  upload: { readonly id: string; readonly content: Uint8Array; readonly type: AttachmentType; readonly scanStatus: ScanStatus },
  make: (stored: StoredAttachmentContent) => Result<Attachment, InvalidAttachmentError | AttachmentTooLargeError>,
): Promise<Result<UploadedAttachment, InvalidAttachmentError | AttachmentTooLargeError>> {
  const { attachments, store, scheduler } = deps;
  const key = { tenantId: ctx.tenantId, attachmentId: upload.id };
  const stored = await store.put(key, [upload.content], { contentType: MEDIA_TYPE_OF[upload.type] });
  const created = make(stored);
  if (created.isErr()) {
    await store.delete(key);
    return created;
  }
  const attachment = created.unwrap();
  try {
    await attachments.add(attachment);
  } catch (error) {
    await store.delete(key).catch(() => undefined); // the row never existed: its bytes must not stay behind
    throw error;
  }
  await scheduler.schedule(purgeTaskOf(ctx.now));
  await scheduler.schedule(expireTaskOf(ctx.now)); // ADR-0072 §7: the daily expiry of the organization, once it has files (it only reports until a save)
  const row = attachment.toSnapshot();
  if (row.state === AttachmentState.EXPIRED) throw new Error('A new upload is never expired');
  return Ok({ attachmentId: upload.id, filename: row.filename, contentType: attachment.contentType, size: row.size, scanStatus: upload.scanStatus });
}
