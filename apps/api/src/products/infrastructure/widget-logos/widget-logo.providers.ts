import { S3Client } from '@aws-sdk/client-s3';
import type { Provider } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { ChangeOrganizationBrandLogo, ConfigureOrganizationBrand, GetOrganizationBrandLogo } from '../../../installation/application/organization-brand.js';
import { ChangeOrganizationPublicPagesLogo, ConfigureOrganizationPublicPages, GetOrganizationPublicPagesLogo } from '../../../installation/application/organization-public-pages.js';
import { ChangeOrganizationWidgetLogo, GetOrganizationWidgetLogo } from '../../../installation/application/organization-widget-appearance-logo.js';
import { ConfigureOrganizationWidgetAppearance } from '../../../installation/application/organization-widget-appearance.js';
import type { ProductWidgetAppearances } from '../../../installation/application/ports/product-widget-appearances.js';
import type { WidgetAppearanceSettings } from '../../../installation/application/ports/widget-appearance-settings.js';
import { WIDGET_APPEARANCE_SETTINGS } from '../../../installation/installation.tokens.js';
import type { EventRecorder } from '../../../shared/application/event-recorder.js';
import type { UnitOfWork } from '../../../shared/application/unit-of-work.js';
import { TENANT_RESOLVER } from '../../../shared/infrastructure/directory/directory.tokens.js';
import { EVENT_RECORDER } from '../../../shared/infrastructure/messaging/messaging.tokens.js';
import { NestAppLogger } from '../../../shared/infrastructure/nest-app-logger.js';
import { TENANT_MODELS, UNIT_OF_WORK } from '../../../shared/infrastructure/persistence/persistence.tokens.js';
import type { TenantModels } from '../../../shared/infrastructure/persistence/tenant-models.js';
import type { TenantResolver } from '../../../shared/infrastructure/tenancy/tenant-resolver.js';
import type { DomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { DOMAIN_CONTEXT_FACTORY } from '../../../shared/shared.tokens.js';
import { attachmentsConfig } from '../../../ticketing/infrastructure/attachments/attachments.config.js';
import type { WidgetLogoNormalizer, WidgetLogoStore } from '../../application/ports/widget-logos.js';
import { ProductConfigurationPolicy } from '../../application/product-configuration.policy.js';
import { ProductCreationPolicy } from '../../application/product-creation.policy.js';
import { ConfigureProductGroupWidgetAppearance, GetProductGroupWidgetAppearance } from '../../application/product-group-widget-appearance.js';
import { ChangeProductGroupWidgetLogo, GetProductGroupWidgetLogo } from '../../application/product-group-widget-logo.js';
import { ChangeProductBrandLogo, ConfigureProductBrand, GetProductBrand, GetProductBrandLogo } from '../../application/product-brand.js';
import { ChangeProductPublicPagesLogo, ConfigureProductPublicPages, GetProductPublicPages, GetProductPublicPagesLogo } from '../../application/product-public-pages.js';
import { ConfigureProductWidgetAppearance, GetProductWidgetAppearance } from '../../application/product-widget-appearance.js';
import type { OrganizationWidgetAppearanceReader } from '../../application/product-widget-appearance.js';
import { ChangeProductWidgetLogo, GetProductWidgetLogo } from '../../application/product-widget-logo.js';
import { GetPublicWidgetLogo } from '../../application/public-widget-appearance.js';
import type { ProductGroupRepository } from '../../domain/product-group.repository.js';
import type { ProductRepository } from '../../domain/product.repository.js';
import { ORGANIZATION_WIDGET_APPEARANCE_READER, PRODUCT_GROUP_REPOSITORY, PRODUCT_REPOSITORY, PRODUCT_WIDGET_APPEARANCES, WIDGET_LOGO_NORMALIZER, WIDGET_LOGO_STORE } from '../../products.tokens.js';
import { ProductsPublicWidgetAppearanceDirectory } from '../public-widget-appearance.directory.js';
import { GridFsWidgetLogoStore } from './gridfs-widget-logo.store.js';
import { S3WidgetLogoStore } from './s3-widget-logo.store.js';
import { SharpWidgetLogoNormalizer } from './sharp-widget-logo.normalizer.js';

/**
 * ADR-0107 §21: the logos live where `ATTACHMENT_STORE` puts the attachments, in a space of their own, chosen like the avatars' (ADR-0102 §2.4). S3 reuses the
 * attachments' bucket, region, prefix, KMS key and endpoint; GridFS uses the `widget_logos` bucket of the organization's database.
 */
export function widgetLogoStoreOf(config: ConfigType<typeof attachmentsConfig>, models: TenantModels): WidgetLogoStore {
  if (config.store !== 's3' || config.s3 === undefined) return new GridFsWidgetLogoStore(models);
  const s3 = config.s3;
  const client = new S3Client({ region: s3.region, ...(s3.endpoint === undefined ? {} : { endpoint: s3.endpoint, forcePathStyle: true }) });
  return new S3WidgetLogoStore(client, { bucket: s3.bucket, prefix: s3.prefix, ...(s3.kmsKeyId === undefined ? {} : { kmsKeyId: s3.kmsKeyId }) });
}

const logoDeps = (normalizer: WidgetLogoNormalizer, store: WidgetLogoStore, context: string) => ({ normalizer, store, logger: new NestAppLogger(context) });

/**
 * The logos of both levels, of the widget, of the brand and of the public pages (ADR-0163) (ADR-0107 §21, §22), provided by products, which owns their store. The organization's logo use cases save through their own
 * instance of installation's `ConfigureOrganizationWidgetAppearance` (stateless, the same dependencies as installation's), so the controller of the organization's
 * page reads them from `ProductsModule`, which installation already imports.
 */
export const WIDGET_LOGO_PROVIDERS: readonly Provider[] = [
  { provide: WIDGET_LOGO_STORE, useFactory: widgetLogoStoreOf, inject: [attachmentsConfig.KEY, TENANT_MODELS] },
  { provide: WIDGET_LOGO_NORMALIZER, useFactory: (): WidgetLogoNormalizer => new SharpWidgetLogoNormalizer() },
  {
    provide: ChangeProductWidgetLogo,
    useFactory: (products: ProductRepository, configure: ConfigureProductWidgetAppearance, normalizer: WidgetLogoNormalizer, store: WidgetLogoStore) =>
      new ChangeProductWidgetLogo({ products, policy: new ProductConfigurationPolicy(), configure, ...logoDeps(normalizer, store, ChangeProductWidgetLogo.name) }),
    inject: [PRODUCT_REPOSITORY, ConfigureProductWidgetAppearance, WIDGET_LOGO_NORMALIZER, WIDGET_LOGO_STORE],
  },
  {
    provide: ChangeProductPublicPagesLogo,
    useFactory: (products: ProductRepository, configure: ConfigureProductPublicPages, normalizer: WidgetLogoNormalizer, store: WidgetLogoStore) =>
      new ChangeProductPublicPagesLogo({ products, policy: new ProductConfigurationPolicy(), configure, ...logoDeps(normalizer, store, ChangeProductPublicPagesLogo.name) }),
    inject: [PRODUCT_REPOSITORY, ConfigureProductPublicPages, WIDGET_LOGO_NORMALIZER, WIDGET_LOGO_STORE],
  },
  { provide: GetProductPublicPagesLogo, useFactory: (pages: GetProductPublicPages, store: WidgetLogoStore) => new GetProductPublicPagesLogo(pages, store), inject: [GetProductPublicPages, WIDGET_LOGO_STORE] },
  {
    provide: ChangeOrganizationPublicPagesLogo,
    useFactory: (settings: WidgetAppearanceSettings, events: EventRecorder, uow: UnitOfWork, contexts: DomainContextFactory, normalizer: WidgetLogoNormalizer, store: WidgetLogoStore) =>
      new ChangeOrganizationPublicPagesLogo({ configure: new ConfigureOrganizationPublicPages(settings, events, uow, contexts), ...logoDeps(normalizer, store, ChangeOrganizationPublicPagesLogo.name) }),
    inject: [WIDGET_APPEARANCE_SETTINGS, EVENT_RECORDER, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY, WIDGET_LOGO_NORMALIZER, WIDGET_LOGO_STORE],
  },
  {
    provide: GetOrganizationPublicPagesLogo,
    useFactory: (settings: WidgetAppearanceSettings, store: WidgetLogoStore) => new GetOrganizationPublicPagesLogo(settings, store),
    inject: [WIDGET_APPEARANCE_SETTINGS, WIDGET_LOGO_STORE],
  },
  {
    provide: ChangeProductBrandLogo,
    useFactory: (products: ProductRepository, configure: ConfigureProductBrand, normalizer: WidgetLogoNormalizer, store: WidgetLogoStore) =>
      new ChangeProductBrandLogo({ products, policy: new ProductConfigurationPolicy(), configure, ...logoDeps(normalizer, store, ChangeProductBrandLogo.name) }),
    inject: [PRODUCT_REPOSITORY, ConfigureProductBrand, WIDGET_LOGO_NORMALIZER, WIDGET_LOGO_STORE],
  },
  { provide: GetProductBrandLogo, useFactory: (brand: GetProductBrand, store: WidgetLogoStore) => new GetProductBrandLogo(brand, store), inject: [GetProductBrand, WIDGET_LOGO_STORE] },
  { provide: GetProductWidgetLogo, useFactory: (appearance: GetProductWidgetAppearance, store: WidgetLogoStore) => new GetProductWidgetLogo(appearance, store), inject: [GetProductWidgetAppearance, WIDGET_LOGO_STORE] },
  {
    provide: ChangeProductGroupWidgetLogo,
    // ADR-0116 §5: a group's logos, for the TENANT_ADMIN, saved through the group's own configure use case.
    useFactory: (groups: ProductGroupRepository, configure: ConfigureProductGroupWidgetAppearance, normalizer: WidgetLogoNormalizer, store: WidgetLogoStore) =>
      new ChangeProductGroupWidgetLogo({ groups, policy: new ProductCreationPolicy(), configure, ...logoDeps(normalizer, store, ChangeProductGroupWidgetLogo.name) }),
    inject: [PRODUCT_GROUP_REPOSITORY, ConfigureProductGroupWidgetAppearance, WIDGET_LOGO_NORMALIZER, WIDGET_LOGO_STORE],
  },
  {
    provide: GetProductGroupWidgetLogo,
    useFactory: (appearance: GetProductGroupWidgetAppearance, store: WidgetLogoStore) => new GetProductGroupWidgetLogo(appearance, store),
    inject: [GetProductGroupWidgetAppearance, WIDGET_LOGO_STORE],
  },
  {
    provide: GetPublicWidgetLogo,
    useFactory: (products: ProductRepository, groups: ProductGroupRepository, tenants: TenantResolver, organization: OrganizationWidgetAppearanceReader, store: WidgetLogoStore) =>
      new GetPublicWidgetLogo(new ProductsPublicWidgetAppearanceDirectory(products, groups, tenants), organization, store),
    inject: [PRODUCT_REPOSITORY, PRODUCT_GROUP_REPOSITORY, TENANT_RESOLVER, ORGANIZATION_WIDGET_APPEARANCE_READER, WIDGET_LOGO_STORE],
  },
  {
    provide: ChangeOrganizationWidgetLogo,
    useFactory: (
      settings: WidgetAppearanceSettings,
      products: ProductWidgetAppearances,
      events: EventRecorder,
      uow: UnitOfWork,
      contexts: DomainContextFactory,
      normalizer: WidgetLogoNormalizer,
      store: WidgetLogoStore,
    ) =>
      new ChangeOrganizationWidgetLogo({
        configure: new ConfigureOrganizationWidgetAppearance(settings, products, events, uow, contexts),
        ...logoDeps(normalizer, store, ChangeOrganizationWidgetLogo.name),
      }),
    inject: [WIDGET_APPEARANCE_SETTINGS, PRODUCT_WIDGET_APPEARANCES, EVENT_RECORDER, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY, WIDGET_LOGO_NORMALIZER, WIDGET_LOGO_STORE],
  },
  {
    provide: ChangeOrganizationBrandLogo,
    useFactory: (
      settings: WidgetAppearanceSettings,
      products: ProductWidgetAppearances,
      events: EventRecorder,
      uow: UnitOfWork,
      contexts: DomainContextFactory,
      normalizer: WidgetLogoNormalizer,
      store: WidgetLogoStore,
    ) =>
      new ChangeOrganizationBrandLogo({
        configure: new ConfigureOrganizationBrand(settings, products, events, uow, contexts),
        ...logoDeps(normalizer, store, ChangeOrganizationBrandLogo.name),
      }),
    inject: [WIDGET_APPEARANCE_SETTINGS, PRODUCT_WIDGET_APPEARANCES, EVENT_RECORDER, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY, WIDGET_LOGO_NORMALIZER, WIDGET_LOGO_STORE],
  },
  {
    provide: GetOrganizationWidgetLogo,
    useFactory: (settings: WidgetAppearanceSettings, store: WidgetLogoStore) => new GetOrganizationWidgetLogo(settings, store),
    inject: [WIDGET_APPEARANCE_SETTINGS, WIDGET_LOGO_STORE],
  },
  {
    provide: GetOrganizationBrandLogo,
    useFactory: (settings: WidgetAppearanceSettings, store: WidgetLogoStore) => new GetOrganizationBrandLogo(settings, store),
    inject: [WIDGET_APPEARANCE_SETTINGS, WIDGET_LOGO_STORE],
  },
];

export const WIDGET_LOGO_EXPORTS = [WIDGET_LOGO_STORE, ChangeProductWidgetLogo, GetProductWidgetLogo, ChangeProductGroupWidgetLogo, GetProductGroupWidgetLogo, GetPublicWidgetLogo, ChangeOrganizationWidgetLogo, GetOrganizationWidgetLogo, ChangeProductBrandLogo, ChangeProductPublicPagesLogo, GetProductPublicPagesLogo, ChangeOrganizationPublicPagesLogo, GetOrganizationPublicPagesLogo, GetProductBrandLogo, ChangeOrganizationBrandLogo, GetOrganizationBrandLogo];
