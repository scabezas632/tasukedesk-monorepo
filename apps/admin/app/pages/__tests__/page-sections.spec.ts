import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { SECTIONS } from '../../utils/navigation';

/**
 * A configuration page names, above its title, the rail section that lists it: the context line and the rail never disagree. A section of its own (Equipos, Productos...) names
 * no section, as its title already says it. The «Marca», «Páginas públicas» and widget appearance pages hand theirs to the frame they share.
 */
const PAGES = fileURLToPath(new URL('../', import.meta.url));
const kebab = (entry: string): string => entry.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
const FILES: Readonly<Record<string, readonly string[]>> = {
  dashboards: ['product/dashboards/index.vue', 'product/dashboards/new.vue', 'product/dashboards/[id]/index.vue', 'product/dashboards/[id]/edit.vue'],
  organizationReports: ['platform/reports/index.vue', 'platform/reports/new.vue', 'platform/reports/[id]/index.vue', 'platform/reports/[id]/edit.vue'],
  zendeskImport: ['platform/import/zendesk.vue'],
  installation: ['platform/installation/index.vue', 'platform/installation/slack.vue', 'platform/installation/gmail.vue'],
  aiAssistants: ['platform/ai-assistants/index.vue', 'platform/ai-assistants/[client].vue'],
  linearConnection: ['platform/linear.vue'],
  privacy: ['platform/privacy/index.vue', 'platform/privacy/[id].vue'],
  productGroups: ['platform/product-groups/index.vue', 'platform/product-groups/[groupId].vue'],
  organizationBrand: ['platform/brand.vue'],
  organizationPublicPages: ['platform/public-pages.vue'],
  // One page, a panel per scope, each with its frame.
  quickReplies: ['../components/quick-replies/ProductQuickRepliesPanel.vue', '../components/quick-replies/TeamQuickRepliesPanel.vue', '../components/quick-replies/PersonalQuickRepliesPanel.vue'],
};
const filesOf = (area: 'product' | 'platform', entry: string): readonly string[] => FILES[entry] ?? [`${area}/${kebab(entry)}.vue`];
const sectionOf = (file: string): string | undefined => /<(?:ConfigPage|ProductAppearance|OrganizationAppearance)[^>]*\ssection="([a-zA-Z]+)"/s.exec(readFileSync(join(PAGES, file), 'utf8'))?.[1];

describe('the section a configuration page shows', () => {
  const cases = (['product', 'platform'] as const).flatMap((area) =>
    SECTIONS[area].flatMap((section) => {
      const own = section.entries.length === 1 && section.entries[0] === section.id;
      return section.entries.flatMap((entry) => filesOf(area, entry).map((file) => [file, own ? undefined : section.id] as const));
    }),
  );

  it.each(cases)('%s is shown under the section %s', (file, section) => {
    expect(sectionOf(file)).toBe(section);
  });
});
