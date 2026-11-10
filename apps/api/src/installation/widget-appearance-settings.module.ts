import { Module } from '@nestjs/common';
import { MongoModule } from '../shared/infrastructure/persistence/mongo.module.js';
import { TENANT_MODELS } from '../shared/infrastructure/persistence/persistence.tokens.js';
import type { TenantModels } from '../shared/infrastructure/persistence/tenant-models.js';
import { TenantScopedCollection } from '../shared/infrastructure/persistence/tenant-scoped-collection.js';
import type { TenantContext } from '../shared/infrastructure/tenancy/tenant-context.js';
import { TENANT_CONTEXT } from '../shared/infrastructure/tenancy/tenancy.tokens.js';
import { SharedModule } from '../shared/shared.module.js';
import { GetOrganizationWidgetAppearance } from './application/organization-widget-appearance.js';
import type { WidgetAppearanceSettings } from './application/ports/widget-appearance-settings.js';
import { MongoWidgetAppearanceSettings, WidgetAppearanceSettingSchema } from './infrastructure/persistence/mongo-widget-appearance-settings.js';
import type { WidgetAppearanceSettingDoc } from './infrastructure/persistence/mongo-widget-appearance-settings.js';
import { WIDGET_APPEARANCE_SETTINGS } from './installation.tokens.js';

/**
 * ADR-0107 §22: the organization's widget appearance, owned by the installation context. A module of its own, importing no other context, so that products
 * reads the organization's options (each product inherits them) while the installation pages import products to check every product, without a cycle.
 */
@Module({
  imports: [MongoModule, SharedModule],
  providers: [
    {
      provide: WIDGET_APPEARANCE_SETTINGS,
      useFactory: (models: TenantModels, tenants: TenantContext): WidgetAppearanceSettings =>
        new MongoWidgetAppearanceSettings(new TenantScopedCollection(models.model<WidgetAppearanceSettingDoc>('WidgetAppearanceSetting', WidgetAppearanceSettingSchema), tenants)),
      inject: [TENANT_MODELS, TENANT_CONTEXT],
    },
    { provide: GetOrganizationWidgetAppearance, useFactory: (settings: WidgetAppearanceSettings) => new GetOrganizationWidgetAppearance(settings), inject: [WIDGET_APPEARANCE_SETTINGS] },
  ],
  exports: [WIDGET_APPEARANCE_SETTINGS, GetOrganizationWidgetAppearance],
})
export class WidgetAppearanceSettingsModule {}
