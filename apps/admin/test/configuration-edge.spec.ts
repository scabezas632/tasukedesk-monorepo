import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { platformAdminClient } from './support/admin-api';
import { message } from './support/messages';
import { agent } from './support/ports';
import { seedWorkspace, signIn } from './support/seed';
import type { Workspace } from './support/seed';

/** A block may miss the edge by this much: layout rounds to fractions of a pixel. */
const TOLERANCE = 1;
const WIDTHS = [[1920, 1080], [1440, 900], [1024, 768], [390, 844], [320, 640]] as const;

interface Measure { readonly edge: number; readonly blocks: readonly string[]; readonly strays: readonly string[] }

/**
 * Where the blocks of the frame end. The header sets the edge; tabs must reach it, and so must each surface (a block with a fill, an edge or a shadow) that is outermost under the frame.
 * Surfaces side by side form a row, which reaches the edge through its last one. Controls, field groups, running text and chips are not blocks: a form may limit its fields, and text keeps its measure.
 */
function measure(tolerance: number): Measure {
  const frame = document.querySelector('.cfg');
  const head = frame?.querySelector(':scope > .cfg__head');
  if (!frame || !head) return { edge: 0, blocks: [], strays: [] };
  const edge = head.getBoundingClientRect().right;
  const notBlocks = new Set(['A', 'BUTTON', 'FIELDSET', 'H1', 'H2', 'H3', 'H4', 'IMG', 'INPUT', 'LABEL', 'NAV', 'P', 'SELECT', 'SPAN', 'TEXTAREA', 'svg']);
  const chipWidth = 256;
  const isSurface = (element: Element): boolean => {
    const style = getComputedStyle(element);
    return style.boxShadow !== 'none' || style.backgroundColor !== 'rgba(0, 0, 0, 0)' || style.borderRightStyle !== 'none';
  };
  const surfaces: Element[] = [];
  const walk = (parent: Element): void => {
    for (const child of parent.children) {
      if (notBlocks.has(child.tagName) || child === head || child.getAttribute('role') === 'tablist') continue;
      const style = getComputedStyle(child);
      if (style.display === 'none' || style.display.startsWith('inline')) continue;
      if (!isSurface(child)) walk(child);
      else if (child.getBoundingClientRect().width >= chipWidth) surfaces.push(child);
    }
  };
  walk(frame);
  const rightOf = (element: Element): number => element.getBoundingClientRect().right;
  const name = (element: Element): string => `${element.tagName.toLowerCase()}.${[...element.classList].join('.')}`;
  const reaches = (element: Element): boolean => Math.abs(rightOf(element) - edge) <= tolerance;
  const sameRow = (a: Element, b: Element): boolean => a.getBoundingClientRect().top < b.getBoundingClientRect().bottom && b.getBoundingClientRect().top < a.getBoundingClientRect().bottom;
  const strays = [
    ...[...frame.querySelectorAll('[role="tablist"]')].filter((tabs) => !reaches(tabs)),
    ...surfaces.filter((surface) => !reaches(surface) && !surfaces.some((other) => reaches(other) && sameRow(other, surface))),
  ];
  return { edge: Math.round(edge), blocks: surfaces.map(name), strays: strays.map((element) => `${name(element)} ends at ${Math.round(rightOf(element)).toString()}, the edge is ${Math.round(edge).toString()}`) };
}

/** How far the page or the frame runs past its own box sideways. */
const sidewaysOverflow = (page: Page): Promise<number> => page.evaluate(() => {
  const frame = document.querySelector('.cfg');
  const root = document.documentElement;
  return Math.max(root.scrollWidth - root.clientWidth, frame ? frame.scrollWidth - frame.clientWidth : 0);
});

interface Screen { readonly path: string; readonly tab?: string; readonly surface: string }

/**
 * Every screen in the frame. Left out: the workflow canvas (full-bleed) and the escalation queues, which change next. `/product/quick-replies` is out for now too: `.qr` in
 * QuickReplies.vue still limits itself to 56rem.
 */
const screensOf = (world: Workspace, contactId: string): readonly Screen[] => [
  { path: '/product/teams', surface: '.cfg-table' },
  { path: '/product/identity', surface: '.facts' },
  { path: '/product/statuses', surface: '.cfg-table' },
  { path: '/product/topics', surface: '.cfg-table' },
  { path: '/product/sla', surface: '.sla__notice' },
  { path: '/product/sla', tab: 'config.sla.tabs.policies', surface: '.policies__item' },
  { path: '/product/sla', tab: 'config.sla.tabs.companies', surface: '.companies__list' },
  { path: '/product/automations', surface: '.automations__list' },
  { path: '/product/tags', surface: '.cfg .state--card' },
  { path: '/product/replies', surface: '.config-card' },
  { path: '/product/quick-replies', surface: '.qr' },
  { path: '/product/mailbox', surface: '.cfg .state--card' },
  { path: '/product/slack', surface: '.slack-page__section' },
  { path: '/product/satisfaction-survey', surface: '.config-card' },
  { path: '/product/satisfaction-report', surface: '.cfg .state--card' },
  { path: '/companies', surface: '.cfg-table' },
  { path: `/companies/${world.company}`, surface: '.queue-sheet' },
  { path: `/companies/${world.company}?tab=contacts`, surface: '.cfg [role="tablist"]' },
  { path: `/companies/${world.company}?tab=policies`, surface: '.cfg [role="tablist"]' },
  { path: `/companies/${world.company}?tab=tags`, surface: '.cfg [role="tablist"]' },
  { path: `/companies/${world.company}?tab=settings`, surface: '.cfg [role="tablist"]' },
  { path: '/contacts', surface: '.cfg-table' },
  { path: `/contacts/${contactId}`, surface: '.queue-sheet' },
  { path: '/platform/products', surface: '.cfg-table' },
  { path: '/platform/agents', surface: '.cfg-table' },
  { path: '/platform/identity-providers', surface: '.cfg-table' },
  { path: '/platform/api-keys', surface: '.cfg-table' },
  { path: '/platform/installation', surface: '.install__card' },
  { path: '/platform/installation/slack', surface: '.slack' },
  { path: '/platform/installation/gmail', surface: '.gmail' },
  { path: '/platform/mailboxes', surface: '.cfg .state--card' },
  { path: '/platform/import/zendesk', surface: '.config-card' },
  { path: '/platform/retention', surface: '.config-card' },
  { path: '/platform/search', surface: '.config-card' },
  { path: '/platform/first-steps', surface: '.steps' },
];

async function expectOneEdge(page: Page, screen: Screen, width: number): Promise<void> {
  const label = `${screen.path}${screen.tab === undefined ? '' : ` (${message(screen.tab)})`} at ${width.toString()}px`;
  await page.goto(screen.path);
  await expect(page.locator('.cfg > .cfg__head h1'), label).toBeVisible();
  if (screen.tab !== undefined) await page.getByRole('tab', { name: message(screen.tab) }).click();
  await expect.soft(page.locator(screen.surface).first(), label).toBeVisible();
  await expect.configure({ soft: true }).poll(async () => (await page.evaluate(measure, TOLERANCE)).strays, { message: label, timeout: 3_000 }).toEqual([]);
  expect.soft(await sidewaysOverflow(page), `${label}, sideways`).toBeLessThanOrEqual(0);
}

async function workspaceWithEveryScreen(): Promise<{ world: Workspace; contactId: string }> {
  const world = await seedWorkspace();
  await (await platformAdminClient()).agentsMarkPlatformAdmin(world.agent.id);
  await world.asAgent.productsConfigureIdentity(world.productId, { issuer: `https://acme-${world.prefix.toLowerCase()}.test`, jwksUri: `https://keys-${world.prefix.toLowerCase()}.test/jwks.json`, algorithms: ['RS256'] });
  const opened = await world.openTicket({ body: 'The right edge of the screens' });
  const view = await world.asAgent.ticketsGet(opened.id);
  const contactId = 'contact' in view ? view.contact?.contactId : undefined;
  if (contactId === undefined || contactId === null) throw new Error('the ticket has no contact');
  await expect.poll(async () => (await world.asAgent.contactDirectoryList({ productId: world.productId, limit: 100 })).items.map((contact) => contact.id), { timeout: 20_000 }).toContain(contactId);
  return { world, contactId };
}

test.describe('the right edge of a configuration screen', () => {
  test.describe.configure({ timeout: 300_000 });

  for (const [width, height] of WIDTHS) {
    test(`header, tabs and surfaces end at one edge at ${width.toString()}px, with no sideways scroll`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      const { world, contactId } = await workspaceWithEveryScreen();
      await signIn(page, world.agent);
      for (const screen of screensOf(world, contactId)) await expectOneEdge(page, screen, width);
    });
  }

  test('the read-only SLA a member sees ends at the same edge', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const world = await seedWorkspace();
    const admin = await platformAdminClient();
    const subject = `e2e-member-${world.prefix.toLowerCase()}`;
    const member = { subject, email: `${subject}@example.test` };
    const { id } = await admin.agentsRegister({ displayName: 'Barbara Liskov', email: member.email });
    await admin.agentsLinkIdentity(id, { provider: agent.provider, subject });
    await admin.agentsGrantRole(id, world.productId, { role: 'AGENT' });
    await signIn(page, member);
    await expectOneEdge(page, { path: '/product/sla', surface: '.summary' }, 1440);
    const frame = await page.evaluate(() => ({ head: document.querySelector('.cfg__head')?.getBoundingClientRect().right ?? 0, summary: document.querySelector('.summary__section')?.getBoundingClientRect().right ?? 0 }));
    expect(Math.abs(frame.head - frame.summary)).toBeLessThanOrEqual(TOLERANCE);
  });
});
