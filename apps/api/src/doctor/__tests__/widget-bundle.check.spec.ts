import { describe, expect, it } from 'vitest';
import type { WidgetBundle } from '../../installation/application/ports/widget-bundle.js';
import { None, Some } from '../../shared/kernel/result.js';
import { checkWidgetBundle } from '../checks/widget-bundle.check.js';
import { describeFinding } from '../finding-view.js';

const bytes = new TextEncoder().encode('export{};');
const BUNDLE: WidgetBundle = { identity: bytes, encoded: { br: bytes, gzip: bytes }, hash: 'h' };

/** ADR-0113 §3: `doctor` says whether the API has the widget bundle to serve. */
describe('checkWidgetBundle', () => {
  it('warns, never fails, when the directory has no bundle, and says where it looked and how to fix it', () => {
    const findings = checkWidgetBundle({ directory: '/app/widget' }, 'tasuke-widget.js', None);
    expect(findings).toEqual([{ check: 'widget', status: 'warn', code: 'WIDGET_BUNDLE_MISSING', facts: { directory: '/app/widget', file: 'tasuke-widget.js' } }]);
    const view = describeFinding(findings[0]!);
    expect(view.text).toContain('/app/widget');
    expect(view.cause).toBeDefined();
    expect(view.fix).toContain('WIDGET_BUNDLE_DIR');
  });

  it('passes with the precompressed forms and the version of the versioned URL', () => {
    const findings = checkWidgetBundle({ directory: '/app/widget', version: '0.10.0' }, 'tasuke-widget.js', Some(BUNDLE));
    expect(findings).toEqual([{ check: 'widget', status: 'ok', code: 'WIDGET_BUNDLE_READY', facts: { directory: '/app/widget', file: 'tasuke-widget.js', encodings: ['br', 'gzip'], version: '0.10.0' } }]);
    expect(describeFinding(findings[0]!).text).toContain('/v1/widget/0.10.0/tasuke-widget.js');
  });

  it('passes without a versioned URL when the version is unknown or not a release (a CI build named by its commit)', () => {
    for (const config of [{ directory: '/app/widget' }, { directory: '/app/widget', version: 'abc1234' }]) {
      const [found] = checkWidgetBundle(config, 'tasuke-widget.js', Some({ ...BUNDLE, encoded: {} }));
      expect(found?.facts).toEqual({ directory: '/app/widget', file: 'tasuke-widget.js', encodings: [] });
      expect(describeFinding(found!).text).toContain('sin precomprimir');
      expect(describeFinding(found!).text).toContain('TASUKE_VERSION');
    }
  });

  it("names the academy's file in what it says (ADR-0170 §8)", () => {
    const config = { directory: '/app/widget', version: '0.10.0' };
    const [missing] = checkWidgetBundle(config, 'tasuke-academy.js', None);
    expect(missing).toMatchObject({ status: 'warn', code: 'WIDGET_BUNDLE_MISSING', facts: { file: 'tasuke-academy.js' } });
    expect(describeFinding(missing!).text).toContain('/v1/widget/tasuke-academy.js responde 404');
    const [ready] = checkWidgetBundle(config, 'tasuke-academy.js', Some(BUNDLE));
    expect(describeFinding(ready!).text).toContain('/v1/widget/tasuke-academy.js');
    expect(describeFinding(ready!).text).toContain('/v1/widget/0.10.0/tasuke-academy.js');
  });
});
