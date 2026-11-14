import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { InvalidEnvironmentError } from '../../../../config/env.js';
import { parseWidgetBundleEnv } from '../widget-bundle.config.js';

describe('parseWidgetBundleEnv', () => {
  it('reads the bundle from /app/widget, where the image carries it, and has no version without TASUKE_VERSION', () => {
    expect(parseWidgetBundleEnv({})).toEqual({ directory: '/app/widget' });
  });

  it('takes WIDGET_BUNDLE_DIR, resolved against the working directory, and the running version', () => {
    expect(parseWidgetBundleEnv({ WIDGET_BUNDLE_DIR: ' ../../packages/widget/dist/served ', TASUKE_VERSION: '0.10.0' })).toEqual({
      directory: resolve('../../packages/widget/dist/served'),
      version: '0.10.0',
    });
  });

  it('fails the boot on a malformed TASUKE_VERSION, naming the variable only', () => {
    expect(() => parseWidgetBundleEnv({ TASUKE_VERSION: 'v1 with spaces' })).toThrow(InvalidEnvironmentError);
  });
});
