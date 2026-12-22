import type { AppLogger } from '../../../shared/application/app-logger.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { WidgetLogoRef } from '../../../shared/kernel/widget-appearance.js';
import type { AfterProductErasure, ProductDataCounts, ProductDataEraser, ProductErasureTarget } from '../../application/ports/product-data-eraser.js';
import type { SignatureFileStore } from '../../application/ports/signature-file.store.js';
import type { WidgetLogoStore } from '../../application/ports/widget-logos.js';
import type { CompanySlaAssignmentDoc } from './company-sla-assignment.schema.js';
import type { CompanyTagAssignmentDoc } from './company-tag-assignment.schema.js';
import type { CustomFieldCatalogDoc } from './custom-field-catalog.schema.js';
import type { ProductDoc } from './product.schema.js';
import type { SignatureAttachmentDoc } from './signature-attachment.schema.js';
import type { StatusCatalogDoc } from './status-catalog.schema.js';
import type { TagCatalogDoc } from './tag-catalog.schema.js';
import type { TeamDoc } from './team.schema.js';
import type { TopicTreeDoc } from './topic-tree.schema.js';
import type { WorkflowCanvasLayoutDoc } from './workflow-canvas-layout.schema.js';
import type { WorkflowDoc } from './workflow.schema.js';

/** The products' own collections of a product, each tenant-scoped. The product document itself is read here and removed by its repository (`DeleteProduct`). */
export interface ProductsOwnCollections {
  readonly products: TenantScopedCollection<ProductDoc>;
  readonly teams: TenantScopedCollection<TeamDoc>;
  readonly statusCatalogs: TenantScopedCollection<StatusCatalogDoc>;
  readonly topicTrees: TenantScopedCollection<TopicTreeDoc>;
  /** ADR-0118 §2: the custom field catalog, one document per product. */
  readonly customFieldCatalogs: TenantScopedCollection<CustomFieldCatalogDoc>;
  readonly tagCatalogs: TenantScopedCollection<TagCatalogDoc>;
  readonly canvasLayouts: TenantScopedCollection<WorkflowCanvasLayoutDoc>;
  readonly workflows: TenantScopedCollection<WorkflowDoc>;
  readonly companySlaAssignments: TenantScopedCollection<CompanySlaAssignmentDoc>;
  readonly companyTags: TenantScopedCollection<CompanyTagAssignmentDoc>;
  readonly signatureAttachments: TenantScopedCollection<SignatureAttachmentDoc>;
}

export interface ProductsOwnFileStores {
  readonly widgetLogos: WidgetLogoStore;
  readonly signatureFiles: SignatureFileStore;
  /** For bytes a store could not delete once their rows were gone: ids only. */
  readonly logger: AppLogger;
}

/**
 * The products context's `ProductDataEraser` (ADR-0115 §3): the teams, the status catalog, the topic tree, the custom field catalog (ADR-0118), the tag catalog, the workflow versions and their canvas,
 * the companies' SLA policies and tags, and the signature files of a product; the SLA policies and the widget logos live in the product document, which its
 * repository removes. The bytes of the logos and of the signature files go once the deletion committed.
 */
export class ProductsProductEraser implements ProductDataEraser {
  readonly name = 'products';

  constructor(
    private readonly docs: ProductsOwnCollections,
    private readonly files: ProductsOwnFileStores,
  ) {}

  async count(target: ProductErasureTarget): Promise<ProductDataCounts> {
    const productId = toBinary(target.productId);
    const byId = { _id: productId };
    const [product, catalog, tree, tags, teams, workflowVersions, signatureFiles] = await Promise.all([
      this.docs.products.findOne(byId, { projection: { slaPolicies: 1, ...LOGO_FIELDS } }),
      this.docs.statusCatalogs.findOne(byId, { projection: { statuses: 1 } }),
      this.docs.topicTrees.findOne(byId, { projection: { topics: 1 } }),
      this.docs.tagCatalogs.findOne(byId, { projection: { tags: 1 } }),
      this.docs.teams.countDocuments({ productId }),
      this.docs.workflows.countDocuments({ productId }),
      this.docs.signatureAttachments.countDocuments({ productId }),
    ]);
    return {
      teams,
      statuses: catalog?.statuses.length ?? 0,
      topics: tree?.topics.length ?? 0,
      tags: tags?.tags.length ?? 0,
      workflowVersions,
      slaPolicies: product?.slaPolicies?.policies.length ?? 0,
      signatureFiles,
      widgetLogos: product === null ? 0 : logosOf(product).length,
    };
  }

  async erase(target: ProductErasureTarget): Promise<AfterProductErasure> {
    const productId = toBinary(target.productId);
    const byId = { _id: productId };
    const product = await this.docs.products.findOne(byId, { projection: LOGO_FIELDS });
    const logos = product === null ? [] : logosOf(product);
    const signatureFileIds = (await this.docs.signatureAttachments.find({ productId }, { projection: { _id: 1 } })).map((doc) => fromBinary(doc._id));
    await this.docs.teams.deleteMany({ productId });
    await this.docs.workflows.deleteMany({ productId });
    await this.docs.companySlaAssignments.deleteMany({ productId });
    await this.docs.companyTags.deleteMany({ productId });
    await this.docs.signatureAttachments.deleteMany({ productId });
    await this.docs.statusCatalogs.deleteMany(byId); // one document per product, `_id` the product id
    await this.docs.topicTrees.deleteMany(byId);
    await this.docs.customFieldCatalogs.deleteMany(byId);
    await this.docs.tagCatalogs.deleteMany(byId);
    await this.docs.canvasLayouts.deleteMany(byId);
    return () => this.deleteBytes(target, logos, signatureFileIds);
  }

  private async deleteBytes(target: ProductErasureTarget, logos: readonly string[], signatureFileIds: readonly string[]): Promise<void> {
    for (const ref of logos) {
      await this.files.widgetLogos.delete(target.tenantId, WidgetLogoRef(ref)).catch(() => this.files.logger.warn('product_widget_logo_delete_failed', { productId: target.productId }));
    }
    for (const id of signatureFileIds) {
      await this.files.signatureFiles.delete(target.tenantId, id).catch(() => this.files.logger.warn('product_signature_file_delete_failed', { productId: target.productId, attachmentId: id }));
    }
  }
}

/** Every field of the product that names a logo, the one of before the brand included (ADR-0163). */
const LOGO_FIELDS = { brand: 1, widget: 1, publicPages: 1, widgetAppearance: 1 } as const;

/** The logo references of the product, each once: after the migration to the brand two fields may name the same file. */
function logosOf(product: Pick<ProductDoc, keyof typeof LOGO_FIELDS>): string[] {
  const logos = [product.brand, product.widget, product.publicPages, product.widgetAppearance].flatMap((level) => [level?.logo?.light, level?.logo?.dark]);
  return [...new Set(logos.filter((ref): ref is string => typeof ref === 'string'))];
}
