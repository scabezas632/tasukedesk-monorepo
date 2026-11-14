import { Logger, Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import type { WidgetBundleSource } from './application/ports/widget-bundle.js';
import { GetWidgetBundle } from './application/widget-bundle.js';
import { WidgetBundleController } from './infrastructure/http/widget-bundle.controller.js';
import { FileWidgetBundleSource } from './infrastructure/widget-bundle/file-widget-bundle.source.js';
import { widgetBundleConfig } from './infrastructure/widget-bundle/widget-bundle.config.js';
import type { WidgetBundleConfig } from './infrastructure/widget-bundle/widget-bundle.config.js';
import { WIDGET_BUNDLE_SOURCE } from './installation.tokens.js';

const logger = new Logger('WidgetBundle');

/**
 * ADR-0113: the widget bundle the installation serves at `/v1/widget/tasuke-widget.js` and `/v1/widget/{version}/tasuke-widget.js`. The file is read from
 * `WIDGET_BUNDLE_DIR` once, at start; without it the API starts anyway, the routes answer 404 and `doctor` warns. No tenancy and no database.
 */
@Module({
  imports: [ConfigModule.forFeature(widgetBundleConfig)],
  controllers: [WidgetBundleController],
  providers: [
    {
      provide: WIDGET_BUNDLE_SOURCE,
      useFactory: (config: WidgetBundleConfig): WidgetBundleSource => {
        const source = new FileWidgetBundleSource(config.directory);
        // The directory is a path of the image, never a secret; `doctor` says the same as a warning.
        if (source.current().isNone()) logger.warn(`widget_bundle_missing directory=${config.directory}`);
        return source;
      },
      inject: [widgetBundleConfig.KEY],
    },
    { provide: GetWidgetBundle, useFactory: (source: WidgetBundleSource, config: WidgetBundleConfig) => new GetWidgetBundle(source, config.version), inject: [WIDGET_BUNDLE_SOURCE, widgetBundleConfig.KEY] },
  ],
})
export class WidgetBundleModule {}
