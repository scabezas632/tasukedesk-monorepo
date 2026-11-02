import { attachmentReferencesOf, parseMessageMarkdown } from '@tasuke/contracts/message-markdown';
import type { SignatureFilesInUseReader } from '../../products/application/ports/signature-files-in-use.reader.js';
import type { TenantScopedCollection } from '../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { UNSENT_REPLY_STATUSES } from './persistence/message.schema.js';
import type { MessageDoc } from './persistence/message.schema.js';

/**
 * Implements the products port `SignatureFilesInUseReader` (decision D3): the images the signatures of the replies not yet sent show, in the tenant of the
 * context. `SCHEDULED` holds the undo window and the replies a common reply holds (`heldBy`), `SENDING` the ones leaving or waiting for their channel. `FAILED`
 * is not there: it may wait for a resend forever and would keep a file past its retention, and a resend whose image is gone leaves with the label instead
 * (ADR-0087 §7). A PLAIN reply keeps its signature as plain text, with no image. Read through the partial index of the unsent replies, so the cost follows them
 * and not the whole thread history. A signature that does not parse shows no image.
 */
export class UnsentReplySignatureFilesReader implements SignatureFilesInUseReader {
  constructor(private readonly messages: TenantScopedCollection<MessageDoc>) {}

  async filesInUnsentReplies(): Promise<ReadonlySet<string>> {
    const docs = await this.messages.find({ 'reply.status': { $in: [...UNSENT_REPLY_STATUSES] }, bodyFormat: 'MARKDOWN', 'pii.signature': { $type: 'string' } }, { projection: { 'pii.signature': 1 } });
    const files = new Set<string>();
    for (const doc of docs) {
      const parsed = parseMessageMarkdown(doc.pii.signature as string);
      if (parsed.ok) for (const id of attachmentReferencesOf(parsed.document).images) files.add(id);
    }
    return files;
  }
}
