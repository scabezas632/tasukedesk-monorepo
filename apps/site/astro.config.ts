import { fileURLToPath } from 'node:url';
import { satteri } from '@astrojs/markdown-satteri';
import starlight from '@astrojs/starlight';
import { defineConfig, passthroughImageService } from 'astro/config';
import starlightLinksValidator from 'starlight-links-validator';
import { GUIDES_SECTION } from './src/guides';
import { guideLinks } from './src/plugins/guide-links';

const docsDir = fileURLToPath(new URL('../../docs/', import.meta.url));

// Documentation and landing site of Tasuke Desk. Static output only; hosting is decided later.
export default defineConfig({
  // The brand images are already web-optimized copies (src/assets/README.md), so no image
  // processing (and no native sharp dependency) is needed.
  image: { service: passthroughImageService() },
  markdown: {
    processor: satteri({ mdastPlugins: [guideLinks({ docsDir })] }),
  },
  integrations: [
    starlight({
      title: 'Tasuke Desk',
      description: 'Mesa de ayuda autohospedada: el panel es el espacio de trabajo completo y el correo es el primer canal.',
      logo: {
        light: './src/assets/logo-mark.webp',
        dark: './src/assets/logo-mark-on-dark.webp',
        alt: 'Tasuke Desk',
      },
      favicon: '/favicon.png',
      // Spanish is the root locale (no /es/ prefix). English content does not exist yet; adding it
      // means an `en: { label: 'English', lang: 'en' }` entry here and the translated pages.
      defaultLocale: 'root',
      locales: {
        root: { label: 'Español', lang: 'es' },
      },
      sidebar: [{ label: 'Guías', items: [{ autogenerate: { directory: GUIDES_SECTION } }] }],
      // Starlight's Markdown transforms (heading ids and anchor links, asides) only run on the docs
      // collection directory unless the guides' real directory is listed here.
      markdown: { processedDirs: [docsDir] },
      customCss: ['./src/styles/theme.css'],
      lastUpdated: false,
      pagination: true,
      // Fails the build on a broken internal link or heading fragment.
      plugins: [starlightLinksValidator()],
    }),
  ],
});
