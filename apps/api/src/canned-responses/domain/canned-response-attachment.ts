import { isServableScan } from '../../shared/kernel/attachment-file.js';
import type { ScanStatus } from '../../shared/kernel/attachment-file.js';

/** One of a quick reply's own files (ADR-0080 §7): what it is; its bytes are in the attachment store under its id. */
export interface CannedResponseAttachmentSnapshot {
  readonly id: string;
  readonly cannedResponseId: string;
  /** PERSONAL DATA (a name may say who or what): stored under `pii`, never in an event, a log line or a span (golden rule 7). */
  readonly filename: string;
  /** The type detected from its content (ADR-0049 §3), as ticketing names it (`pdf`, `png`...). */
  readonly type: string;
  readonly size: number;
  /** Of exactly the bytes kept: a copy into a ticket is checked against it. */
  readonly sha256: string;
  readonly scanStatus: ScanStatus;
  readonly uploadedBy: string;
  readonly uploadedAt: Date;
}

const copied = (s: CannedResponseAttachmentSnapshot): CannedResponseAttachmentSnapshot => ({ ...s, uploadedAt: new Date(s.uploadedAt) });

/**
 * A file of a quick reply, not of a ticket (ADR-0080 §7): sniffed and scanned when it was uploaded, kept while the reply exists (archived too) and deleted with
 * it. Inserting the reply copies it into a pending upload of the ticket; it is never linked to a message itself. Not an event source: the reply announces the
 * change, with ids only.
 */
export class CannedResponseAttachment {
  private constructor(private readonly state: CannedResponseAttachmentSnapshot) {}

  static fromSnapshot(snapshot: CannedResponseAttachmentSnapshot): CannedResponseAttachment {
    return new CannedResponseAttachment(copied(snapshot));
  }

  get id(): string {
    return this.state.id;
  }

  get cannedResponseId(): string {
    return this.state.cannedResponseId;
  }

  /** ADR-0080 §7: only a `CLEAN` or `NOT_SCANNED` file is copied into a ticket; a `PENDING` or `INFECTED` one is held back. */
  get isCopyable(): boolean {
    return isServableScan(this.state.scanStatus);
  }

  toSnapshot(): CannedResponseAttachmentSnapshot {
    return copied(this.state);
  }
}
