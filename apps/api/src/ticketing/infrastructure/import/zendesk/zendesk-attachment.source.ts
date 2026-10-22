import { Err, Ok } from '../../../../shared/kernel/result.js';
import type { Result } from '../../../../shared/kernel/result.js';
import { ImportAttachmentUnavailableError } from '../../../application/ports/import-attachment.source.js';
import type { ImportAttachmentSource } from '../../../application/ports/import-attachment.source.js';
import type { ImportedAttachmentRef } from '../../../application/ports/ticket-import.source.js';
import type { ZendeskClient } from './zendesk.client.js';

/**
 * The files of Zendesk comments (ADR-0078 §8). The ticket source remembers each file's `content_url` by its Zendesk id while it reads the comments, so the
 * URL never leaves this adapter; `open` downloads it through the client, which sends the credentials only to the account's own host and never more bytes
 * than the size Zendesk declared. Any failure is `ImportAttachmentUnavailableError`: the file is reported, not imported.
 */
export class ZendeskAttachmentSource implements ImportAttachmentSource {
  private readonly urls = new Map<string, string>();

  constructor(private readonly client: ZendeskClient) {}

  remember(sourceId: string, contentUrl: string): void {
    this.urls.set(sourceId, contentUrl);
  }

  knows(sourceId: string): boolean {
    return this.urls.has(sourceId);
  }

  async open(ref: ImportedAttachmentRef): Promise<Result<Uint8Array, ImportAttachmentUnavailableError>> {
    const url = this.urls.get(ref.sourceId);
    if (url === undefined) return Err(new ImportAttachmentUnavailableError());
    const content = await this.client.download(url, ref.size);
    if (content.isErr()) return Err(new ImportAttachmentUnavailableError({ cause: content.unwrapErr() }));
    return Ok(content.unwrap());
  }
}
