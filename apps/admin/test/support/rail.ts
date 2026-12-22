import type { Locator, Page } from '@playwright/test';
import { message } from './messages';

/** The areas of the rail that list sections (DESIGN.md, Target layout): one link per section, leading to its first page. */
export const productSection = (page: Page): Locator => page.locator('[data-part="product-section"]');
export const platformSection = (page: Page): Locator => page.locator('[data-part="platform-section"]');
/** The sub-navigation of the section page on screen (the row above the title; a phone has a select instead). */
export const sectionNav = (page: Page): Locator => page.locator('[data-part="section-nav"]');

/** The section that lists each page of several, by the page's entry; a page missing here is a section of its own (Equipos, Agentes...). */
const SECTION_OF: Readonly<Record<string, string>> = {
  statuses: 'tickets', workflow: 'tickets', topics: 'tickets', sla: 'tickets', automations: 'tickets',
  replies: 'replies', quickReplies: 'replies',
  mailbox: 'channels', slack: 'channels', widget: 'channels',
  satisfactionSurvey: 'satisfaction', satisfactionReport: 'satisfaction',
  timeInStatus: 'reports',
  identityProviders: 'access', apiKeys: 'access',
  mailboxes: 'integrations',
  zendeskImport: 'migration',
  widgetAppearance: 'products',
  publicPages: 'brand', organizationPublicPages: 'organizationBrand',
};

/** The sections named as their first page is («Productos», «Marca»), not under `shell.<area>.sections`. */
const SECTION_LABEL: Readonly<Record<string, string>> = { products: 'shell.platform.products', brand: 'shell.product.brand', organizationBrand: 'shell.platform.organizationBrand' };

/**
 * Goes to a configuration page from the rail: its section's link, then the page in the section's sub-navigation. For an agent who sees one page of the section there is no
 * sub-navigation, and the section's link already leads there: pass `single`.
 */
export async function openFromRail(page: Page, area: 'product' | 'platform', entry: string, { single = false }: { single?: boolean } = {}): Promise<void> {
  const section = SECTION_OF[entry];
  const rail = area === 'product' ? productSection(page) : platformSection(page);
  await rail.getByRole('link', { name: message(section === undefined ? `shell.${area}.${entry}` : (SECTION_LABEL[section] ?? `shell.${area}.sections.${section}`)), exact: true }).click();
  if (section === undefined || single) return;
  await sectionNav(page).getByRole('link', { name: message(`shell.${area}.${entry}`), exact: true }).click();
}
