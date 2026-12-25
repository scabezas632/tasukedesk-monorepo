import { resolve } from 'node:path';
import { registerAs } from '@nestjs/config';
import { parseAppVersion } from '../../../config/app-version.config.js';

/** Where the API image carries the widget bundle (apps/api/Dockerfile). */
export const DEFAULT_WIDGET_BUNDLE_DIR = '/app/widget';

export interface WidgetBundleConfig {
  /** `WIDGET_BUNDLE_DIR` (default `/app/widget`): the directory that holds `tasuke-widget.js`, `tasuke-academy.js` and their `.br`/`.gz` forms, resolved against the working directory. */
  readonly directory: string;
  /** `TASUKE_VERSION`: the version the versioned URL serves (ADR-0113 §1); absent in a local build, which has the stable URL only (decision 7). */
  readonly version?: string;
}

/** A malformed `TASUKE_VERSION` fails the boot, as the migrations' configuration does; a missing directory does not (the routes answer 404). */
export function parseWidgetBundleEnv(env: NodeJS.ProcessEnv): WidgetBundleConfig {
  const directory = env['WIDGET_BUNDLE_DIR']?.trim() ?? '';
  const version = parseAppVersion(env);
  return { directory: resolve(directory === '' ? DEFAULT_WIDGET_BUNDLE_DIR : directory), ...(version !== undefined && { version }) };
}

/** Typed `widgetBundle` namespace, read when the app is created. */
export const widgetBundleConfig = registerAs('widgetBundle', (): WidgetBundleConfig => parseWidgetBundleEnv(process.env));
