import type { AfterProductErasure, ProductDataCounts, ProductDataEraser, ProductErasureTarget } from '../../products/application/ports/product-data-eraser.js';
import type { AppLogger } from '../../shared/application/app-logger.js';
import type { TenantScopedCollection } from '../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../shared/infrastructure/persistence/uuid-binary.js';
import type { CannedResponseFileStore } from '../application/ports/canned-response-file.store.js';
import type { CannedResponseAttachmentDoc } from './persistence/canned-response-attachment.schema.js';
import type { CannedResponseDoc } from './persistence/canned-response.schema.js';

/**
 * Implements the products port `ProductDataEraser` (ADR-0114 §3) for the quick replies: every reply of a product, of every scope (personal ones included, only
 * counted: nobody but the owner sees one), archived ones included, with the rows of their own files; the bytes of those files go once the deletion committed, like
 * `DeleteCannedResponse`. Copies already sent on tickets are attachments of those tickets (none, for a product without tickets).
 */
export class CannedResponseProductEraser implements ProductDataEraser {
  readonly name = 'canned-responses';

  constructor(
    private readonly replies: TenantScopedCollection<CannedResponseDoc>,
    private readonly attachments: TenantScopedCollection<CannedResponseAttachmentDoc>,
    private readonly fileStore: CannedResponseFileStore,
    private readonly logger: AppLogger,
  ) {}

  async count(target: ProductErasureTarget): Promise<ProductDataCounts> {
    return { cannedResponses: await this.replies.countDocuments({ productId: toBinary(target.productId) }) };
  }

  async erase(target: ProductErasureTarget): Promise<AfterProductErasure | undefined> {
    const productId = toBinary(target.productId);
    const replyIds = (await this.replies.find({ productId }, { projection: { _id: 1 } })).map((doc) => doc._id);
    if (replyIds.length === 0) return undefined;
    const files = await this.attachments.find({ cannedResponseId: { $in: replyIds } }, { projection: { _id: 1 } });
    await this.attachments.deleteMany({ cannedResponseId: { $in: replyIds } });
    await this.replies.deleteMany({ productId });
    const attachmentIds = files.map((doc) => fromBinary(doc._id));
    return async () => {
      for (const attachmentId of attachmentIds) {
        await this.fileStore.delete(target.tenantId, attachmentId).catch(() => this.logger.warn('canned_response_file_delete_failed', { productId: target.productId, attachmentId }));
      }
    };
  }
}
