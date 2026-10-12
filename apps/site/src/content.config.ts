import { defineCollection } from 'astro:content';
import { glob } from 'astro/loaders';
import { i18nLoader } from '@astrojs/starlight/loaders';
import { docsSchema, i18nSchema } from '@astrojs/starlight/schema';
import { DOCS_DIR, guideByFile, publishedGuides } from './guides';

// Starlight's docsLoader() only reads src/content/docs/, so the docs collection uses Astro's glob
// loader on the repository's docs/ directory, limited to the published guides.
export const collections = {
  docs: defineCollection({
    loader: glob({
      base: DOCS_DIR,
      pattern: publishedGuides.map((guide) => guide.file),
      // The frontmatter `slug` must repeat the registry id: the links validator reads it to know
      // each guide's route, and this check keeps the two from drifting apart.
      generateId: ({ entry, data }) => {
        const guide = guideByFile(entry);
        if (!guide) throw new Error(`docs/${entry} is not a published guide (apps/site/src/guides.ts)`);
        if (data['slug'] !== guide.id) throw new Error(`docs/${entry} needs \`slug: ${guide.id}\` in its frontmatter`);
        return guide.id;
      },
    }),
    schema: docsSchema(),
  }),
  // Overrides of Starlight's UI strings, one file per locale (src/content/i18n/<lang>.json).
  i18n: defineCollection({ loader: i18nLoader(), schema: i18nSchema() }),
};
