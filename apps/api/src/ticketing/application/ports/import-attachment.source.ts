import { DomainError } from '../../../shared/kernel/domain-error.js';
import type { Result } from '../../../shared/kernel/result.js';
import type { ImportedAttachmentRef } from './ticket-import.source.js';

/** The source could not hand over the bytes of a file (gone there, denied, a network fault after the adapter's retries): the file is reported, not imported. */
export class ImportAttachmentUnavailableError extends DomainError {
  readonly code = 'IMPORT_ATTACHMENT_UNAVAILABLE';
  constructor(options?: ErrorOptions) {
    super('The attachment could not be downloaded from the source help desk', options);
  }
}

/**
 * Where an import adapter downloads the bytes of a file of a comment (ADR-0078 §8), with the source's credential. One reference at a time and only the files
 * of comments being written, so a new pass never downloads a file again. Bytes in memory: a file larger than the installation's limit is never asked for.
 */
export interface ImportAttachmentSource {
  open(ref: ImportedAttachmentRef): Promise<Result<Uint8Array, ImportAttachmentUnavailableError>>;
}
