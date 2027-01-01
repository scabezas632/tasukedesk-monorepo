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
 * The surface a screen `named` must reach the edge itself, whatever its width: it is what the screen is measured by.
 */
function measure({ tolerance, named }: { tolerance: number; named?: string }): Measure {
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
  const namedSurface = named === undefined ? undefined : document.querySelector(named);
  const strays = [
    ...(namedSurface !== undefined && namedSurface !== null && !reaches(namedSurface) ? [namedSurface] : []),
    ...[...frame.querySelectorAll('[role="tablist"]')].filter((tabs) => !reaches(tabs)),
    ...surfaces.filter((surface) => !reaches(surface) && !surfaces.some((other) => reaches(other) && sameRow(other, surface))),
  ];
  return { edge: Math.round(edge), blocks: surfaces.map(name), strays: [...(namedSurface === null ? [`${named ?? ''} is not on screen`] : []), ...strays.map((element) => `${name(element)} ends at ${Math.round(rightOf(element)).toString()}, the edge is ${Math.round(edge).toString()}`)] };
}

/** How far the page or the frame runs past its own box sideways. */
const sidewaysOverflow = (page: Page): Promise<number> => page.evaluate(() => {
  const frame = document.querySelector('.cfg');
  const root = document.documentElement;
  return Math.max(root.scrollWidth - root.clientWidth, frame ? frame.scrollWidth - frame.clientWidth : 0);
});

interface Screen { readonly path: string; readonly tab?: string; readonly surface: string }

/**
 * Every screen in the frame. Left out: the workflow canvas (full-bleed). The escalation queues are work views, outside this frame (`QueueFrame`).
 */
const screensOf = (world: Workspace, contactId: string): readonly Screen[] => [
  { path: '/product/teams', surface: '.cfg-table' },
  { path: '/product/identity', surface: '.facts' },
  { path: '/product/statuses', surface: '.cfg-table' },
  { path: '/product/topics', surface: '.cfg-table' },
  { path: '/product/sla', surface: '[data-part="sla-measurement"]' },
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
  { path: `/companies/${world.company}?tab=contacts`, surface: '[data-part="company-contacts"] > :not(.state--loading)' },
  { path: `/companies/${world.company}?tab=policies`, surface: '.company__policies' },
  { path: `/companies/${world.company}?tab=tags`, surface: '.company-tags' },
  { path: `/companies/${world.company}?tab=settings`, surface: '.settings' },
  { path: '/contacts', surface: '.cfg-table' },
  { path: `/contacts/${contactId}`, surface: '.queue-sheet' },
  { path: '/platform/products', surface: '.cfg-table' },
  { path: '/platform/agents', surface: '[data-part="people"]' },
  { path: '/platform/identity-providers', surface: '.cfg-table' },
  { path: '/platform/api-keys', surface: '.cfg-table' },
  { path: '/platform/installation', surface: '.install__card' },
  { path: '/platform/installation/slack', surface: '.slack' },
  { path: '/platform/installation/gmail', surface: '.gmail' },
  { path: '/platform/mailboxes', surface: '.cfg .state--card' },
  { path: '/platform/import/zendesk', surface: '.config-card' },
  { path: '/platform/retention', surface: '[data-part="data-retention"]' },
  { path: '/platform/retention', surface: '[data-part="attachment-retention"]' },
  { path: '/platform/search', surface: '.config-card' },
  { path: '/platform/first-steps', surface: '.steps' },
];

/** Where a screen ends at this width: the work area less the frame's inset, with or without a section's row. */
const edgeAt = (width: number): number => width - (width < 768 ? 12 : 24);

async function expectOneEdge(page: Page, screen: Screen, width: number): Promise<void> {
  const label = `${screen.path}${screen.tab === undefined ? '' : ` (${message(screen.tab)})`} at ${width.toString()}px`;
  await page.goto(screen.path);
  await expect(page.locator('.cfg > .cfg__head h1'), label).toBeVisible();
  if (screen.tab !== undefined) await page.getByRole('tab', { name: message(screen.tab) }).click();
  await expect.soft(page.locator(screen.surface).first(), label).toBeVisible();
  await expect.configure({ soft: true }).poll(async () => (await page.evaluate(measure, { tolerance: TOLERANCE, named: screen.surface })).strays, { message: label, timeout: 3_000 }).toEqual([]);
  expect.soft(await sidewaysOverflow(page), `${label}, sideways`).toBeLessThanOrEqual(0);
  expect.soft((await page.evaluate(measure, { tolerance: TOLERANCE })).edge, `${label}, the one edge of every screen`).toBe(edgeAt(width));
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
    test(`header, tabs and surfaces end at the same edge on every screen at ${width.toString()}px, with no sideways scroll`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      const { world, contactId } = await workspaceWithEveryScreen();
      await signIn(page, world.agent);
      for (const screen of screensOf(world, contactId)) await expectOneEdge(page, screen, width);
    });
  }

  test('a surface under the width of a chip is dropped unless the screen names it, and then it must reach the edge', async ({ page }) => {
    const { world } = await workspaceWithEveryScreen();
    await signIn(page, world.agent);
    await page.goto('/product/teams');
    await expect(page.locator('.cfg-table').first()).toBeVisible();
    await page.evaluate(() => {
      const chip = document.createElement('div');
      chip.id = 'chip';
      chip.style.cssText = 'width: 200px; background: currentColor';
      document.querySelector('.cfg')?.append(chip);
    });
    expect((await page.evaluate(measure, { tolerance: TOLERANCE })).strays).toEqual([]);
    expect((await page.evaluate(measure, { tolerance: TOLERANCE, named: '#chip' })).strays).toHaveLength(1);
    expect((await page.evaluate(measure, { tolerance: TOLERANCE, named: '#not-on-screen' })).strays).toHaveLength(1);
  });

  test('the card and its foot reach the edge while what the card holds keeps the width of a form', async ({ page }) => {
    await page.setViewportSize({ width: 1920, height: 1080 });
    const { world } = await workspaceWithEveryScreen();
    await signIn(page, world.agent);
    const rem = 16;

    /** Where the card, its foot and each thing it holds end, for what `holder` holds. */
    const widths = (holder: string): Promise<{ edge: number; card: number; room: readonly [number, number]; foot: readonly [number, number] | undefined; contents: readonly number[] }> =>
      page.locator(holder).evaluate((element) => {
        const card = element.closest('.config-card') ?? element;
        const style = getComputedStyle(card);
        const box = card.getBoundingClientRect();
        const foot = element.querySelector(':scope > .cfg-card__foot')?.getBoundingClientRect();
        return {
          edge: document.querySelector('.cfg > .cfg__head')?.getBoundingClientRect().right ?? 0,
          card: box.right,
          room: [box.left + parseFloat(style.borderLeftWidth) + parseFloat(style.paddingLeft), box.right - parseFloat(style.borderRightWidth) - parseFloat(style.paddingRight)],
          foot: foot === undefined ? undefined : [foot.left, foot.right],
          contents: [...element.children].filter((child) => !child.matches('.cfg-card__foot, .config-card__head')).map((child) => child.getBoundingClientRect().width),
        };
      });

    for (const [path, form, measureOf] of [
      ['/product/replies', '[data-part="replies-form"]', 48],
      ['/platform/search', '[data-part="search-engine-form"]', 40],
      ['/platform/retention', '[data-part="retention-form"]', 40],
      ['/platform/retention', '[data-part="data-retention-form"]', 48],
    ] as const) {
      await test.step(`the form of ${path}`, async () => {
        await page.goto(path);
        const start = page.locator(form.includes('data-retention') ? '[data-part="data-retention-change"]' : '[data-part="retention-start"]');
        await expect(page.locator(form).or(start)).toBeVisible();
        if (await start.isVisible()) await start.click();
        const seen = await widths(form);
        expect(Math.abs(seen.card - seen.edge), 'the card reaches the edge').toBeLessThanOrEqual(TOLERANCE);
        expect(seen.foot, 'the foot closes the form').toBeDefined();
        expect(Math.abs((seen.foot?.[0] ?? 0) - seen.room[0]), 'the foot starts with the card').toBeLessThanOrEqual(TOLERANCE);
        expect(Math.abs((seen.foot?.[1] ?? 0) - seen.room[1]), 'the foot runs to the end of the card').toBeLessThanOrEqual(TOLERANCE);
        expect(seen.contents.length).toBeGreaterThan(0);
        for (const width of seen.contents) expect(width, 'what the form holds keeps its width').toBeLessThanOrEqual(measureOf * rem + TOLERANCE);
        const limited = await page.locator(form).evaluate((element) => {
          // As a panel's scoped rule is: one class and its scope attribute.
          const style = document.createElement('style');
          style.textContent = '.own-limit[data-own-limit] { max-width: 10rem; }';
          document.head.append(style);
          const child = document.createElement('div');
          child.className = 'own-limit';
          child.setAttribute('data-own-limit', '');
          element.prepend(child);
          const { width } = child.getBoundingClientRect();
          child.remove();
          style.remove();
          return width;
        });
        expect(limited, 'a child with a narrower limit of its own keeps it').toBeLessThanOrEqual(10 * rem + TOLERANCE);
      });
    }

    await test.step('a card with no form in it', async () => {
      await page.goto('/product/satisfaction-survey');
      await expect(page.locator('.config-card').first()).toBeVisible();
      const seen = await widths('.config-card >> nth=0');
      expect(Math.abs(seen.card - seen.edge)).toBeLessThanOrEqual(TOLERANCE);
      expect(seen.contents.length).toBeGreaterThan(0);
      for (const width of seen.contents) expect(width).toBeLessThanOrEqual(48 * rem + TOLERANCE);
    });

    await test.step('the form of the SLA, whose sections reach the edge', async () => {
      await page.goto('/product/sla');
      await expect(page.locator('[data-part="sla-form"]')).toBeVisible();
      const seen = await page.evaluate(() => ({
        edge: document.querySelector('.cfg > .cfg__head')?.getBoundingClientRect().right ?? 0,
        sections: [...document.querySelectorAll('[data-part="sla-form"] .cfg-card, [data-part="sla-notice"]')].map((section) => section.getBoundingClientRect().right),
        contents: [...document.querySelectorAll('[data-part="sla-form"] .cfg-card > :not(header)')].map((element) => element.getBoundingClientRect().width),
      }));
      expect(seen.sections.length).toBe(4);
      for (const right of seen.sections) expect(Math.abs(right - seen.edge), 'a section reaches the edge').toBeLessThanOrEqual(TOLERANCE);
      expect(seen.contents.length).toBeGreaterThan(0);
      for (const width of seen.contents) expect(width, 'what it holds keeps the width of the form').toBeLessThanOrEqual(56 * rem + TOLERANCE);
    });
  });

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
