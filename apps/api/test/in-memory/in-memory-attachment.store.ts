import { Readable } from 'node:stream';
import { createHash } from 'node:crypto';
import type { AttachmentContentKey, AttachmentStore, ByteSource, StoredAttachmentContent } from '../../src/ticketing/application/ports/attachment.store.js';
import { None, Some } from '../../src/shared/kernel/result.js';
import type { Option } from '../../src/shared/kernel/result.js';

/** The `AttachmentStore` of the use case tests: the same contract as GridFS and S3, in a map keyed by organization and id. */
export class InMemoryAttachmentStore implements AttachmentStore {
  private readonly contents = new Map<string, Buffer>();
  /** Every key deleted, in order: what a cleanup test asserts. */
  readonly deleted: AttachmentContentKey[] = [];

  async put(key: AttachmentContentKey, content: ByteSource): Promise<StoredAttachmentContent> {
    const parts: Buffer[] = [];
    for await (const part of content) parts.push(Buffer.from(part));
    const bytes = Buffer.concat(parts);
    this.contents.set(this.keyOf(key), bytes);
    return { size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
  }

  open(key: AttachmentContentKey): Promise<Option<AsyncIterable<Uint8Array>>> {
    const bytes = this.contents.get(this.keyOf(key));
    return Promise.resolve(bytes === undefined ? None : Some(Readable.from([bytes])));
  }

  delete(key: AttachmentContentKey): Promise<void> {
    this.contents.delete(this.keyOf(key));
    this.deleted.push(key);
    return Promise.resolve();
  }

  has(key: AttachmentContentKey): boolean {
    return this.contents.has(this.keyOf(key));
  }

  private keyOf(key: AttachmentContentKey): string {
    return `${key.tenantId}/${key.attachmentId}`;
  }
}
