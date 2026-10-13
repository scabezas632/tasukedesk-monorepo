// The public guides published by the site. They are read straight from the repository's docs/
// directory (one source of truth); every other file there (design docs, analyses, ADRs) stays
// internal and is never rendered. Adding a guide means adding it here and giving the file the
// Starlight frontmatter (title, description, slug equal to `id`, sidebar.order).
//
// Localization: Spanish is the root locale, so these ids carry no locale prefix. An English
// edition would add an `en` locale in astro.config.ts and its own entries with ids under `en/`.

export interface PublishedGuide {
  /** File name inside the repository's docs/ directory. */
  readonly file: string;
  /** Content collection id, which is also the route (`/<id>/`). */
  readonly id: string;
}

export const GUIDES_SECTION = 'guias';

export const publishedGuides: readonly PublishedGuide[] = [
  { file: '13-instalacion.md', id: `${GUIDES_SECTION}/instalacion` },
  { file: '14-operacion.md', id: `${GUIDES_SECTION}/operacion` },
  { file: '15-despliegue-en-kubernetes.md', id: `${GUIDES_SECTION}/despliegue-en-kubernetes` },
  { file: '16-versiones-y-publicacion.md', id: `${GUIDES_SECTION}/versiones-y-publicacion` },
  { file: '17-notas-de-version.md', id: `${GUIDES_SECTION}/notas-de-version` },
];

/** The repository's docs/ directory, relative to the site root (apps/site). */
export const DOCS_DIR = '../../docs';

export function guideByFile(file: string): PublishedGuide | undefined {
  return publishedGuides.find((guide) => guide.file === file);
}

/** Site route of a guide, with the trailing slash of Astro's directory build format. */
export function guideRoute(guide: PublishedGuide): string {
  return `/${guide.id}/`;
}
