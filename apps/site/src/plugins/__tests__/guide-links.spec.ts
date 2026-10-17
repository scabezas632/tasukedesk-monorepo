import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { markdownToHtml } from 'satteri';
import { describe, expect, it } from 'vitest';
import { docsRelativePath, guideLinks } from '../guide-links';

// The plugin only resolves paths; it never reads the files, so a fake docs root is enough.
const DOCS_ROOT = path.resolve('/repo/docs');

/** Renders `markdown` as if it were the file at `file` (relative to the docs root). */
async function render(file: string, markdown: string): Promise<string> {
  const fileURL = pathToFileURL(path.join(DOCS_ROOT, file));
  const result = await markdownToHtml(markdown, { mdastPlugins: [guideLinks({ docsDir: DOCS_ROOT })], fileURL });
  return result.html;
}

describe('guideLinks', () => {
  it('rewrites a link from an overview to a page in its directory', async () => {
    const html = await render('13-instalacion.md', '[config](13-instalacion/03-configuracion.md)');

    expect(html).toContain('<a href="/guias/instalacion/configuracion/">config</a>');
  });

  it('rewrites a link from a page to its overview through ../', async () => {
    const html = await render('13-instalacion/01-componentes-y-requisitos.md', '[guide](../13-instalacion.md)');

    expect(html).toContain('<a href="/guias/instalacion/">guide</a>');
  });

  it('rewrites a link to a sibling page', async () => {
    const html = await render('14-operacion/01-actualizar.md', '[logs](03-logs.md)');

    expect(html).toContain('<a href="/guias/operacion/logs/">logs</a>');
  });

  it('keeps the #fragment of a rewritten link', async () => {
    const html = await render('13-instalacion.md', '[vars](13-instalacion/03-configuracion.md#variables)');

    expect(html).toContain('<a href="/guias/instalacion/configuracion/#variables">vars</a>');
  });

  it('keeps the text but drops the link to an unpublished docs file', async () => {
    const html = await render('16-versiones-y-publicacion.md', 'See [the ADR](adr/0001-monorepo.md).');

    expect(html).toContain('See the ADR.');
    expect(html).not.toContain('<a');
  });

  it('keeps the text but drops a link that escapes docs/', async () => {
    const html = await render('13-instalacion/03-configuracion.md', '[compose](../../deploy/compose/README.md)');

    expect(html).toContain('compose');
    expect(html).not.toContain('<a');
  });

  it('leaves external URLs and same-page fragments untouched', async () => {
    const html = await render('13-instalacion.md', '[site](https://example.com/a.md) [here](#top)');

    expect(html).toContain('<a href="https://example.com/a.md">site</a>');
    expect(html).toContain('<a href="#top">here</a>');
  });

  it('drops the leading level-1 heading of a guide', async () => {
    const html = await render('16-versiones-y-publicacion.md', '# 16 — Versiones\n\nBody');

    expect(html).not.toContain('<h1');
    expect(html).toContain('Body');
  });

  it('does not touch documents that are not published guides', async () => {
    const html = await render('adr/0001-monorepo.md', '# ADR\n\n[guide](../13-instalacion.md)');

    expect(html).toContain('<h1');
    expect(html).toContain('<a href="../13-instalacion.md">guide</a>');
  });
});

describe('docsRelativePath', () => {
  it('returns the path with / separators for a file at any depth', () => {
    expect(docsRelativePath(DOCS_ROOT, path.join(DOCS_ROOT, '13-instalacion', '03-configuracion.md'))).toBe(
      '13-instalacion/03-configuracion.md',
    );
  });

  it('returns undefined for a file outside the docs root', () => {
    expect(docsRelativePath(DOCS_ROOT, path.resolve(DOCS_ROOT, '..', 'README.md'))).toBeUndefined();
    expect(docsRelativePath(DOCS_ROOT, path.resolve(DOCS_ROOT, '..'))).toBeUndefined();
  });

  it('treats an entry whose name starts with .. as inside the docs root', () => {
    expect(docsRelativePath(DOCS_ROOT, path.join(DOCS_ROOT, '..notes.md'))).toBe('..notes.md');
    expect(docsRelativePath(DOCS_ROOT, path.join(DOCS_ROOT, '..drafts', 'a.md'))).toBe('..drafts/a.md');
  });
});
