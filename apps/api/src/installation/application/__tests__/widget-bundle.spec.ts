import { describe, expect, it } from 'vitest';
import { None, Some } from '../../../shared/kernel/result.js';
import { WidgetBundleNotFoundError } from '../../domain/widget-bundle.errors.js';
import { WIDGET_BUNDLE_FILES } from '../ports/widget-bundle.js';
import type { WidgetBundle, WidgetBundleSource } from '../ports/widget-bundle.js';
import { GetWidgetBundle, isReleaseVersion } from '../widget-bundle.js';

const BUNDLE: WidgetBundle = { identity: new TextEncoder().encode('export{};'), encoded: {}, hash: 'h' };
const file = 'tasuke-widget.js';
const holding = (bundle: WidgetBundle | undefined): WidgetBundleSource => ({ current: () => (bundle === undefined ? None : Some(bundle)) });

/** ADR-0113 §1, §3 and decisions 5 and 7: which URL of the bundle exists. */
describe('GetWidgetBundle', () => {
  it('answers the bundle at the stable URL, whatever version runs or none', () => {
    for (const running of ['0.10.0', undefined]) {
      const result = new GetWidgetBundle(holding(BUNDLE), running).execute({ file });
      expect(result.isOk() && result.unwrap()).toBe(BUNDLE);
    }
  });

  it('answers the bundle at the versioned URL of the version that runs', () => {
    const result = new GetWidgetBundle(holding(BUNDLE), '0.10.0-rc.1').execute({ file, version: '0.10.0-rc.1' });
    expect(result.isOk() && result.unwrap()).toBe(BUNDLE);
  });

  it.each([
    ['another version', '0.10.0', '0.9.1'],
    ['a longer spelling of the running one', '0.10.0', '0.10.00'],
    ['a version of a build without TASUKE_VERSION', undefined, '0.10.0'],
    ['a running version that is not a release (a commit)', 'abc1234', 'abc1234'],
    ['text that is not a version', '0.10.0', 'appearance'],
  ])('is WIDGET_BUNDLE_NOT_FOUND for %s', (_, running, asked) => {
    const result = new GetWidgetBundle(holding(BUNDLE), running).execute({ file, version: asked });
    expect(result.isErr() && result.unwrapErr()).toBeInstanceOf(WidgetBundleNotFoundError);
  });

  it('is WIDGET_BUNDLE_NOT_FOUND at both URLs when the installation has no bundle', () => {
    const get = new GetWidgetBundle(holding(undefined), '0.10.0');
    for (const query of [{ file }, { file, version: '0.10.0' }] as const) {
      const result = get.execute(query);
      expect(result.isErr() && result.unwrapErr().code).toBe('WIDGET_BUNDLE_NOT_FOUND');
    }
  });

  it('answers the file that was asked, each at both URLs, and nothing for the one the installation lacks (ADR-0170 §8)', () => {
    const academy: WidgetBundle = { ...BUNDLE, hash: 'academy' };
    const source: WidgetBundleSource = { current: (asked) => (asked === 'tasuke-academy.js' ? Some(academy) : None) };
    const get = new GetWidgetBundle(source, '0.10.0');
    expect(WIDGET_BUNDLE_FILES).toEqual(['tasuke-widget.js', 'tasuke-academy.js']);
    for (const version of [undefined, '0.10.0']) {
      const found = get.execute({ file: 'tasuke-academy.js', ...(version !== undefined && { version }) });
      expect(found.isOk() && found.unwrap()).toBe(academy);
      const missing = get.execute({ file: 'tasuke-widget.js', ...(version !== undefined && { version }) });
      expect(missing.isErr() && missing.unwrapErr().code).toBe('WIDGET_BUNDLE_NOT_FOUND');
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
