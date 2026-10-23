import { createHash } from 'node:crypto';
import type { CannedResponseFileRefusal, CannedResponseFileStore, OpenedCannedResponseFile, StoredCannedResponseFile } from '../../src/canned-responses/application/ports/canned-response-file.store.js';
import { InvalidAttachmentError, ScanStatus } from '../../src/shared/kernel/attachment-file.js';
import { Err, None, Ok, Some } from '../../src/shared/kernel/result.js';
import type { Option, Result } from '../../src/shared/kernel/result.js';
import type { TenantId } from '../../src/shared/kernel/tenant-id.js';

/** Keeps the bytes in memory, by organization and id; every file is a PDF unless told otherwise, scanned with `scanStatus`. */
export class FakeCannedResponseFileStore implements CannedResponseFileStore {
  readonly bytes = new Map<string, Uint8Array>();
  scanStatus: ScanStatus = ScanStatus.NOT_SCANNED;
  /** The next upload is refused with this. */
  refuseNext: CannedResponseFileRefusal | undefined;
  /** Deletes throw (a store that is down). */
  failDeletes = false;
  readonly deleted: string[] = [];

  put(tenantId: TenantId, id: string, filename: string, content: Uint8Array | undefined): Promise<Result<StoredCannedResponseFile, CannedResponseFileRefusal>> {
    const refusal = this.refuseNext;
    this.refuseNext = undefined;
    if (refusal !== undefined) return Promise.resolve(Err(refusal));
    if (content === undefined) return Promise.resolve(Err(new InvalidAttachmentError('FILE_MISSING')));
    this.bytes.set(`${tenantId}/${id}`, content);
    const sha256 = createHash('sha256').update(content).digest('hex');
    return Promise.resolve(Ok({ filename: filename.trim(), type: 'pdf', contentType: 'application/pdf', size: content.length, sha256, scanStatus: this.scanStatus }));
  }

  /** A PNG is the only inline type it knows; anything else is a PDF. */
  open(tenantId: TenantId, id: string, type: string): Promise<Option<OpenedCannedResponseFile>> {
    const bytes = this.bytes.get(`${tenantId}/${id}`);
    if (bytes === undefined) return Promise.resolve(None);
    const content = (async function* () {
      yield await Promise.resolve(bytes);
    })();
    return Promise.resolve(Some({ contentType: type === 'png' ? 'image/png' : 'application/pdf', inlinable: type === 'png', content }));
  }

  delete(tenantId: TenantId, id: string): Promise<void> {
    if (this.failDeletes) return Promise.reject(new Error('store down'));
    this.deleted.push(id);
    this.bytes.delete(`${tenantId}/${id}`);
    return Promise.resolve();
  }

  has(tenantId: TenantId, id: string): boolean {
    return this.bytes.has(`${tenantId}/${id}`);
  }
}
