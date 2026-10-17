import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { DOCS_DIR, guidesSidebar, guideTree, publishedGuides } from '../guides';

const SITE_ROOT = fileURLToPath(new URL('../../', import.meta.url));
const DOCS_ROOT = path.resolve(SITE_ROOT, DOCS_DIR);

/** The `slug` of the frontmatter block at the start of a Markdown file, if any. */
function frontmatterSlug(markdown: string): string | undefined {
  const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---/.exec(markdown)?.[1];
  const slug = frontmatter && /^slug:\s*(.+?)\s*$/m.exec(frontmatter)?.[1];
  return slug?.replace(/^["']|["']$/g, '');
}

describe('guidesSidebar', () => {
  it('yields one group per split guide, the overview first and its pages in order', () => {
    const sidebar = guidesSidebar();

    expect(sidebar).toHaveLength(guideTree.length);
    sidebar.forEach((item, index) => {
      const entry = guideTree[index];
      if (entry && 'pages' in entry) {
        expect(item).toEqual({ label: entry.label, items: entry.pages.map((page) => ({ slug: page.id })) });
        const [overview, ...pages] = entry.pages;
        for (const page of pages) expect(page.id.startsWith(`${overview.id}/`)).toBe(true);
      } else {
        expect(item).toEqual({ slug: entry?.id });
      }
    });
  });

  it('groups the installation guide with its overview and pages in reading order', () => {
    const installation = guidesSidebar().find((item) => 'label' in item && item.label.startsWith('Instalación'));

    expect(installation && 'items' in installation ? installation.items.slice(0, 3) : []).toEqual([
      { slug: 'guias/instalacion' },
      { slug: 'guias/instalacion/componentes-y-requisitos' },
      { slug: 'guias/instalacion/imagenes-dns-y-google' },
    ]);
  });
});

describe('publishedGuides', () => {
  it('has unique ids and unique files', () => {
    const ids = publishedGuides.map((guide) => guide.id);
    const files = publishedGuides.map((guide) => guide.file);

    expect(new Set(ids).size).toBe(ids.length);
    expect(new Set(files).size).toBe(files.length);
  });

  it.each(publishedGuides.map((guide) => [guide.file, guide] as const))(
    '%s exists under docs/ with a frontmatter slug equal to its id',
    (_file, guide) => {
      const markdown = readFileSync(path.join(DOCS_ROOT, guide.file), 'utf8');

      expect(frontmatterSlug(markdown)).toBe(guide.id);
    },
  );
});
