import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { message } from './support/messages';
import { seedWorkspace, signIn } from './support/seed';
import type { Workspace } from './support/seed';

/** Geometry of the inbox list that unit tests cannot prove: the lead column of the box, its hit area, and the one-line rows and folded filters beside an open ticket (DESIGN.md, «Rows»). */
const row = (page: Page, id: string): Locator => page.locator(`tbody [data-ticket-id="${id}"]`);
const box = (scope: Locator): Locator => scope.locator('[data-part="select"]');
const cell = (scope: Locator): Locator => scope.locator('td.row__check');

/** The priority code is on screen, unclipped, and the topmost thing at its own centre: nothing rides over it. */
async function expectCodeInSight(target: Locator): Promise<void> {
  const code = target.locator('[data-part="code"]');
  await expect(code).toBeVisible();
  const uncovered = await code.evaluate((element) => {
    const { left, top, width, height } = element.getBoundingClientRect();
    const hit = document.elementFromPoint(left + width / 2, top + height / 2);
    return hit !== null && (hit === element || element.contains(hit) || hit.contains(element) || hit.closest('a.row__number') !== null);
  });
  expect(uncovered, 'nothing covers the priority code').toBe(true);
  const [codeBox, checkBox] = [await code.boundingBox(), await cell(target).boundingBox()];
  expect(codeBox).not.toBeNull();
  expect(checkBox).not.toBeNull();
  expect((codeBox?.x ?? 0) >= (checkBox?.x ?? 0) + (checkBox?.width ?? 0) || (codeBox?.y ?? 0) >= (checkBox?.y ?? 0) + (checkBox?.height ?? 0), 'the code lies outside the cell of the box').toBe(true);
}

/** The ticket opens beside the list. */
async function openBeside(page: Page, world: { number: string; id: string }): Promise<void> {
  await row(page, world.id).getByRole('link', { name: world.number }).click();
  await expect(page.getByRole('region', { name: message('tickets.detail.label') }).locator('[data-part="number"]')).toHaveText(world.number);
}

async function twoTickets(world: Workspace): Promise<[{ id: string; number: string }, { id: string; number: string }]> {
  return [await world.openTicket({ body: 'No puedo iniciar sesión desde ayer', subject: 'Sin acceso', priority: 'URGENT' }), await world.openTicket({ body: 'No me llega el correo', subject: 'Sin correo' })];
}

test.describe('the box of an inbox row', () => {
  for (const [name, width] of [['beside an open ticket', 1440], ['in the wide list', 1600]] as const) {
    test(`keeps the priority code in sight on hover, focus and selection, ${name}`, async ({ page }) => {
      const world = await seedWorkspace();
      const [first, second] = await twoTickets(world);
      await page.setViewportSize({ width, height: 900 });
      await signIn(page, world.agent);
      if (width === 1440) await openBeside(page, first);
      const target = row(page, second.id);

      await test.step('the box has a column of its own before the tape', async () => {
        const [checkCell, tapeCell] = [await cell(target).boundingBox(), await target.locator('td.row__tape').boundingBox()];
        expect((checkCell?.x ?? 0) + (checkCell?.width ?? 0)).toBeLessThanOrEqual((tapeCell?.x ?? 0) + 0.5);
        expect(checkCell?.width ?? 0).toBeGreaterThanOrEqual(24);
        expect(checkCell?.height ?? 0).toBeGreaterThanOrEqual(24);
        await expect(page.locator('thead [data-part="select-all"]'), 'the box of the header has that column too').toBeVisible();
      });

      await test.step('on hover', async () => {
        await target.hover();
        await expectCodeInSight(target);
      });
      await test.step('on focus', async () => {
        await target.locator('[data-part="number"]').focus();
        await expectCodeInSight(target);
      });
      await test.step('on selection', async () => {
        await box(target).click();
        await expect(box(target)).toBeChecked();
        await page.mouse.move(0, 0);
        await expectCodeInSight(target);
      });
    });
  }

  test('marks from anywhere in its cell without opening the ticket, Shift+click included, and the keyboard still works', async ({ page }) => {
    const world = await seedWorkspace();
    const tickets = [...(await twoTickets(world)), await world.openTicket({ body: 'La factura sale en blanco', subject: 'Factura vacía' })];
    await page.setViewportSize({ width: 1440, height: 900 });
    await signIn(page, world.agent);
    await expect(page.locator('tbody [data-ticket-id]')).toHaveCount(3);
    await openBeside(page, tickets[0]!);
    const url = page.url();
    const ids = await page.locator('tbody [data-ticket-id]').evaluateAll((rows) => rows.map((element) => element.getAttribute('data-ticket-id') ?? ''));

    await test.step('a corner of the cell marks the ticket and the ticket stays closed', async () => {
      await cell(row(page, ids[0]!)).hover();
      await cell(row(page, ids[0]!)).click({ position: { x: 2, y: 2 } });
      await expect(box(row(page, ids[0]!))).toBeChecked();
      expect(page.url()).toBe(url);
    });

    await test.step('Shift on the cell marks the range', async () => {
      await cell(row(page, ids[2]!)).click({ position: { x: 2, y: 2 }, modifiers: ['Shift'] });
      for (const id of ids) await expect(box(row(page, id))).toBeChecked();
      expect(page.url()).toBe(url);
    });

    await test.step('Space on the focused box and x on the focused number still mark', async () => {
      await box(row(page, ids[1]!)).focus();
      await page.keyboard.press('Space');
      await expect(box(row(page, ids[1]!))).not.toBeChecked();
      await row(page, ids[1]!).locator('[data-part="number"]').focus();
      await page.keyboard.press('x');
      await expect(box(row(page, ids[1]!))).toBeChecked();
    });
  });

  for (const width of [390, 320]) {
    test(`is a 44 px target at ${width} px, and a corner of it marks the ticket instead of opening it`, async ({ page }) => {
      const world = await seedWorkspace();
      const [, second] = await twoTickets(world); // the second row: a corner of the first lies outside the rounded corner of the sheet
      await page.setViewportSize({ width, height: 844 });
      await signIn(page, world.agent);
      const target = row(page, second.id);
      const hit = await cell(target).boundingBox();
      expect(hit?.width ?? 0).toBeGreaterThanOrEqual(44);
      expect(hit?.height ?? 0).toBeGreaterThanOrEqual(44);
      await expectCodeInSight(target);
      const url = page.url();
      await cell(target).click({ position: { x: 1, y: 1 } });
      await expect(box(target)).toBeChecked();
      expect(page.url()).toBe(url);
      await expectCodeInSight(target);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'the page does not scroll sideways').toBe(true);
    });
  }
});

test.describe('the list beside an open ticket', () => {
  test('keeps every row on one line, the long company cut with its whole name at hand and the status words whole', async ({ page }) => {
    const company = `Construcciones y Servicios Industriales ${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`; // company names are unique across the run
    const world = await seedWorkspace({ companyName: company });
    const [first, second] = await twoTickets(world);
    const third = await world.openTicket({ body: 'Una duda', subject: 'Exportar obras a planilla' });
    const { statuses } = await world.asAgent.statusesRead(world.productId);
    const named = (name: string): string => statuses.find((status) => status.name === name)!.id;
    await world.asAgent.ticketsTransition(second.id, { statusId: named('En progreso') });
    await world.asAgent.ticketsTransition(second.id, { statusId: named('En revisión interna') });
    await world.asAgent.ticketsTransition(third.id, { statusId: named('En progreso') });
    await world.asAgent.ticketsTransition(third.id, { statusId: named('Esperando cliente') });
    await page.setViewportSize({ width: 1440, height: 900 });
    await signIn(page, world.agent);
    await openBeside(page, first);

    for (const ticket of [first, second, third]) {
      const target = row(page, ticket.id);
      const height = (await target.boundingBox())?.height ?? 0;
      expect(height, `${ticket.number} stays one row high`).toBeLessThanOrEqual(45);
      const name = target.locator('[data-part="company"]');
      await expect(name).toHaveAttribute('title', company);
      expect(await name.evaluate((element) => element.getClientRects().length === 1 && element.getBoundingClientRect().height <= 24), 'the company takes one line').toBe(true);
      const word = target.locator('.row__seal [data-part="status"]');
      expect(await word.evaluate((element) => element.scrollWidth <= element.clientWidth), `${await word.textContent()} is whole`).toBe(true);
    }
    await expect(row(page, second.id).locator('.row__seal [data-part="status"]')).toHaveText('En revisión interna');
    await expect(row(page, third.id).locator('.row__seal [data-part="status"]')).toHaveText('Esperando cliente');
  });

  test('folds the filters behind «Filtros», and their state and chips stay available', async ({ page }) => {
    const world = await seedWorkspace();
    const [first, second] = await twoTickets(world);
    await page.setViewportSize({ width: 1440, height: 900 });
    await signIn(page, world.agent);
    const toggle = page.locator('.filters [data-part="toggle"]');
    await expect(page.locator('#filter-status'), 'with no ticket open, nothing folds').toBeVisible();
    await expect(toggle).toBeHidden();

    await openBeside(page, first);
    await expect(toggle).toBeVisible();
    await expect(page.locator('#filter-status')).toBeHidden();
    await expect(page.getByRole('checkbox', { name: message('inbox.filters.breached') }), '«Vencidos» stays on the line').toBeVisible();
    const lineHeight = (await page.locator('.filters__row').boundingBox())?.height ?? 0;
    expect(lineHeight, 'the search, the button and «Vencidos» take one line').toBeLessThanOrEqual(48);

    await test.step('the button opens them, and a value chosen stays as a chip and in the address once folded', async () => {
      await toggle.click();
      await expect(toggle).toHaveAttribute('aria-expanded', 'true');
      const filter = page.locator('#filter-priority');
      await filter.locator('[data-part="multi-select-trigger"]').click();
      await filter.getByRole('group').getByLabel(message('tickets.priority.URGENT'), { exact: true }).check();
      await page.keyboard.press('Escape');
      await toggle.click();
      await expect(page.locator('#filter-priority')).toBeHidden();
      await expect(page.locator('[data-part="chip"]')).toContainText([`${message('inbox.filters.priority')}: ${message('tickets.priority.URGENT')}`]);
      await expect(toggle).toContainText('(1)');
      await expect(page).toHaveURL(/priority=URGENT/);
      await expect(row(page, second.id)).toHaveCount(0);
    });
  });
});
