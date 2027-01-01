// The public guides published by the site. They are read straight from the repository's docs/
// directory (one source of truth); every other file there (design docs, analyses, ADRs) stays
// internal and is never rendered. Adding a guide means adding it here and giving the file the
// Starlight frontmatter (title, description, slug equal to `id`, sidebar.order).
//
// A long guide is split into pages: its original file stays as the overview and its pages live in
// a directory next to it (`docs/13-instalacion/01-….md`), with ids nested under the overview's id
// so the sidebar shows one group per guide, the overview first.
//
// Localization: Spanish is the root locale, so these ids carry no locale prefix. An English
// edition would add an `en` locale in astro.config.ts and its own entries with ids under `en/`.

export interface PublishedGuide {
  /** Path inside the repository's docs/ directory, with `/` separators. */
  readonly file: string;
  /** Content collection id, which is also the route (`/<id>/`). */
  readonly id: string;
}

/** A guide split into pages: the overview first, then its pages in reading order. */
export interface GuideGroup {
  /** Sidebar label of the group. */
  readonly label: string;
  readonly pages: readonly [PublishedGuide, ...PublishedGuide[]];
}

export const GUIDES_SECTION = 'guias';

function group(label: string, file: string, slug: string, pages: readonly (readonly [string, string])[]): GuideGroup {
  const dir = file.replace(/\.md$/, '');
  const id = `${GUIDES_SECTION}/${slug}`;
  return {
    label,
    pages: [
      { file, id },
      ...pages.map(([pageFile, pageSlug]) => ({ file: `${dir}/${pageFile}`, id: `${id}/${pageSlug}` })),
    ],
  };
}

/** Sidebar order of the guides: a group for each split guide, a single entry for the others. */
export const guideTree: readonly (GuideGroup | PublishedGuide)[] = [
  group('Instalación con Docker Compose', '13-instalacion.md', 'instalacion', [
    ['01-componentes-y-requisitos.md', 'componentes-y-requisitos'],
    ['02-imagenes-dns-y-google.md', 'imagenes-dns-y-google'],
    ['03-configuracion.md', 'configuracion'],
    ['04-arranque-y-verificacion.md', 'arranque-y-verificacion'],
    ['05-un-nombre-y-prueba-sin-dominio.md', 'un-nombre-y-prueba-sin-dominio'],
    ['06-pagina-instalacion-y-primeros-pasos.md', 'pagina-instalacion-y-primeros-pasos'],
    ['07-gmail-y-slack.md', 'gmail-y-slack'],
    ['08-solucion-de-problemas.md', 'solucion-de-problemas'],
  ]),
  group('Operación', '14-operacion.md', 'operacion', [
    ['01-actualizar.md', 'actualizar'],
    ['02-respaldo-y-restauracion.md', 'respaldo-y-restauracion'],
    ['03-logs.md', 'logs'],
    ['04-salud-y-metricas.md', 'salud-y-metricas'],
    ['05-diagnostico-y-limites.md', 'diagnostico-y-limites'],
    ['06-cambiar-el-almacen-de-adjuntos.md', 'cambiar-el-almacen-de-adjuntos'],
    ['07-tutorial-migrar-adjuntos-a-s3.md', 'tutorial-migrar-adjuntos-a-s3'],
    ['08-importar-tickets-desde-zendesk.md', 'importar-tickets-desde-zendesk'],
    ['09-importar-desde-zendesk-en-el-panel.md', 'importar-desde-zendesk-en-el-panel'],
    ['10-reglas-de-automatizacion.md', 'reglas-de-automatizacion'],
    ['11-datos-personales.md', 'datos-personales'],
  ]),
  group('Kubernetes (EKS)', '15-despliegue-en-kubernetes.md', 'despliegue-en-kubernetes', [
    ['01-componentes-y-requisitos.md', 'componentes-y-requisitos'],
    ['02-imagenes-atlas-y-secretos.md', 'imagenes-atlas-y-secretos'],
    ['03-terraform.md', 'terraform'],
    ['04-valores-e-instalacion.md', 'valores-e-instalacion'],
    ['05-producto-gmail-y-slack.md', 'producto-gmail-y-slack'],
    ['06-actualizar-y-volver-atras.md', 'actualizar-y-volver-atras'],
    ['07-operacion.md', 'operacion'],
    ['08-solucion-de-problemas.md', 'solucion-de-problemas'],
  ]),
  { file: '18-roles-y-permisos.md', id: `${GUIDES_SECTION}/roles-y-permisos` },
  { file: '16-versiones-y-publicacion.md', id: `${GUIDES_SECTION}/versiones-y-publicacion` },
  { file: '17-notas-de-version.md', id: `${GUIDES_SECTION}/notas-de-version` },
];

export const publishedGuides: readonly PublishedGuide[] = guideTree.flatMap((entry) =>
  'pages' in entry ? entry.pages : [entry],
);

/** The repository's docs/ directory, relative to the site root (apps/site). */
export const DOCS_DIR = '../../docs';

/** The guide stored at `file`, a path relative to docs/ with `/` separators. */
export function guideByFile(file: string): PublishedGuide | undefined {
  return publishedGuides.find((guide) => guide.file === file);
}

/** Site route of a guide, with the trailing slash of Astro's directory build format. */
export function guideRoute(guide: PublishedGuide): string {
  return `/${guide.id}/`;
}

/**
 * Starlight sidebar items for the guides, in `guideTree` order: a collapsible group per split guide
 * and a link per single-page guide. Starlight's `autogenerate` cannot be used, because it groups
 * pages by their file path under src/content/docs/ and the guides live in the repository's docs/.
 */
export function guidesSidebar(): ({ slug: string } | { label: string; items: { slug: string }[] })[] {
  return guideTree.map((entry) =>
    'pages' in entry
      ? { label: entry.label, items: entry.pages.map((page) => ({ slug: page.id })) }
      : { slug: entry.id },
  );
}
