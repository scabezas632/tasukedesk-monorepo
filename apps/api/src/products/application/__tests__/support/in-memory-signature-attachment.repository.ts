import { TenantRows } from '../../../../../test/in-memory/tenant-rows.js';
import { None, Some } from '../../../../shared/kernel/result.js';
import type { Option } from '../../../../shared/kernel/result.js';
import { canonicalUuid } from '../../../../shared/kernel/uuid.js';
import { copySignatureAttachment } from '../../../domain/signature-attachment.js';
import type { SignatureAttachment } from '../../../domain/signature-attachment.js';
import type { ExpirableSignatureTotals, SignatureAttachmentRepository } from '../../../domain/signature-attachment.repository.js';

/** A row as the collection keeps it: the file, and where its purge is (`undefined`: kept). An expired row keeps no name nor hash, so the file is dropped. */
type Row = { readonly file: SignatureAttachment; readonly expiry?: 'EXPIRING' } | { readonly file?: undefined; readonly productId: string; readonly expiry: 'EXPIRED'; readonly expiredAt: Date };

const byDetachment = (a: SignatureAttachment, b: SignatureAttachment): number =>
  (a.detachedAt?.getTime() ?? 0) - (b.detachedAt?.getTime() ?? 0) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** The in-memory twin of `product_signature_attachments`, for use case tests; the contract suite holds it to the Mongo one. */
export class InMemorySignatureAttachmentRepository implements SignatureAttachmentRepository {
  private readonly rows = new TenantRows<Row>();

  add(file: SignatureAttachment): Promise<void> {
    this.rows.set(file.id, { file: copySignatureAttachment(file) });
    return Promise.resolve();
  }

  listOf(productId: string): Promise<SignatureAttachment[]> {
    const product = canonicalUuid(productId);
    const files = this.kept().filter((file) => file.productId === product);
    return Promise.resolve(files.sort((a, b) => (a.id < b.id ? -1 : 1)).map(copySignatureAttachment));
  }

  find(productId: string, attachmentId: string): Promise<Option<SignatureAttachment>> {
    const product = canonicalUuid(productId);
    const file = this.keptRow(attachmentId)?.file;
    return Promise.resolve(file === undefined || file.productId !== product ? None : Some(copySignatureAttachment(file)));
  }

  isPurged(productId: string, attachmentId: string): Promise<boolean> {
    const row = this.rowOf(attachmentId);
    const owner = row?.expiry === 'EXPIRED' ? row.productId : row?.expiry === 'EXPIRING' ? row.file.productId : undefined;
    return Promise.resolve(owner !== undefined && owner === canonicalUuid(productId));
  }

  markDetached(productId: string, attachmentId: string, at: Date): Promise<void> {
    const product = canonicalUuid(productId);
    const file = this.keptRow(attachmentId)?.file;
    if (file !== undefined && file.productId === product && file.detachedAt === null) this.rows.set(file.id, { file: { ...file, detachedAt: new Date(at) } });
    return Promise.resolve();
  }

  findExpirable(detachedBefore: Date, limit: number, excluding: ReadonlySet<string> = new Set()): Promise<SignatureAttachment[]> {
    return Promise.resolve(this.expirable(detachedBefore, excluding).slice(0, limit).map(copySignatureAttachment));
  }

  countExpirable(detachedBefore: Date, excluding: ReadonlySet<string> = new Set()): Promise<ExpirableSignatureTotals> {
    const files = this.expirable(detachedBefore, excluding);
    return Promise.resolve({ count: files.length, bytes: files.reduce((sum, file) => sum + file.size, 0) });
  }

  findExpiring(limit: number): Promise<SignatureAttachment[]> {
    const files = this.rows.values().flatMap((row) => (row.expiry === 'EXPIRING' ? [row.file] : []));
    return Promise.resolve(files.sort(byDetachment).slice(0, limit).map(copySignatureAttachment));
  }

  claimForExpiry(attachmentId: string): Promise<boolean> {
    const file = this.keptRow(attachmentId)?.file;
    if (file === undefined || file.detachedAt === null) return Promise.resolve(false);
    this.rows.set(file.id, { file, expiry: 'EXPIRING' });
    return Promise.resolve(true);
  }

  releaseExpiryClaim(attachmentId: string): Promise<boolean> {
    const row = this.rowOf(attachmentId);
    if (row?.expiry !== 'EXPIRING') return Promise.resolve(false);
    this.rows.set(row.file.id, { file: row.file });
    return Promise.resolve(true);
  }

  markExpired(attachmentId: string, at: Date): Promise<boolean> {
    const row = this.rowOf(attachmentId);
    if (row?.expiry !== 'EXPIRING') return Promise.resolve(false);
    this.rows.set(row.file.id, { productId: row.file.productId, expiry: 'EXPIRED', expiredAt: new Date(at) });
    return Promise.resolve(true);
  }

  clear(): void {
    this.rows.clear();
  }

  private rowOf(attachmentId: string): Row | undefined {
    const id = canonicalUuid(attachmentId);
    return id === undefined ? undefined : this.rows.get(id);
  }

  private keptRow(attachmentId: string): { readonly file: SignatureAttachment } | undefined {
    const row = this.rowOf(attachmentId);
    return row?.file === undefined || row.expiry !== undefined ? undefined : { file: row.file };
  }

  private kept(): SignatureAttachment[] {
    return this.rows.values().flatMap((row) => (row.file !== undefined && row.expiry === undefined ? [row.file] : []));
  }

  private expirable(detachedBefore: Date, excluding: ReadonlySet<string>): SignatureAttachment[] {
    return this.kept()
      .filter((file) => file.detachedAt !== null && file.detachedAt < detachedBefore && !excluding.has(file.id))
      .sort(byDetachment);
  }
}
