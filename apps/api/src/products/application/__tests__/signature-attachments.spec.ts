import { createHash } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryProductRepository } from '../../../../test/in-memory/in-memory-product.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef, ProductRole } from '../../../shared/kernel/actor-ref.js';
import { AttachmentNotAvailableError, AttachmentNotFoundError, AttachmentTooLargeError, AttachmentTypeNotAllowedError, InvalidAttachmentError, ScanStatus, TooManyAttachmentsError } from '../../../shared/kernel/attachment-file.js';
import type { ScanStatus as ScanStatusType } from '../../../shared/kernel/attachment-file.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { Err, None, Ok, Some } from '../../../shared/kernel/result.js';
import type { Option, Result } from '../../../shared/kernel/result.js';
import type { TenantId } from '../../../shared/kernel/tenant-id.js';
import { InvalidReplySettingsError, ProductAdministrationNotAllowedError, ProductNotFoundError } from '../../domain/product.errors.js';
import { Product } from '../../domain/product.js';
import { MAX_SIGNATURE_FILE_BYTES } from '../../domain/signature-files.js';
import { InMemorySignatureAttachmentRepository } from './support/in-memory-signature-attachment.repository.js';
import type { OpenedSignatureFile, SignatureFileRefusal, SignatureFileStore, StoredSignatureFile } from '../ports/signature-file.store.js';
import { ProductConfigurationPolicy } from '../product-configuration.policy.js';
import { ProductMemberReadPolicy } from '../product-member-read.policy.js';
import { ConfigureReplySettings } from '../reply-settings.js';
import { AddSignatureAttachment, ListSignatureAttachments, OpenSignatureAttachment, ReadSignatureAttachmentContent, RemoveSignatureAttachment } from '../signature-attachments.js';
import type { SignatureAttachmentDeps } from '../signature-attachments.js';

const ADA = '00000000-0000-7000-8000-00000000ad02';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000bb';
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);

/** Keeps the bytes in memory; every file is a PNG unless told otherwise, scanned with `scanStatus`. What it refuses keeps nothing. */
class FakeSignatureFileStore implements SignatureFileStore {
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

const member = (productId: string, role: ProductRole | null, tenantAdmin = false): ActorRef => ({
  type: 'AGENT',
  tenantId: TEST_TENANT_ID,
  agentId: ADA,
  tenantAdmin,
  memberships: role === null ? [] : [{ productId, role }],
  teamIds: [],
});

const collect = async (content: AsyncIterable<Uint8Array>): Promise<number[]> => {
  const out: number[] = [];
  for await (const chunk of content) out.push(...chunk);
  return out;
};

describe('the files of a product signature (ADR-0087 §5, assumption A6)', () => {
  let products: InMemoryProductRepository;
  let files: InMemorySignatureAttachmentRepository;
  let store: FakeSignatureFileStore;
  let deps: SignatureAttachmentDeps;
  let productId: string;
  const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());

  beforeEach(async () => {
    products = new InMemoryProductRepository();
    files = new InMemorySignatureAttachmentRepository();
    store = new FakeSignatureFileStore();
    deps = { products, files, fileStore: store, unitOfWork: new InMemoryUnitOfWork(), contexts, configuration: new ProductConfigurationPolicy(), reads: new ProductMemberReadPolicy() };
    const product = expectOk(Product.create({ name: 'iBuilder', prefix: 'IBU', timeZone: 'America/Santiago' }, contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'seed' } })));
    expectOk(await products.save(product));
    productId = product.id;
    products.outbox.length = 0;
  });

  const admin = () => member(productId, 'PRODUCT_ADMIN');
  const upload = (who: ActorRef = admin(), content: Uint8Array | undefined = PNG, filename = 'Logo Acme.png') => new AddSignatureAttachment(deps).execute({ actor: who, productId, filename, content });

  it('keeps a file of the PRODUCT_ADMIN in the store and in the signature, recording that the settings changed and nothing of the file', async () => {
    const uploaded = expectOk(await upload());
    expect(uploaded).toMatchObject({ filename: 'Logo Acme.png', contentType: 'image/png', size: PNG.length, scanStatus: 'NOT_SCANNED' });
    expect(store.has(TEST_TENANT_ID, uploaded.attachmentId)).toBe(true);
    expect((await products.findById(productId)).unwrap().signatureFiles).toEqual([{ id: uploaded.attachmentId, size: PNG.length }]);
    expect((await files.find(productId, uploaded.attachmentId)).unwrap()).toMatchObject({ filename: 'Logo Acme.png', type: 'png', uploadedBy: ADA, detachedAt: null });
    expect(products.outbox.map((e) => [e.type, e.payload])).toEqual([['products.reply-settings-configured', { productId }]]);
    expect(JSON.stringify(products.outbox)).not.toContain('Logo');
  });

  it.each<[string, ActorRef | (() => ActorRef), unknown]>([
    ['a SUPERVISOR', () => member(productId, 'SUPERVISOR'), ProductAdministrationNotAllowedError],
    ['an AGENT', () => member(productId, 'AGENT'), ProductAdministrationNotAllowedError],
    ['the PRODUCT_ADMIN of another product', member(OTHER_PRODUCT, 'PRODUCT_ADMIN'), ProductAdministrationNotAllowedError],
  ])('refuses an upload by %s and keeps nothing', async (_, who, error) => {
    expectErr(await upload(typeof who === 'function' ? who() : who), error as never);
    expect(store.bytes.size).toBe(0);
    expect(products.outbox).toEqual([]);
  });

  it('refuses an unknown product with 404, before any byte', async () => {
    expectErr(await new AddSignatureAttachment(deps).execute({ actor: member(OTHER_PRODUCT, 'PRODUCT_ADMIN'), productId: OTHER_PRODUCT, filename: 'a.png', content: PNG }), ProductNotFoundError);
    expect(store.bytes.size).toBe(0);
  });

  it('refuses a fourth file and a file over 1 MiB before keeping any byte', async () => {
    for (let n = 0; n < 3; n += 1) expectOk(await upload());
    const stored = store.bytes.size;
    expectErr(await upload(), TooManyAttachmentsError);
    expect(store.bytes.size).toBe(stored);
    expect((await products.findById(productId)).unwrap().signatureFiles).toHaveLength(3);

    const fresh = new FakeSignatureFileStore();
    deps = { ...deps, fileStore: fresh };
    const big = new Uint8Array(MAX_SIGNATURE_FILE_BYTES + 1);
    expect(expectErr(await upload(admin(), big), AttachmentTooLargeError).scope).toBe('FILE');
    expect(fresh.bytes.size).toBe(0);
  });

  it('answers what the store refuses (a type a browser does not draw, no file) and keeps nothing', async () => {
    store.refuseNext = new AttachmentTypeNotAllowedError('NOT_ALLOWED');
    expectErr(await upload(), AttachmentTypeNotAllowedError);
    expectErr(await new AddSignatureAttachment(deps).execute({ actor: admin(), productId, filename: 'a.png', content: undefined }), InvalidAttachmentError);
    expect(store.bytes.size).toBe(0);
    expect((await products.findById(productId)).unwrap().signatureFiles).toEqual([]);
  });

  it.each([ScanStatus.INFECTED, ScanStatus.PENDING])('refuses a file the scanner holds back (%s) and deletes its bytes: a signature only shows what it can serve', async (status) => {
    store.scanStatus = status;
    expectErr(await upload(), AttachmentNotAvailableError);
    expect(store.bytes.size).toBe(0);
    expect(await files.listOf(productId)).toEqual([]);
  });

  it('lists the files of the signature to its PRODUCT_ADMIN, in the order they were added, without the detached ones', async () => {
    const first = expectOk(await upload(admin(), PNG, 'uno.png')).attachmentId;
    const second = expectOk(await upload(admin(), PNG, 'dos.png')).attachmentId;
    expectOk(await new RemoveSignatureAttachment(deps).execute({ actor: admin(), productId, attachmentId: first }));
    const listed = expectOk(await new ListSignatureAttachments(deps).execute({ actor: admin(), productId }));
    expect(listed).toEqual([{ attachmentId: second, filename: 'dos.png', size: PNG.length, scanStatus: 'NOT_SCANNED' }]);
    expectErr(await new ListSignatureAttachments(deps).execute({ actor: member(productId, 'AGENT'), productId }), ProductAdministrationNotAllowedError);
  });

  it('detaches a file without deleting its bytes, which stored replies may still show (no purge in this slice)', async () => {
    const id = expectOk(await upload()).attachmentId;
    products.outbox.length = 0;
    expectOk(await new RemoveSignatureAttachment(deps).execute({ actor: admin(), productId, attachmentId: id.toUpperCase() }));
    expect((await products.findById(productId)).unwrap().signatureFiles).toEqual([]);
    expect(store.has(TEST_TENANT_ID, id)).toBe(true);
    expect(store.deleted).toEqual([]);
    expect((await files.find(productId, id)).unwrap().detachedAt).not.toBeNull();
    expect(products.outbox.map((e) => e.type)).toEqual(['products.reply-settings-configured']);
  });

  it('refuses to detach a file the signature shows, one it does not have, and any removal by somebody else', async () => {
    const id = expectOk(await upload()).attachmentId;
    expectOk(await new ConfigureReplySettings(products, new ProductConfigurationPolicy(), new InMemoryUnitOfWork(), contexts).execute({ actor: admin(), productId, undoWindowSeconds: 10, senderName: 'PRODUCT_ONLY', signature: `![Acme](attachment:${id})`, customerLanguage: 'es' }));
    const remove = (who: ActorRef, attachmentId: string) => new RemoveSignatureAttachment(deps).execute({ actor: who, productId, attachmentId });
    expect(expectErr(await remove(admin(), id), InvalidReplySettingsError).reason).toBe('ATTACHMENT_IN_USE');
    expectErr(await remove(admin(), '00000000-0000-7000-8000-0000000000f9'), AttachmentNotFoundError);
    expectErr(await remove(admin(), 'not-an-id'), AttachmentNotFoundError);
    expectErr(await remove(member(productId, 'SUPERVISOR'), id), ProductAdministrationNotAllowedError);
    expect((await files.find(productId, id)).unwrap().detachedAt).toBeNull();
  });

  it('serves the bytes of a file to any agent with a role in the product (ADR-0038 reads), detached ones too, and to nobody else', async () => {
    const id = expectOk(await upload()).attachmentId;
    const open = (who: ActorRef, attachmentId = id) => new OpenSignatureAttachment(deps).execute({ actor: who, productId, attachmentId });
    const opened = expectOk(await open(member(productId, 'AGENT')));
    expect([opened.filename, opened.contentType, opened.size, opened.inlinable]).toEqual(['Logo Acme.png', 'image/png', PNG.length, true]);
    expect(await collect(opened.content)).toEqual([...PNG]);

    expectOk(await new RemoveSignatureAttachment(deps).execute({ actor: admin(), productId, attachmentId: id }));
    expectOk(await open(member(productId, 'SUPERVISOR')));
    expectErr(await open(member(OTHER_PRODUCT, 'PRODUCT_ADMIN')), ProductAdministrationNotAllowedError);
    expectErr(await open(member(productId, 'AGENT'), '00000000-0000-7000-8000-0000000000f9'), AttachmentNotFoundError);
    expectErr(await open(member(productId, 'AGENT'), 'not-an-id'), AttachmentNotFoundError);
  });

  it('gives the delivery of a reply the type and the bytes of one file of the signature (task T5: inline `cid:` parts), by product and id', async () => {
    const id = expectOk(await upload()).attachmentId;
    const read = new ReadSignatureAttachmentContent(deps);
    expect(expectOk(await read.execute({ tenantId: TEST_TENANT_ID, productId, attachmentId: id }))).toEqual({ filename: 'Logo Acme.png', contentType: 'image/png', content: PNG });
    expectErr(await read.execute({ tenantId: TEST_TENANT_ID, productId: OTHER_PRODUCT, attachmentId: id }), AttachmentNotFoundError);
    const stored = (await files.find(productId, id)).unwrap();
    await files.add({ ...stored, id: '00000000-0000-7000-8000-0000000000f8', scanStatus: 'INFECTED' });
    expectErr(await read.execute({ tenantId: TEST_TENANT_ID, productId, attachmentId: '00000000-0000-7000-8000-0000000000f8' }), AttachmentNotAvailableError);
  });
});
