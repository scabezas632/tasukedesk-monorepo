import { Logger, Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { WIDGET_BUNDLE_FILES } from './application/ports/widget-bundle.js';
import type { WidgetBundleSource } from './application/ports/widget-bundle.js';
import { GetTasuImage } from './application/tasu-image.js';
import { GetWidgetBundle } from './application/widget-bundle.js';
import { TasuImageController } from './infrastructure/http/tasu-image.controller.js';
import { WidgetBundleController } from './infrastructure/http/widget-bundle.controller.js';
import { FileTasuImageSource } from './infrastructure/widget-bundle/file-tasu-image.source.js';
import { FileWidgetBundleSource } from './infrastructure/widget-bundle/file-widget-bundle.source.js';
import { widgetBundleConfig } from './infrastructure/widget-bundle/widget-bundle.config.js';
import type { WidgetBundleConfig } from './infrastructure/widget-bundle/widget-bundle.config.js';
import { WIDGET_BUNDLE_SOURCE } from './installation.tokens.js';

const logger = new Logger('WidgetBundle');

/**
 * ADR-0113: the bundles the installation serves at `/v1/widget/{file}` and `/v1/widget/{version}/{file}`, for each of WIDGET_BUNDLE_FILES. The files are read from
 * `WIDGET_BUNDLE_DIR` once, at start; without one the API starts anyway, its routes answer 404 and `doctor` warns. No tenancy and no database.
 * ADR-0185 §4: beside them, the images of Tasu of each category.
 */
@Module({
  imports: [ConfigModule.forFeature(widgetBundleConfig)],
  controllers: [WidgetBundleController, TasuImageController],
  providers: [
    {
      provide: WIDGET_BUNDLE_SOURCE,
      useFactory: (config: WidgetBundleConfig): WidgetBundleSource => {
        const source = new FileWidgetBundleSource(config.directory);
        // The directory is a path of the image, never a secret; `doctor` says the same as a warning.
        for (const file of WIDGET_BUNDLE_FILES) {
          if (source.current(file).isNone()) logger.warn(`widget_bundle_missing directory=${config.directory} file=${file}`);
        }
        return source;
      },
      inject: [widgetBundleConfig.KEY],
    },
    { provide: GetWidgetBundle, useFactory: (source: WidgetBundleSource, config: WidgetBundleConfig) => new GetWidgetBundle(source, config.version), inject: [WIDGET_BUNDLE_SOURCE, widgetBundleConfig.KEY] },
    {
      provide: GetTasuImage,
      useFactory: (config: WidgetBundleConfig) => {
        const source = new FileTasuImageSource(config.directory);
        for (const file of source.missing()) logger.warn(`widget_tasu_image_missing directory=${config.directory} file=${file}`);
        return new GetTasuImage(source);
      },
      inject: [widgetBundleConfig.KEY],
    },
  ],
})
export class WidgetBundleModule {}
