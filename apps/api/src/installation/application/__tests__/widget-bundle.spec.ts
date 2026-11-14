import { describe, expect, it } from 'vitest';
import { None, Some } from '../../../shared/kernel/result.js';
import { WidgetBundleNotFoundError } from '../../domain/widget-bundle.errors.js';
import type { WidgetBundle, WidgetBundleSource } from '../ports/widget-bundle.js';
import { GetWidgetBundle, isReleaseVersion } from '../widget-bundle.js';

const BUNDLE: WidgetBundle = { identity: new TextEncoder().encode('export{};'), encoded: {}, hash: 'h' };
const holding = (bundle: WidgetBundle | undefined): WidgetBundleSource => ({ current: () => (bundle === undefined ? None : Some(bundle)) });

/** ADR-0113 §1, §3 and decisions 5 and 7: which URL of the bundle exists. */
describe('GetWidgetBundle', () => {
  it('answers the bundle at the stable URL, whatever version runs or none', () => {
    for (const running of ['0.10.0', undefined]) {
      const result = new GetWidgetBundle(holding(BUNDLE), running).execute({});
      expect(result.isOk() && result.unwrap()).toBe(BUNDLE);
    }
  });

  it('answers the bundle at the versioned URL of the version that runs', () => {
    const result = new GetWidgetBundle(holding(BUNDLE), '0.10.0-rc.1').execute({ version: '0.10.0-rc.1' });
    expect(result.isOk() && result.unwrap()).toBe(BUNDLE);
  });

  it.each([
    ['another version', '0.10.0', '0.9.1'],
    ['a longer spelling of the running one', '0.10.0', '0.10.00'],
    ['a version of a build without TASUKE_VERSION', undefined, '0.10.0'],
    ['a running version that is not a release (a commit)', 'abc1234', 'abc1234'],
    ['text that is not a version', '0.10.0', 'appearance'],
  ])('is WIDGET_BUNDLE_NOT_FOUND for %s', (_, running, asked) => {
    const result = new GetWidgetBundle(holding(BUNDLE), running).execute({ version: asked });
    expect(result.isErr() && result.unwrapErr()).toBeInstanceOf(WidgetBundleNotFoundError);
  });

  it('is WIDGET_BUNDLE_NOT_FOUND at both URLs when the installation has no bundle', () => {
    const get = new GetWidgetBundle(holding(undefined), '0.10.0');
    for (const query of [{}, { version: '0.10.0' }]) {
      const result = get.execute(query);
      expect(result.isErr() && result.unwrapErr().code).toBe('WIDGET_BUNDLE_NOT_FOUND');
    }
  });
});

describe('isReleaseVersion', () => {
  it.each(['0.10.0', '1.4.2', '1.4.0-rc.1', '1.4.0-rc.1+build.7', '10.20.30'])('accepts %s', (version) => {
    expect(isReleaseVersion(version)).toBe(true);
  });

  it.each(['', 'v0.10.0', '0.10', '01.2.3', '0.10.0-', 'abc1234', 'tasuke-widget.js', `1.2.3-${'a'.repeat(60)}`])('refuses %j', (version) => {
    expect(isReleaseVersion(version)).toBe(false);
  });
});
