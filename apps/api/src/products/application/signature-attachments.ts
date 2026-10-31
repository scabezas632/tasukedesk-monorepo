import type { Scheduler } from '../../shared/application/scheduler.js';
import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { AttachmentExpiredError, AttachmentNotAvailableError, AttachmentNotFoundError, isServableScan } from '../../shared/kernel/attachment-file.js';
import type { AttachmentTooLargeError, ScanStatus, TooManyAttachmentsError } from '../../shared/kernel/attachment-file.js';
import type { DomainContext, DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { TenantId } from '../../shared/kernel/tenant-id.js';
import { canonicalUuid, isCanonicalUuid } from '../../shared/kernel/uuid.js';
import { ProductNotFoundError } from '../domain/product.errors.js';
import type { CustomerIssuerTakenError, InvalidReplySettingsError, ProductAdministrationNotAllowedError, ProductPrefixTakenError } from '../domain/product.errors.js';
import type { Product } from '../domain/product.js';
import type { ProductRepository } from '../domain/product.repository.js';
import type { SignatureAttachmentRepository } from '../domain/signature-attachment.repository.js';
import type { ProductConfigurationPolicy } from './product-configuration.policy.js';
import type { ProductMemberReadPolicy } from './product-member-read.policy.js';
import type { SignatureFileRefusal, SignatureFileStore, StoredSignatureFile } from './ports/signature-file.store.js';
import { expireSignatureAttachmentsTaskOf } from './signature-attachment-expiry.js';

/** What every use case of the signature's files needs: the product (its caps and its template), the rows of the files, their bytes, and who may do what. */
export interface SignatureAttachmentDeps {
  readonly products: ProductRepository;
  readonly files: SignatureAttachmentRepository;
  readonly fileStore: SignatureFileStore;
  /** The purge of the detached files (ADR-0072 §7): scheduled when a file leaves the signature. */
  readonly scheduler: Scheduler;
  readonly unitOfWork: UnitOfWork;
  readonly contexts: DomainContextFactory;
  /** The PRODUCT_ADMIN of the product (and the tenant admin): upload, list, remove. */
  readonly configuration: ProductConfigurationPolicy;
  /** Every agent with a role in the product (ADR-0038 reads; the platform mark alone reads nothing): the bytes, for the panel's preview and a reply's signature. */
  readonly reads: ProductMemberReadPolicy;
}

/** The two in the repository's contract that a save of the signature's files cannot cause. */
type SaveError = ConcurrencyError | ProductPrefixTakenError | CustomerIssuerTakenError;

const loadProduct = async (products: ProductRepository, productId: string): Promise<Result<Product, ProductNotFoundError>> => {
  const found = isCanonicalUuid(productId) ? await products.findById(productId) : undefined;
  return found === undefined || found.isNone() ? Err(new ProductNotFoundError(productId)) : Ok(found.unwrap());
};

/** Who uploads: an agent (the policy refused anybody else already). */
function uploaderOf(actor: ActorRef): string {
  if (actor.type !== 'AGENT') throw new Error('Only an agent administers a product');
  return actor.agentId;
}

export interface AddSignatureAttachmentCommand {
  readonly actor: ActorRef;
  /** The caller's text: it arrives in a path. */
  readonly productId: string;
  /** The name the person gave the file. Personal data: it only reaches the `pii` of the row. */
  readonly filename: string;
  /** The whole file, read with the installation's per-file limit enforced while it streamed in; `undefined` when the request had none. */
  readonly content: Uint8Array | undefined;
  readonly correlationId?: string;
}

export interface UploadedSignatureAttachment {
  readonly attachmentId: string;
  readonly filename: string;
  readonly contentType: string;
  readonly size: number;
  readonly scanStatus: ScanStatus;
}

export type AddSignatureAttachmentError =
  | ProductAdministrationNotAllowedError
  | ProductNotFoundError
  | TooManyAttachmentsError
  | AttachmentTooLargeError
  | AttachmentNotAvailableError
  | SignatureFileRefusal
  | SaveError;

/**
 * ADR-0087 §5 and assumption A6: one more file of the signature (a logo), by the PRODUCT_ADMIN of the product. The access and the caps (3 files, 1 MiB each) are
 * checked before any byte is kept; then the store checks the file (only raster types a browser draws, ADR-0049 §3-4) and keeps it; a file the scanner holds back
 * is refused (a signature shows only what it can serve); then the product (read again, as it is now) takes it and its row is written in one unit of work. A unit
 * of work that fails deletes the bytes it kept, so no bytes stay that no row names.
 */
export class AddSignatureAttachment {
  constructor(private readonly deps: SignatureAttachmentDeps) {}

  async execute(command: AddSignatureAttachmentCommand): Promise<Result<UploadedSignatureAttachment, AddSignatureAttachmentError>> {
    const { configuration, products, fileStore, contexts } = this.deps;
    const productId = canonicalUuid(command.productId) ?? command.productId;
    const allowed = configuration.check(command.actor, productId);
    if (allowed.isErr()) return allowed;
    const loaded = await loadProduct(products, productId);
    if (loaded.isErr()) return loaded;
    const ctx = contexts.create({ actor: command.actor, correlationId: command.correlationId });
    // The caps before the bytes, on a copy that is never saved: a file that cannot fit is never stored. The unit of work checks them again with the version.
    const early = loaded.unwrap().attachSignatureFile({ id: ctx.nextId(), size: command.content?.length ?? 0 }, ctx);
    if (early.isErr()) return early;
    const id = ctx.nextId();
    const stored = await fileStore.put(ctx.tenantId, id, command.filename, command.content);
    if (stored.isErr()) return stored;
    const file = stored.unwrap();
    if (!isServableScan(file.scanStatus)) {
      await fileStore.delete(ctx.tenantId, id);
      return Err(new AttachmentNotAvailableError());
    }
    const outcome = await this.keep(command, productId, ctx, id, file).catch(async (error: unknown) => {
      await fileStore.delete(ctx.tenantId, id).catch(() => undefined); // the row never existed: its bytes must not stay behind
      throw error;
    });
    if (outcome.isErr()) {
      await fileStore.delete(ctx.tenantId, id);
      return outcome;
    }
    return Ok({ attachmentId: id, filename: file.filename, contentType: file.contentType, size: file.size, scanStatus: file.scanStatus });
  }

  private keep(command: AddSignatureAttachmentCommand, productId: string, ctx: DomainContext, id: string, file: StoredSignatureFile) {
    return this.deps.unitOfWork.run(async (): Promise<Result<void, AddSignatureAttachmentError>> => {
      const loaded = await loadProduct(this.deps.products, productId);
      if (loaded.isErr()) return loaded;
      const product = loaded.unwrap();
      const attached = product.attachSignatureFile({ id, size: file.size }, ctx);
      if (attached.isErr()) return attached;
      const saved = await this.deps.products.save(product);
      if (saved.isErr()) return saved;
      await this.deps.files.add({
        id,
        productId: product.id,
        filename: file.filename,
        type: file.type,
        size: file.size,
        sha256: file.sha256,
        scanStatus: file.scanStatus,
        uploadedBy: uploaderOf(command.actor),
        uploadedAt: ctx.now,
        detachedAt: null,
      });
      return Ok(undefined);
    });
  }
}

/** One file of the signature as its configuration page lists it. */
export interface ListedSignatureAttachment {
  readonly attachmentId: string;
  /** PERSONAL DATA: the name it was uploaded with. */
  readonly filename: string;
  readonly size: number;
  readonly scanStatus: ScanStatus;
}

/** ADR-0087 §5: the files of the signature, in the order they were added, for the PRODUCT_ADMIN of the product. A detached file is not listed. */
export class ListSignatureAttachments {
  constructor(private readonly deps: Pick<SignatureAttachmentDeps, 'products' | 'files' | 'configuration'>) {}

  async execute(query: { readonly actor: ActorRef; readonly productId: string }): Promise<Result<ListedSignatureAttachment[], ProductAdministrationNotAllowedError | ProductNotFoundError>> {
    const productId = canonicalUuid(query.productId) ?? query.productId;
    const allowed = this.deps.configuration.check(query.actor, productId);
    if (allowed.isErr()) return allowed;
    const loaded = await loadProduct(this.deps.products, productId);
    if (loaded.isErr()) return loaded;
    const rows = new Map((await this.deps.files.listOf(productId)).map((file) => [file.id, file]));
    return Ok(
      loaded
        .unwrap()
        .signatureFiles.flatMap((ref) => rows.get(ref.id) ?? [])
        .map((file) => ({ attachmentId: file.id, filename: file.filename, size: file.size, scanStatus: file.scanStatus })),
    );
  }
}

export interface RemoveSignatureAttachmentCommand {
  readonly actor: ActorRef;
  /** The caller's text: it arrives in a path. */
  readonly productId: string;
  /** The caller's text: it arrives in a path. */
  readonly attachmentId: string;
  readonly correlationId?: string;
}

export type RemoveSignatureAttachmentError = ProductAdministrationNotAllowedError | ProductNotFoundError | AttachmentNotFoundError | InvalidReplySettingsError | SaveError;

/**
 * ADR-0087 §5: the signature stops having one of its files, by the PRODUCT_ADMIN of the product. A file the signature still shows stays (422
 * `INVALID_REPLY_SETTINGS`, `ATTACHMENT_IN_USE`). Only detached: its row and its bytes stay, because the replies stored with a signature that showed it still
 * show it, until the organization's retention counted from now runs out (ADR-0072 §5-§8, decision S1): the daily purge of the organization is scheduled in
 * the same unit of work (one at a time; it only reports until the retention is saved).
 */
export class RemoveSignatureAttachment {
  constructor(private readonly deps: Pick<SignatureAttachmentDeps, 'products' | 'files' | 'scheduler' | 'configuration' | 'unitOfWork' | 'contexts'>) {}

  async execute(command: RemoveSignatureAttachmentCommand): Promise<Result<void, RemoveSignatureAttachmentError>> {
    const productId = canonicalUuid(command.productId) ?? command.productId;
    const allowed = this.deps.configuration.check(command.actor, productId);
    if (allowed.isErr()) return allowed;
    const ctx = this.deps.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    return this.deps.unitOfWork.run(async (): Promise<Result<void, RemoveSignatureAttachmentError>> => {
      const loaded = await loadProduct(this.deps.products, productId);
      if (loaded.isErr()) return loaded;
      const product = loaded.unwrap();
      const detached = product.detachSignatureFile(command.attachmentId, ctx);
      if (detached.isErr()) return detached;
      const saved = await this.deps.products.save(product);
      if (saved.isErr()) return saved;
      await this.deps.files.markDetached(product.id, command.attachmentId, ctx.now); // detach accepted it: an id, in any letter case
      await this.deps.scheduler.schedule(expireSignatureAttachmentsTaskOf(ctx.now));
      return Ok(undefined);
    });
  }
}

/** A file of the signature to send to whoever may read it: its facts and its bytes, as a stream. */
export interface SignatureAttachmentDownload {
  /** PERSONAL DATA: the name it was uploaded with, for the `Content-Disposition` of the answer only. */
  readonly filename: string;
  readonly contentType: string;
  readonly size: number;
  /** A raster image a browser shows: the only kind the panel may preview inline (ADR-0049 §4). */
  readonly inlinable: boolean;
  readonly content: AsyncIterable<Uint8Array>;
}

export type OpenSignatureAttachmentError = ProductAdministrationNotAllowedError | AttachmentNotFoundError | AttachmentNotAvailableError | AttachmentExpiredError;

/**
 * ADR-0087 §5: the bytes of one file of the signature, for every agent with a role in the product (ADR-0038 reads): the preview of the panel and the signature
 * of a stored reply, which may show a file the signature has since dropped, so detached files are served too. 404 for a file that is not the product's,
 * 410 for one its retention purged or is purging (as a ticket's file, ADR-0072 §8: the reply then shows the image's label); 409 for one the scanner holds back. The bytes come from the store of the
 * organization; a kept row whose bytes are gone is a fault (500), not an outcome.
 */
export class OpenSignatureAttachment {
  constructor(private readonly deps: Pick<SignatureAttachmentDeps, 'files' | 'fileStore' | 'reads'>) {}

  async execute(query: { readonly actor: ActorRef; readonly productId: string; readonly attachmentId: string }): Promise<Result<SignatureAttachmentDownload, OpenSignatureAttachmentError>> {
    const productId = canonicalUuid(query.productId) ?? query.productId;
    const allowed = this.deps.reads.check(query.actor, productId);
    if (allowed.isErr()) return allowed;
    const found = await this.deps.files.find(productId, query.attachmentId);
    if (found.isNone()) return Err(await this.deps.files.isPurged(productId, query.attachmentId) ? new AttachmentExpiredError() : new AttachmentNotFoundError());
    const file = found.unwrap();
    if (!isServableScan(file.scanStatus)) return Err(new AttachmentNotAvailableError());
    const opened = await this.deps.fileStore.open(query.actor.tenantId, file.id, file.type);
    if (opened.isNone()) throw new Error('The store has no content for a signature file it should hold');
    const { contentType, inlinable, content } = opened.unwrap();
    return Ok({ filename: file.filename, contentType, size: file.size, inlinable, content });
  }
}

/** The bytes of one file of a signature, whole: an image of at most 1 MiB, for an inline `cid:` part of an outgoing e-mail. */
export interface SignatureAttachmentContent {
  /** PERSONAL DATA: the name it was uploaded with. */
  readonly filename: string;
  readonly contentType: string;
  readonly content: Uint8Array;
}

/**
 * ADR-0087 §7 (task T5): what the delivery of a reply reads to attach the images of its stored signature as `cid:` parts: the media type and the bytes of one
 * file of the product's signature, attached or detached (the signature was resolved when the reply was written). No actor: the delivery is the system's, and
 * golden rule 1 is `ReplyToCustomer`'s, which wrote the reply. 404 for a file that is not the product's, 410 for one its retention purged or is purging
 * (the e-mail then writes the image's label for both), 409 for one the scanner holds back; a kept row whose bytes are gone is a fault.
 */
export class ReadSignatureAttachmentContent {
  constructor(private readonly deps: Pick<SignatureAttachmentDeps, 'files' | 'fileStore'>) {}

  async execute(query: { readonly tenantId: TenantId; readonly productId: string; readonly attachmentId: string }): Promise<Result<SignatureAttachmentContent, AttachmentNotFoundError | AttachmentNotAvailableError | AttachmentExpiredError>> {
    const found = await this.deps.files.find(query.productId, query.attachmentId);
    if (found.isNone()) return Err(await this.deps.files.isPurged(query.productId, query.attachmentId) ? new AttachmentExpiredError() : new AttachmentNotFoundError());
    const file = found.unwrap();
    if (!isServableScan(file.scanStatus)) return Err(new AttachmentNotAvailableError());
    const opened = await this.deps.fileStore.open(query.tenantId, file.id, file.type);
    if (opened.isNone()) throw new Error('The store has no content for a signature file it should hold');
    const chunks: Uint8Array[] = [];
    for await (const chunk of opened.unwrap().content) chunks.push(chunk);
    const content = new Uint8Array(chunks.reduce((total, chunk) => total + chunk.length, 0));
    let offset = 0;
    for (const chunk of chunks) {
      content.set(chunk, offset);
      offset += chunk.length;
    }
    return Ok({ filename: file.filename, contentType: opened.unwrap().contentType, content });
  }
}
