import type { ScanStatus } from '../../shared/kernel/attachment-file.js';

/** One of the files of a product's signature (ADR-0087 §5): what it is; its bytes are in the attachment store (ADR-0072) under its id. */
export interface SignatureAttachment {
  readonly id: string;
  readonly productId: string;
  /** PERSONAL DATA (a name may say who or what): stored under `pii`, never in an event, a log line or a span (golden rule 7). */
  readonly filename: string;
  /** The type detected from its content (ADR-0049 §3), as ticketing names it (`png`, `jpeg`...): always one a browser draws inline. */
  readonly type: string;
  readonly size: number;
  /** Of exactly the bytes kept. */
  readonly sha256: string;
  readonly scanStatus: ScanStatus;
  readonly uploadedBy: string;
  readonly uploadedAt: Date;
  /**
   * When the signature stopped having it; `null` while it is one of its files. A detached file keeps its row and its bytes: the replies stored with the
   * signature that showed it still show it (ADR-0087 §5, the signature is resolved and kept with each reply), until the organization's retention counted
   * from this instant runs out (ADR-0072 §5-§8): then its bytes, name and hash are purged and the file reads as not found (a reply shows the image's label).
   */
  readonly detachedAt: Date | null;
}

export const copySignatureAttachment = (file: SignatureAttachment): SignatureAttachment => ({
  ...file,
  uploadedAt: new Date(file.uploadedAt),
  detachedAt: file.detachedAt === null ? null : new Date(file.detachedAt),
});
