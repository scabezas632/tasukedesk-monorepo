import { createHash } from 'node:crypto';
import { InvalidAttachmentError, ScanStatus } from '../../../../shared/kernel/attachment-file.js';
import type { ScanStatus as ScanStatusType } from '../../../../shared/kernel/attachment-file.js';
import { Err, None, Ok, Some } from '../../../../shared/kernel/result.js';
import type { Option, Result } from '../../../../shared/kernel/result.js';
import type { TenantId } from '../../../../shared/kernel/tenant-id.js';
import type { OpenedSignatureFile, SignatureFileRefusal, SignatureFileStore, StoredSignatureFile } from '../../ports/signature-file.store.js';

/** Keeps the bytes in memory; every file is a PNG unless told otherwise, scanned with `scanStatus`. What it refuses keeps nothing. */
export class FakeSignatureFileStore implements SignatureFileStore {
  readonly bytes = new Map<string, Uint8Array>();
  scanStatus: ScanStatusType = ScanStatus.NOT_SCANNED;
  refuseNext: SignatureFileRefusal | undefined;
  readonly deleted: string[] = [];

  put(tenantId: TenantId, id: string, filename: string, content: Uint8Array | undefined): Promise<Result<StoredSignatureFile, SignatureFileRefusal>> {
    const refusal = this.refuseNext;
    this.refuseNext = undefined;
    if (refusal !== undefined) return Promise.resolve(Err(refusal));
    if (content === undefined) return Promise.resolve(Err(new InvalidAttachmentError('FILE_MISSING')));
    this.bytes.set(`${tenantId}/${id}`, content);
    const sha256 = createHash('sha256').update(content).digest('hex');
    return Promise.resolve(Ok({ filename: filename.trim(), type: 'png', contentType: 'image/png', size: content.length, sha256, scanStatus: this.scanStatus }));
  }

  open(tenantId: TenantId, id: string, type: string): Promise<Option<OpenedSignatureFile>> {
    const bytes = this.bytes.get(`${tenantId}/${id}`);
    if (bytes === undefined) return Promise.resolve(None);
    const content = (async function* () {
      yield await Promise.resolve(bytes.slice(0, 3));
      yield await Promise.resolve(bytes.slice(3));
    })();
    return Promise.resolve(Some({ contentType: type === 'png' ? 'image/png' : 'application/octet-stream', inlinable: type === 'png', content }));
  }

  delete(tenantId: TenantId, id: string): Promise<void> {
    this.deleted.push(id);
    this.bytes.delete(`${tenantId}/${id}`);
    return Promise.resolve();
  }

  has(tenantId: TenantId, id: string): boolean {
    return this.bytes.has(`${tenantId}/${id}`);
  }
}
