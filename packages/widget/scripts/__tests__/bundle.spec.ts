// @vitest-environment node
import { build } from 'esbuild';
import { beforeAll, describe, expect, it } from 'vitest';
import { COURSE_DRAWINGS, pictureOfDrawing } from '@tasuke/sdk';
import { academyEs } from '../../src/i18n/academy-messages.js';
import { bundleOptions } from '../bundle.mjs';

/** The names every `customElements.define` of a bundle registers; a name that is not a literal shows up as `?`, so none can hide. */
const definedBy = (code: string): string[] => [...code.matchAll(/customElements\.define\((?:["'`]([\w-]+)["'`])?/g)].map((match) => match[1] ?? '?');

/** ADR-0170 §8: the academy is a file apart, so that the help button weighs no more on every page. */
describe('the two widget bundles', () => {
  const files = new Map<string, string>();

  beforeAll(async () => {
    const { outputFiles } = await build({ ...bundleOptions(process.env), write: false });
    for (const file of outputFiles) files.set(file.path.slice(file.path.lastIndexOf('dist')).replace('\\', '/'), file.text);
  });

  it('are two files with their source maps and no shared chunk', () => {
    expect([...files.keys()].sort()).toEqual(['dist/tasuke-academy.js', 'dist/tasuke-academy.js.map', 'dist/tasuke-widget.js', 'dist/tasuke-widget.js.map']);
  });

  it('keep the academy out of the widget', () => {
    const [widget, academy] = [files.get('dist/tasuke-widget.js') ?? '', files.get('dist/tasuke-academy.js') ?? ''];
    expect(definedBy(widget)).toContain('tasuke-launcher');
    expect(definedBy(widget)).not.toContain('tasuke-academy');
    // Nor what only the academy says. (Its name alone proves nothing: the SDK carries the address the academy is served at.)
    expect([widget, academy].map((code) => code.includes(academyEs.academy.search))).toEqual([false, true]);
  });

  it('keep the drawings of the courses out of the widget (ADR-0182 §3)', () => {
    const drawn = COURSE_DRAWINGS.flatMap((drawing) => pictureOfDrawing(drawing).shapes.map(({ d }) => d)).filter((d) => /^M\d+ \d+/.test(d));
    const [widget, academy] = [files.get('dist/tasuke-widget.js') ?? '', files.get('dist/tasuke-academy.js') ?? ''];
    expect(drawn.filter((d) => academy.includes(d)).length).toBeGreaterThan(5);
    expect(drawn.filter((d) => widget.includes(d))).toEqual([]);
  });

  it('define tasuke-academy, and no other element, in the academy file', () => {
    expect(definedBy(files.get('dist/tasuke-academy.js') ?? '')).toEqual(['tasuke-academy']);
  });
});
