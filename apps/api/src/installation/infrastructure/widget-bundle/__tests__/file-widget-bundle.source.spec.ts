import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { brotliCompressSync, gzipSync } from 'node:zlib';
import { afterEach, describe, expect, it } from 'vitest';
import { FileWidgetBundleSource, loadWidgetBundle } from '../file-widget-bundle.source.js';

const JS = Buffer.from('var a=1;export{a};\n'.repeat(20));
const dirs: string[] = [];
const directoryWith = (files: Record<string, Buffer>): string => {
  const dir = mkdtempSync(join(tmpdir(), 'tasuke-widget-bundle-'));
  dirs.push(dir);
  for (const [name, bytes] of Object.entries(files)) writeFileSync(join(dir, name), bytes);
  return dir;
};

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** ADR-0113 §3: the bundle the API reads from its directory when it starts. */
describe('loadWidgetBundle', () => {
  it('reads the file, its brotli and gzip forms and the SHA-256 of the file', () => {
    const loaded = loadWidgetBundle(directoryWith({ 'tasuke-widget.js': JS, 'tasuke-widget.js.br': brotliCompressSync(JS), 'tasuke-widget.js.gz': gzipSync(JS) }), 'tasuke-widget.js');
    expect(loaded.isSome()).toBe(true);
    const bundle = loaded.unwrap();
    expect(Buffer.from(bundle.identity).equals(JS)).toBe(true);
    expect(Object.keys(bundle.encoded).sort()).toEqual(['br', 'gzip']);
    expect(bundle.hash).toBe(createHash('sha256').update(JS).digest('base64url'));
  });

  it('is None when the directory has no bundle (a build of the API alone), never a failure', () => {
    expect(loadWidgetBundle(join(tmpdir(), 'tasuke-no-such-widget-dir'), 'tasuke-widget.js').isNone()).toBe(true);
    expect(loadWidgetBundle(directoryWith({ 'tasuke-widget.js.gz': gzipSync(JS) }), 'tasuke-widget.js').isNone()).toBe(true);
  });

  it('serves the file alone when its compressed forms are missing', () => {
    const bundle = loadWidgetBundle(directoryWith({ 'tasuke-widget.js': JS }), 'tasuke-widget.js').unwrap();
    expect(bundle.encoded).toEqual({});
  });

  it('leaves out a compressed form that is broken or decodes to another file', () => {
    const bundle = loadWidgetBundle(directoryWith({ 'tasuke-widget.js': JS, 'tasuke-widget.js.br': Buffer.from('not brotli'), 'tasuke-widget.js.gz': gzipSync(Buffer.from('older bundle')) }), 'tasuke-widget.js').unwrap();
    expect(bundle.encoded).toEqual({});
  });

  it("reads the academy's file with its own compressed forms, never the widget's (ADR-0170 §8)", () => {
    const academy = Buffer.from('var b=2;export{b};\n'.repeat(20));
    const dir = directoryWith({ 'tasuke-widget.js': JS, 'tasuke-widget.js.br': brotliCompressSync(JS), 'tasuke-academy.js': academy, 'tasuke-academy.js.gz': gzipSync(academy) });
    const bundle = loadWidgetBundle(dir, 'tasuke-academy.js').unwrap();
    expect(Buffer.from(bundle.identity).equals(academy)).toBe(true);
    expect(Object.keys(bundle.encoded)).toEqual(['gzip']);
  });
});

describe('FileWidgetBundleSource', () => {
  it('reads the directory once, when it is built', () => {
    let reads = 0;
    const source = new FileWidgetBundleSource('/app/widget', (path) => {
      reads += 1;
      if (path.endsWith('tasuke-widget.js')) return JS;
      throw Object.assign(new Error('missing'), { code: 'ENOENT' });
    });
    const before = reads;
    expect(source.current('tasuke-widget.js').isSome()).toBe(true);
    expect(source.current('tasuke-widget.js').isSome()).toBe(true);
    expect(source.current('tasuke-academy.js').isNone()).toBe(true);
    expect(reads).toBe(before);
  });
});
