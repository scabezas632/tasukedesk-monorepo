import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { message } from './support/messages';
import { neverClosing, seedWorkspace, signIn } from './support/seed';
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
  // The box has its column at every width and always shows: nothing on the row appears only on hover (ADR-0159 §3).
  for (const [name, width, beside] of [['beside an open ticket', 1440, true], ['in a list over 62 rem beside an open ticket', 1920, true], ['in the wide list', 1600, false]] as const) {
    test(`keeps the box and the priority code in sight at rest, on hover, focus and selection, ${name}`, async ({ page }) => {
      const world = await seedWorkspace();
      const [first, second] = await twoTickets(world);
      await page.setViewportSize({ width, height: 900 });
      await signIn(page, world.agent);
      if (beside) await openBeside(page, first);
      const target = row(page, second.id);
      /** The pointer off the list and the focus off the row: the row at rest. */
      const leave = async (): Promise<void> => {
        await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
        await page.mouse.move(0, 0);
      };

      await test.step('the box has a column of its own before the tape', async () => {
        const [checkCell, tapeCell] = [await cell(target).boundingBox(), await target.locator('td.row__tape').boundingBox()];
        expect((checkCell?.x ?? 0) + (checkCell?.width ?? 0)).toBeLessThanOrEqual((tapeCell?.x ?? 0) + 0.5);
        expect(checkCell?.width ?? 0).toBeGreaterThanOrEqual(24);
        expect(checkCell?.height ?? 0).toBeGreaterThanOrEqual(24);
        await expect(page.locator('thead [data-part="select-all"]'), 'the box of the header has that column too').toBeVisible();
      });

      await test.step('at rest', async () => {
        await leave();
        await expect(cell(target)).toHaveCSS('opacity', '1');
      });
      await test.step('on hover', async () => {
        await target.hover();
        await expect(cell(target)).toHaveCSS('opacity', '1');
        await expectCodeInSight(target);
        await leave();
        await expect(cell(target)).toHaveCSS('opacity', '1');
      });
      await test.step('on focus', async () => {
        await target.locator('[data-part="number"]').focus();
        await expect(cell(target)).toHaveCSS('opacity', '1');
        await expectCodeInSight(target);
        await leave();
        await expect(cell(target)).toHaveCSS('opacity', '1');
      });
      await test.step('on selection, and on every other row while one is marked', async () => {
        await box(target).click();
        await expect(box(target)).toBeChecked();
        await leave();
        await expect(cell(target)).toHaveCSS('opacity', '1');
        await expect(cell(row(page, first.id))).toHaveCSS('opacity', '1');
        await expectCodeInSight(target);
        await box(target).click();
        await expect(box(target)).not.toBeChecked();
        await leave();
        await expect(cell(target)).toHaveCSS('opacity', '1');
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

  test('the header box marks from anywhere in its cell like a row box, Shift+click included, and looks like one', async ({ page }) => {
    const world = await seedWorkspace();
    const tickets = await twoTickets(world);
    await page.setViewportSize({ width: 1440, height: 900 });
    await signIn(page, world.agent);
    await openBeside(page, tickets[0]);
    const url = page.url();
    const header = page.locator('thead th.col-check');
    const target = header.locator('label');
    const edge = { x: 2, y: ((await header.boundingBox())?.height ?? 0) / 2 }; // beside the box, not a corner: those lie outside the rounded corner of the sheet

    // A caret left in the list: Shift+click would extend it into a selection, and Chromium does not pass on to its input a click on a label that selected text.
    await page.locator('thead th').nth(2).evaluate((column) => window.getSelection()?.collapse(column, 0));
    await header.click({ position: edge, modifiers: ['Shift'] });
    for (const ticket of tickets) await expect(box(row(page, ticket.id))).toBeChecked();
    await expect(header.locator('input')).toBeChecked();
    expect(await page.evaluate(() => window.getSelection()?.toString()), 'no text got selected').toBe('');
    await header.click({ position: edge, modifiers: ['Shift'] });
    for (const ticket of tickets) await expect(box(row(page, ticket.id))).not.toBeChecked();
    await expect(header.locator('input')).not.toBeChecked();
    await header.click({ position: edge });
    for (const ticket of tickets) await expect(box(row(page, ticket.id))).toBeChecked();
    await header.locator('input').click({ modifiers: ['Shift'] });
    for (const ticket of tickets) await expect(box(row(page, ticket.id))).not.toBeChecked();
    expect(page.url()).toBe(url);

    await expect(target).toHaveCSS('user-select', 'none');
    await expect(target).toHaveCSS('cursor', 'pointer');
    await header.locator('input').evaluate((input: HTMLInputElement) => { input.disabled = true; });
    await expect(target, 'a locked box does not offer the press').toHaveCSS('cursor', 'default');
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
  for (const width of [1440, 1920]) {
    test(`keeps every row two lines high at ${width} px, the long company inside its cell with its whole name at hand and the status words whole`, async ({ page }) => {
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
      await page.setViewportSize({ width, height: 900 });
      await signIn(page, world.agent);
      await openBeside(page, first);
      const listWidth = (await page.locator('.queue').boundingBox())?.width ?? 0;
      if (width === 1920) expect(listWidth, 'this width is about a list over 62 rem (992 px)').toBeGreaterThan(992);
      else expect(listWidth, 'this width is about a list of up to 62 rem (992 px)').toBeLessThanOrEqual(992);

      for (const ticket of [first, second, third]) {
        const target = row(page, ticket.id);
        const height = (await target.boundingBox())?.height ?? 0;
        expect(height, `${ticket.number} stays two lines high`).toBeLessThanOrEqual(63);
        const name = target.locator('[data-part="client"]');
        await expect(name).toHaveAttribute('title', `${company} · Jane Customer`);
        expect(await name.evaluate((element) => element.getClientRects().length === 1 && element.getBoundingClientRect().height <= 24), 'the company takes one line').toBe(true);
        const painted = await name.evaluate((element) => {
          const text = document.createRange();
          text.selectNodeContents(element);
          const clipped = getComputedStyle(element).overflowX !== 'visible';
          return {
            right: (clipped ? element : text).getBoundingClientRect().right, // a box that clips paints no further than itself; otherwise the text does
            cellRight: element.closest('td')?.getBoundingClientRect().right ?? 0,
          };
        });
        expect(painted.right, 'the name paints inside its own cell').toBeLessThanOrEqual(painted.cellRight);
        const word = target.locator('.row__seal [data-part="status"]');
        expect(await word.evaluate((element) => element.scrollWidth <= element.clientWidth), `${await word.textContent()} is whole`).toBe(true);
      }
      await expect(row(page, second.id).locator('.row__seal [data-part="status"]')).toHaveText('En revisión interna');
      await expect(row(page, third.id).locator('.row__seal [data-part="status"]')).toHaveText('Esperando cliente');
    });
  }

  // ADR-0159 §5: beside a ticket the line keeps the search, «Vencidos», «En riesgo» and one button, which opens every filter in a sheet and says how many are on.
  test('gathers the filters in one button, which says how many are on', async ({ page }) => {
    const world = await seedWorkspace();
    const [first, second] = await twoTickets(world);
    await page.setViewportSize({ width: 1440, height: 900 });
    await signIn(page, world.agent);
    const toggle = page.locator('.filters [data-part="toggle"]');
    await expect(page.locator('[data-filter="priority"]'), 'with no ticket open, the filters are on the line').toBeVisible();
    await expect(toggle).toBeHidden();

    await openBeside(page, first);
    await expect(toggle).toBeVisible();
    await expect(page.locator('[data-filter="priority"]')).toBeHidden();
    for (const sla of ['breached', 'atRisk']) await expect(page.locator(`[data-sla="${sla}"]`), 'the SLA filters stay on the line').toBeVisible();
    const lineHeight = (await page.locator('.filters__line').boundingBox())?.height ?? 0;
    expect(lineHeight, 'the search, the SLA filters and the button take one line').toBeLessThanOrEqual(48);

    await test.step('the button opens them, and a value chosen counts on it and stays in the address', async () => {
      await toggle.click();
      await page.getByRole('dialog').locator('[data-row="priority"]').getByRole('button').click();
      await page.getByRole('dialog').getByRole('checkbox', { name: message('tickets.priority.URGENT'), exact: true }).check();
      await page.locator('[data-part="sheet-show"]').click();
      await expect(page.getByRole('dialog')).toHaveCount(0);
      await expect(toggle.locator('[data-part="toggle-count"]')).toHaveText('1');
      await expect(page).toHaveURL(/priority=URGENT/);
      await expect(row(page, second.id)).toHaveCount(0);
    });
  });
});

test.describe('the list while it loads for the first time', () => {
  const placeholder = (page: Page): Locator => page.locator('[data-part="row-placeholder"]');
  const refresh = (page: Page): Locator => page.locator('[data-part="refresh"]');

  /** Holds every read of the list until the test lets them go, then answers with `answer`, or as the API does. */
  async function holdList(page: Page, answer?: { status: number }): Promise<() => void> {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => (release = resolve));
    await page.route(
      (url) => url.pathname === '/api/tickets',
      async (route) => {
        await gate;
        if (answer === undefined) await route.continue();
        else await route.fulfill({ status: answer.status, json: { code: 'UNKNOWN' } });
      },
    );
    return release;
  }

  /** The tops of what must not move: the tools of the head, the filter bar, and what opens the list (its first row, or the visible state before this change). */
  async function tops(page: Page): Promise<{ tools: number; filters: number; firstRow: number }> {
    return page.evaluate(async () => {
      await document.fonts.ready;
      const top = (selector: string): number => Math.round((document.querySelector(selector)?.getBoundingClientRect().top ?? -1) * 10) / 10;
      return { tools: top('.queue__tools'), filters: top('.queue .filters'), firstRow: top(document.querySelector('.queue tbody tr') ? '.queue tbody tr' : '.queue .state') };
    });
  }

  for (const [name, width, beside] of [
    ['the wide list', 1600, false],
    ['the list at 1440 px', 1440, false],
    ['the list beside an open ticket', 1440, true],
    ['the list beside an open ticket on a very wide screen', 1920, true],
    ['the list that the detail replaces', 1024, false],
    ['a phone', 390, false],
    ['the smallest phone', 320, false],
  ] as const) {
    test(`keeps the frame of ${name}: nothing moves when the rows arrive, and the placeholders are as tall as they are`, async ({ page }) => {
      const world = await seedWorkspace();
      await neverClosing(world); // off working hours the deadline is longer and takes a line of its own on the smallest phone
      const [first] = await twoTickets(world);
      await world.openTicket({ body: 'Una duda sobre la exportación', subject: 'Exportar las obras a una planilla de cálculo con todos sus datos' }); // on a phone its subject takes the two lines it can have
      await page.setViewportSize({ width, height: 900 });
      const release = await holdList(page);
      await signIn(page, world.agent);
      if (beside) await page.goto(`/inbox/${first.id}`);
      await expect(page.locator('.queue .filters')).toBeVisible();
      if (beside) await expect(page.getByRole('region', { name: message('tickets.detail.label') }).locator('[data-part="number"]')).toHaveText(first.number);
      await expect(page.locator('.queue tbody tr, .queue .state').first()).toBeAttached();
      const before = await tops(page);

      const heights = await test.step('while it loads', async () => {
        const held = page.locator('.queue [role="status"][aria-busy="true"]');
        await expect(held).toHaveText(message('inbox.loading'));
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'the page does not scroll sideways').toBe(true);
        return placeholder(page).evaluateAll((rows) => rows.map((element) => element.getBoundingClientRect().height));
      });

      release();
      await expect(page.locator('tbody [data-ticket-id]')).toHaveCount(3);
      expect(await tops(page), 'the toolbar, the filters and the first row stay where they were').toEqual(before);

      expect(heights.length).toBeGreaterThanOrEqual(3);
      const real = await page.locator('tbody [data-ticket-id]').evaluateAll((rows) => rows.map((element) => element.getBoundingClientRect().height));
      // On a phone a long subject takes a second line: the placeholders are as tall as the row of one.
      const usual = Math.min(...real);
      // The last row of a list has no line under it, and here the last ticket is the one of two lines: rows with a line are compared with rows with a line.
      for (const height of heights.slice(0, -1)) expect(Math.abs(height - usual), `a placeholder of ${height} px against a row of ${usual} px`).toBeLessThanOrEqual(1);
      await expect(placeholder(page)).toHaveCount(0);
      await expect(refresh(page)).toBeEnabled();
    });
  }

  test('holds static rows that assistive technology skips, a waiting refresh, and the tokens of each theme', async ({ page }) => {
    const world = await seedWorkspace();
    await twoTickets(world);
    await page.setViewportSize({ width: 1440, height: 900 });
    await holdList(page);
    await signIn(page, world.agent);
    await expect(placeholder(page).first()).toBeVisible();
    await expect(refresh(page)).toBeDisabled();
    await expect(page.getByRole('table').getByRole('row')).toHaveCount(1); // the header alone
    expect(await placeholder(page).first().evaluate((row) => row.getAnimations({ subtree: true }).length), 'nothing shimmers').toBe(0);
    const bar = placeholder(page).first().locator('.row__summary [data-part="placeholder-bar"]');
    const painted = (): Promise<string> => bar.evaluate((element) => getComputedStyle(element).backgroundColor);
    const light = await painted();
    await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'));
    expect(await painted(), 'the bar follows the theme').not.toBe(light);
  });

  test('keeps the refresh and the toolbar in place when the list fails, on a phone too', async ({ page }) => {
    const world = await seedWorkspace();
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 900 });
      const release = await holdList(page, { status: 500 });
      if (width === 1440) await signIn(page, world.agent);
      else await page.goto('/inbox');
      await expect(page.locator('.queue .filters')).toBeVisible();
      const before = await tops(page);
      release();
      await expect(page.getByRole('alert')).toBeVisible();
      await expect(placeholder(page)).toHaveCount(0);
      await expect(refresh(page)).toBeVisible();
      const after = await tops(page);
      expect({ tools: after.tools, filters: after.filters }).toEqual({ tools: before.tools, filters: before.filters });
      await page.unrouteAll({ behavior: 'ignoreErrors' });
    }
  });

  test('leaves the rows on screen while a loaded list is refreshed', async ({ page }) => {
    const world = await seedWorkspace();
    await twoTickets(world);
    await signIn(page, world.agent);
    await expect(page.locator('tbody [data-ticket-id]')).toHaveCount(2);
    const release = await holdList(page);
    await refresh(page).click();
    await expect(refresh(page)).toHaveAttribute('aria-busy', 'true');
    await expect(page.locator('tbody [data-ticket-id]')).toHaveCount(2);
    await expect(placeholder(page)).toHaveCount(0);
    release();
    await expect(refresh(page)).not.toHaveAttribute('aria-busy', 'true');
  });

  test('draws the second bar of a phone placeholder at its own width, and the first bars at theirs', async ({ page }) => {
    const world = await seedWorkspace();
    await page.setViewportSize({ width: 390, height: 844 });
    await holdList(page);
    await signIn(page, world.agent);
    await expect(placeholder(page).first()).toBeVisible();
    const shares = await placeholder(page).evaluateAll((rows) =>
      rows.map((row) => {
        const cell = row.querySelector('.row__summary');
        const style = cell ? getComputedStyle(cell) : undefined;
        const room = (cell?.getBoundingClientRect().width ?? 0) - parseFloat(style?.paddingLeft ?? '0') - parseFloat(style?.paddingRight ?? '0');
        const share = (selector: string): number => Math.round(((cell?.querySelector(selector)?.getBoundingClientRect().width ?? 0) / room) * 100);
        return { first: share('[data-part="placeholder-bar"]'), second: share('.placeholder-bar--second') };
      }),
    );
    expect(shares.slice(0, 3)).toEqual([{ first: 70, second: 35 }, { first: 50, second: 35 }, { first: 60, second: 35 }]);
  });

  test('keeps the keyboard on the priority sort while the list loads and when it arrives', async ({ page }) => {
    const world = await seedWorkspace();
    await twoTickets(world);
    await page.setViewportSize({ width: 1440, height: 900 });
    await signIn(page, world.agent);
    const tickets = page.locator('tbody [data-ticket-id]');
    await expect(tickets).toHaveCount(2);
    const sort = page.getByRole('columnheader', { name: message('inbox.table.priority') }).getByRole('button');

    await test.step('pressed on a loaded list, it keeps the focus through the placeholders and the new rows', async () => {
      const release = await holdList(page);
      await sort.focus();
      await page.keyboard.press('Enter');
      await expect(placeholder(page).first()).toBeVisible();
      await expect(tickets, 'the rows of the old order are gone').toHaveCount(0);
      await expect(sort).toBeFocused();
      release();
      await expect(tickets).toHaveCount(2);
      await expect(sort).toBeFocused();
      await page.unrouteAll({ behavior: 'ignoreErrors' });
    });
    await test.step('reached while the first read is on its way, it keeps the focus when the rows arrive', async () => {
      const release = await holdList(page);
      await page.goto('/inbox');
      await expect(placeholder(page).first()).toBeVisible();
      await sort.focus();
      release();
      await expect(tickets).toHaveCount(2);
      await expect(sort).toBeFocused();
    });
  });

  test('sends the focus to the refresh when a new order leaves the list empty', async ({ page }) => {
    const world = await seedWorkspace();
    await twoTickets(world);
    await page.setViewportSize({ width: 1440, height: 900 });
    await signIn(page, world.agent);
    await expect(page.locator('tbody [data-ticket-id]')).toHaveCount(2);
    await page.route(
      (url) => url.pathname === '/api/tickets',
      (route) => route.fulfill({ json: { items: [], nextCursor: null } }),
    );
    await page.getByRole('columnheader', { name: message('inbox.table.priority') }).getByRole('button').focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('table')).toHaveCount(0);
    await expect(refresh(page)).toBeFocused();
  });

  test('shows no table placeholders on the board', async ({ page }) => {
    const world = await seedWorkspace();
    await twoTickets(world);
    await page.setViewportSize({ width: 1440, height: 900 });
    const release = await holdList(page);
    await signIn(page, world.agent);
    await page.goto('/inbox?layout=kanban');
    await expect(page.locator('section[data-status-id]').first()).toBeVisible();
    await expect(placeholder(page)).toHaveCount(0);
    release();
    await expect(page.locator('section[data-status-id] [data-ticket-id]')).toHaveCount(2);
    await expect(placeholder(page)).toHaveCount(0);
  });

  test('follows the discarded list too, and its toolbar stays when it turns out empty', async ({ page }) => {
    const world = await seedWorkspace();
    await page.setViewportSize({ width: 320, height: 800 });
    const release = await holdList(page);
    await signIn(page, world.agent);
    await page.goto('/discarded');
    await expect(placeholder(page).first()).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'the page does not scroll sideways').toBe(true);
    const before = await tops(page);
    release();
    await expect(placeholder(page)).toHaveCount(0);
    await expect(page.getByText(message('inbox.empty.discarded.title'))).toBeVisible();
    const after = await tops(page);
    expect({ tools: after.tools, filters: after.filters }).toEqual({ tools: before.tools, filters: before.filters });
  });
});
