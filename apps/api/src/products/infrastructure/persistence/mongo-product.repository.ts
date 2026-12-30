import type { DirectoryWriter } from '../../../shared/infrastructure/directory/global-directory.js';
import { mcpActionsOf } from '../../../shared/kernel/mcp-actions.js';
import { mcpContentOf } from '../../../shared/kernel/mcp-content.js';
import { AggregateWriter } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import { isDuplicateKeyOn } from '../../../shared/infrastructure/persistence/mongo-errors.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { Err, None, Ok, Some } from '../../../shared/kernel/result.js';
import type { Option, Result } from '../../../shared/kernel/result.js';
import { CustomerIssuerTakenError, ProductPrefixTakenError } from '../../domain/product.errors.js';
import { Product } from '../../domain/product.js';
import type { StoredCustomerIdentity } from '../../domain/product.js';
import { copySlaSettings, copySlaTargets, copySlaTimeline } from '../../domain/product-sla.js';
import type { ProductSlaSettings } from '../../domain/product-sla.js';
import type { SlaPolicySet } from '../../domain/sla-policy.js';
import type { ProductRepository } from '../../domain/product.repository.js';
import { PREFIX_INDEX_KEY } from './product.schema.js';
import type { ProductDoc, SatisfactionSurveyDoc, TimeInStatusReportDoc, SlaDoc, SlaPoliciesDoc, WidgetAppearanceDoc } from './product.schema.js';
import { QuoteMode } from '../../../shared/kernel/reply-settings.js';
import type { CustomerLanguage, SenderNameOption } from '../../../shared/kernel/reply-settings.js';
import { isSatisfactionScale } from '../../../shared/kernel/satisfaction-scale.js';
import type { TimeInStatusReportSettings } from '../../../shared/kernel/time-in-status-report-settings.js';
import type { SatisfactionSurveySettings } from '../../../shared/kernel/satisfaction-survey-settings.js';
import { isProductRole, isWorkingProductRole, ProductRole } from '../../../shared/kernel/actor-ref.js';
import { logosOf, parseWidgetAppearance } from '../../../shared/kernel/widget-appearance.js';
import { splitStoredBrand, storedBrandOf } from '../../../shared/infrastructure/persistence/stored-brand.js';
import { publicPagesDocOf, publicPagesOf } from '../../../shared/infrastructure/persistence/public-pages.schema.js';
import type { BrandOptions, WidgetAppearanceOptions } from '../../../shared/kernel/widget-appearance.js';

/** The identity of a stored product; a document of before ADR-0044 has a key set URL and no keys. Only the public members of each key are read back. */
const identityOf = (doc: ProductDoc['customerIdentity'] | undefined): StoredCustomerIdentity | null =>
  doc === null || doc === undefined
    ? null
    : {
        issuer: doc.issuer,
        jwksUri: doc.jwksUri ?? null,
        publicKeys: (doc.publicKeys ?? []).map(({ kid, kty, crv, x, y, n, e }) => ({ kid, kty, ...(crv == null ? {} : { crv }), ...(x == null ? {} : { x }), ...(y == null ? {} : { y }), ...(n == null ? {} : { n }), ...(e == null ? {} : { e }) })),
        algorithms: [...doc.algorithms],
        allowedOrigins: [...(doc.allowedOrigins ?? [])],
      };

/**
 * The SLA as stored (ADR-0058), `null` for a product stored before it. The document has the shape of the domain's settings (`SlaDoc`, written from validated
 * settings), so both directions are the domain's one deep copy, `copySlaSettings`: a member added to the settings is stored and read back without touching this file.
 */
const slaOf = (doc: SlaDoc | null | undefined): ProductSlaSettings | null => (doc === null || doc === undefined ? null : copySlaSettings(doc));
const slaDocOf = (sla: ProductSlaSettings | null): SlaDoc | null => (sla === null ? null : copySlaSettings(sla));

/** ADR-0060: the policies as stored (ids as BSON UUIDs, targets in the domain's normalized shape), `null` for a product stored before them. */
const slaPoliciesOf = (doc: SlaPoliciesDoc | null | undefined): SlaPolicySet | null =>
  doc === null || doc === undefined ? null : { defaultPolicyId: fromBinary(doc.defaultPolicyId), policies: doc.policies.map((p) => ({ id: fromBinary(p.id), name: p.name, ...copySlaTargets(p) })) };
const slaPoliciesDocOf = (set: SlaPolicySet | null): SlaPoliciesDoc | null =>
  set === null ? null : { defaultPolicyId: toBinary(set.defaultPolicyId), policies: set.policies.map((p) => ({ id: toBinary(p.id), name: p.name, ...copySlaTargets(p) })) };

/** ADR-0086: stored settings match what configuration validated; a bad `scale` is corruption, not a business outcome. */
const timeInStatusReportOf = (doc: TimeInStatusReportDoc | null | undefined): TimeInStatusReportSettings | null => {
  if (doc === null || doc === undefined) return null; // absent: the default (PRODUCT_ADMIN) applies, no migration
  if (!isWorkingProductRole(doc.minimumRole)) throw new Error('The product has a corrupt time in status report setting');
  return { minimumRole: doc.minimumRole };
};

const satisfactionSurveyOf = (doc: SatisfactionSurveyDoc): SatisfactionSurveySettings => {
  if (!isSatisfactionScale(doc.scale)) throw new Error('The product has corrupt satisfaction survey settings');
  const reportMinimumRole = doc.reportMinimumRole ?? ProductRole.PRODUCT_ADMIN; // stored before ADR-0089: the report stays the PRODUCT_ADMIN's
  if (!isProductRole(reportMinimumRole)) throw new Error('The product has corrupt satisfaction survey settings');
  return {
    enabled: doc.enabled,
    delayHours: doc.delayHours,
    frequencyCapDays: doc.frequencyCapDays,
    scale: doc.scale,
    lowRatingReasons: doc.lowRatingReasons.map((r) => ({ id: fromBinary(r.id), text: r.text, archived: r.archived ?? false })), // stored before ADR-0089: active
    lowRatingBellEnabled: doc.lowRatingBellEnabled,
    reportMinimumRole,
    excludedCompanyIds: (doc.excludedCompanyIds ?? []).map((id) => fromBinary(id)), // stored before ADR-0086 §11: none excluded
    excludedTopicIds: (doc.excludedTopicIds ?? []).map((id) => fromBinary(id)),
    template: doc.template ?? null,
  };
};

/** ADR-0107: stored options are what the kernel parser produced; parsed again on read, so anything else is corruption, not a business outcome. */
const widgetAppearanceOf = (doc: WidgetAppearanceDoc | null | undefined): WidgetAppearanceOptions | null => {
  if (doc === null || doc === undefined) return null;
  const parsed = parseWidgetAppearance(doc);
  if (parsed.isErr()) throw new Error('The product has a corrupt widget appearance');
  return parsed.unwrap();
};

type BrandDocs = Pick<ProductDoc, 'brand' | 'brandHighlight' | 'brandTasuCategory'>;

/** ADR-0163 §1: a brand and what is stored beside it (`BesideBrandDocs`). */
const brandOf = ({ brand, brandHighlight, brandTasuCategory }: BrandDocs): BrandOptions | null => {
  if ([brand, brandHighlight, brandTasuCategory].every((stored) => stored === null || stored === undefined)) return null;
  const parsed = storedBrandOf(brand ?? {}, { highlight: brandHighlight, tasuCategory: brandTasuCategory });
  if (parsed.isErr()) throw new Error('The product has a corrupt brand');
  return parsed.unwrap();
};

const brandDocsOf = (options: BrandOptions | null): Required<BrandDocs> => {
  if (options === null) return { brand: null, brandHighlight: null, brandTasuCategory: null };
  const { brand, highlight, tasuCategory } = splitStoredBrand<WidgetAppearanceDoc>(options);
  return { brand, brandHighlight: highlight, brandTasuCategory: tasuCategory };
};

/** The parsed options as plain nested values: colours as `#rrggbb` text, logos as their reference text. */
const widgetAppearanceDocOf = (options: WidgetAppearanceOptions | null): WidgetAppearanceDoc | null => (options === null ? null : (JSON.parse(JSON.stringify(options)) as WidgetAppearanceDoc));

export class MongoProductRepository implements ProductRepository {
  constructor(
    private readonly products: TenantScopedCollection<ProductDoc>,
    private readonly writer: AggregateWriter,
    /** The global directory (ADR-0030 §3): the tenant of the product, what the widget's preflight asks, and its customer issuer, unique in the installation. */
    private readonly directory: Pick<DirectoryWriter, 'recordProduct' | 'forgetProduct'>,
  ) {}

  async findById(id: string): Promise<Option<Product>> {
    const doc = await this.products.findOne({ _id: toBinary(id) });
    return doc === null ? None : Some(this.productOf(doc));
  }

  /** On the unique `{ tenantId, prefix }` index (`PREFIX_INDEX_KEY`): at most one document. */
  async findByPrefix(prefix: string): Promise<Option<Product>> {
    const doc = await this.products.findOne({ prefix });
    return doc === null ? None : Some(this.productOf(doc));
  }

  private productOf(doc: ProductDoc): Product {
    return Product.fromSnapshot({
      id: fromBinary(doc._id),
      version: doc.version,
      name: doc.name,
      prefix: doc.prefix,
      active: doc.active,
      customerIdentity: identityOf(doc.customerIdentity),
      replySettings:
        doc.replySettings === null || doc.replySettings === undefined
          ? null
          : {
              undoWindowSeconds: doc.replySettings.undoWindowSeconds,
              senderName: doc.replySettings.senderName as SenderNameOption,
              signature: doc.replySettings.signature ?? null,
              customerLanguage: doc.replySettings.customerLanguage as CustomerLanguage,
              quoteMode: (doc.replySettings.quoteMode ?? QuoteMode.NONE) as QuoteMode, // stored before ADR-0073: quoted nothing is the default now
            },
      signatureFiles: (doc.signatureFiles ?? []).map((file) => ({ id: fromBinary(file.id), size: file.size })), // none before ADR-0087
      acknowledgement: doc.acknowledgement === null || doc.acknowledgement === undefined ? null : { enabled: doc.acknowledgement.enabled, template: doc.acknowledgement.template ?? null },
      escalationNotice: doc.escalationNotice === null || doc.escalationNotice === undefined ? null : { enabled: doc.escalationNotice.enabled, template: doc.escalationNotice.template ?? null },
      satisfactionSurvey: doc.satisfactionSurvey === null || doc.satisfactionSurvey === undefined ? null : satisfactionSurveyOf(doc.satisfactionSurvey),
      widgetAppearance: widgetAppearanceOf(doc.widget),
      brand: brandOf(doc),
      publicPages: doc.publicPages === null || doc.publicPages === undefined ? null : publicPagesOf(doc.publicPages),
      retainedLogos: logosOf(widgetAppearanceOf(doc.widgetAppearance) ?? {}),
      receivesInternalRequests: doc.receivesInternalRequests ?? false, // stored before ADR-0110: off
      mcpContent: mcpContentOf(doc.mcpContent), // stored before ADR-0104, or a kind left out: off
      mcpActions: mcpActionsOf(doc.mcpActions), // stored before ADR-0153: off
      timeInStatusReport: timeInStatusReportOf(doc.timeInStatusReport),
      sla: slaOf(doc.sla),
      slaTimeline: doc.slaTimeline === null || doc.slaTimeline === undefined ? null : copySlaTimeline({ enabledAt: doc.slaTimeline.enabledAt ?? null, calendarHistory: doc.slaTimeline.calendarHistory ?? [] }),
      slaPolicies: slaPoliciesOf(doc.slaPolicies),
    });
  }

  async save(product: Product): Promise<Result<void, ConcurrencyError | ProductPrefixTakenError | CustomerIssuerTakenError>> {
    if (product.isDeleted) return this.remove(product);
    const s = product.toSnapshot();
    try {
      // The product and its directory entry in one unit of work: neither exists without the other.
      return await this.writer.atomically(async (): Promise<Result<void, ConcurrencyError | CustomerIssuerTakenError>> => {
        const saved = await this.writer.saveAggregate(this.products, product, {
          aggregateType: 'Product',
          // jwksUri null and publicKeys [] are written, never left out: an update that left a field out would keep the other key source.
          document: {
            _id: toBinary(s.id),
            name: s.name,
            prefix: s.prefix,
            active: s.active,
            customerIdentity: s.customerIdentity === null ? null : { ...s.customerIdentity, publicKeys: s.customerIdentity.publicKeys.map((key) => ({ ...key })) },
            // ADR-0087 §1: every signature this build writes was checked as markdown of the subset, so it carries the marker the migration looks for.
            replySettings: s.replySettings === null ? null : { ...s.replySettings, signatureFormat: 'MARKDOWN' },
            signatureFiles: s.signatureFiles.map((file) => ({ id: toBinary(file.id), size: file.size })),
            acknowledgement: s.acknowledgement === null ? null : { ...s.acknowledgement },
            escalationNotice: s.escalationNotice === null ? null : { ...s.escalationNotice },
            satisfactionSurvey:
              s.satisfactionSurvey === null
                ? null
                : {
                    ...s.satisfactionSurvey,
                    lowRatingReasons: s.satisfactionSurvey.lowRatingReasons.map((r) => ({ id: toBinary(r.id), text: r.text, archived: r.archived })),
                    excludedCompanyIds: s.satisfactionSurvey.excludedCompanyIds.map((id) => toBinary(id)),
                    excludedTopicIds: s.satisfactionSurvey.excludedTopicIds.map((id) => toBinary(id)),
                  },
            // ADR-0163: `widgetAppearance`, the field of before the brand, is left out on purpose: a `$set` without it keeps what earlier versions read.
            widget: widgetAppearanceDocOf(s.widgetAppearance),
            ...brandDocsOf(s.brand),
            publicPages: s.publicPages === null ? null : publicPagesDocOf(s.publicPages),
            receivesInternalRequests: s.receivesInternalRequests,
            mcpContent: { ...s.mcpContent },
            mcpActions: { ...s.mcpActions },
            timeInStatusReport: s.timeInStatusReport === null ? null : { ...s.timeInStatusReport },
            sla: slaDocOf(s.sla),
            slaTimeline: s.slaTimeline === null ? null : copySlaTimeline(s.slaTimeline),
            slaPolicies: slaPoliciesDocOf(s.slaPolicies),
          },
        });
        if (saved.isErr()) return saved;
        const recorded = await this.directory.recordProduct({
          productId: s.id,
          active: s.active,
          allowedOrigins: s.customerIdentity?.allowedOrigins ?? [],
          issuer: s.customerIdentity?.issuer ?? null,
        });
        // ADR-0030 §6: one issuer belongs to one product in the whole installation; the directory's unique key decides, also under a race.
        return recorded === 'ISSUER_TAKEN' ? Err(new CustomerIssuerTakenError()) : Ok(undefined);
      });
    } catch (error) {
      // The writer rethrows violations of indexes other than _id: only this repository knows what the prefix index means.
      if (isDuplicateKeyOn(error, ...(Object.keys(PREFIX_INDEX_KEY) as [string, ...string[]]))) return Err(new ProductPrefixTakenError(s.prefix));
      throw error;
    }
  }

  /**
   * ADR-0115 §3: the definitive delete. The document goes, conditional on the version it was loaded with, with its directory entry (and its customer issuer) and its
   * event, in one unit of work: a delete that fails leaves all three.
   */
  private async remove(product: Product): Promise<Result<void, ConcurrencyError>> {
    const events = product.peekEvents();
    const outcome = await this.writer.atomically(async (): Promise<Result<void, ConcurrencyError>> => {
      const { deletedCount } = await this.products.deleteOne({ _id: toBinary(product.id), version: product.version });
      if (deletedCount === 0) return Err(new ConcurrencyError('Product', product.id));
      await this.directory.forgetProduct(product.id);
      await this.writer.record(events);
      return Ok(undefined);
    });
    if (outcome.isOk()) product.acknowledgeEvents(events);
    return outcome;
  }
}
