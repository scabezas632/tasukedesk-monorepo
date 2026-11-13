import { Readable } from 'node:stream';
import { createHash } from 'node:crypto';
import type { AttachmentContentKey, AttachmentStore, ByteSource, StoredAttachmentContent } from '../../src/ticketing/application/ports/attachment.store.js';
import { None, Some } from '../../src/shared/kernel/result.js';
import type { Option } from '../../src/shared/kernel/result.js';
import type { AttachmentStoreProbe } from '../../src/ticketing/infrastructure/attachments/attachment-store.probe.js';

/** The `AttachmentStore` of the use case tests: the same contract as GridFS and S3, in a map keyed by organization and id. */
export class InMemoryAttachmentStore implements AttachmentStore, AttachmentStoreProbe {
  private readonly contents = new Map<string, Buffer>();
  /** How many times `probe()` ran. */
  probes = 0;
  /** Set it and `probe()` fails with it, as a store without a permission would. */
  failProbeWith: Error | undefined;
  /** Every key deleted, in order: what a cleanup test asserts. */
  readonly deleted: AttachmentContentKey[] = [];

  /** The type each key was stored with, as an adapter would send it to S3. */
  readonly contentTypes = new Map<string, string>();

  async put(key: AttachmentContentKey, content: ByteSource, options?: { readonly contentType: string }): Promise<StoredAttachmentContent> {
    if (options !== undefined) this.contentTypes.set(this.keyOf(key), options.contentType);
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

  probe(): Promise<void> {
    this.probes += 1;
    return this.failProbeWith === undefined ? Promise.resolve() : Promise.reject(this.failProbeWith);
  }

  has(key: AttachmentContentKey): boolean {
    return this.contents.has(this.keyOf(key));
  }

  /** How many contents are stored, in every organization. */
  size(): number {
    return this.contents.size;
  }

  private keyOf(key: AttachmentContentKey): string {
    return `${key.tenantId}/${key.attachmentId}`;
  }
}
