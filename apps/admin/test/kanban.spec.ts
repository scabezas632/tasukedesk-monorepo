import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { message } from './support/messages';
import { seedWorkspace, signIn } from './support/seed';
import type { Workspace } from './support/seed';
import { specialistOf } from './support/specialist';
import { changeStatusFromMenu } from './support/ticket-menu';

/** The statuses a product starts with, in the order of the board: by category in the order a ticket travels, by name inside one (ADR-0064 §2). */
const BOARD_ORDER = ['Nuevo', 'En progreso', 'Información solicitada', 'Pendiente de comunicar', 'Esperando cliente', 'En revisión interna', 'Resuelto', 'Cerrado'];

const toggle = (page: Page, layout: 'table' | 'kanban'): Locator => page.locator(`[data-layout="${layout}"]`);
const columns = (page: Page): Locator => page.locator('section[data-status-id]');
const card = (scope: Page | Locator, ticketId: string): Locator => scope.locator(`[data-ticket-id="${ticketId}"]`);
const announcer = (page: Page): Locator => page.locator('[data-part="move-announcer"]');

/** A world whose board has something in it, and the ids of its statuses by name. */
async function boardWorld(): Promise<{ world: Workspace; column: (page: Page, name: string) => Locator; id: (name: string) => string }> {
  const world = await seedWorkspace();
  const statuses = (await world.asAgent.statusesRead(world.productId)).statuses;
  const id = (name: string): string => {
    const found = statuses.find((status) => status.name === name)?.id;
    if (found === undefined) throw new Error(`No status named ${name}`);
    return found;
  };
  return { world, id, column: (page, name) => page.locator(`section[data-status-id="${id(name)}"]`) };
}

/** The status of a ticket as the API leaves it: an escalation moves it on its own, a moment after it opens (ADR-0055 §5). */
async function statusBecomes(world: Workspace, ticketId: string, statusId: string): Promise<void> {
  await expect
    .poll(
      async () => {
        const ticket = await world.asAgent.ticketsGet(ticketId);
        return ticket.viewer === 'AGENT' ? ticket.statusId : undefined;
      },
      { timeout: 20_000 },
    )
    .toBe(statusId);
}

async function openBoard(page: Page): Promise<void> {
  await toggle(page, 'kanban').click();
  await expect(page).toHaveURL(/[?&]layout=kanban(&|$)/);
  await expect(toggle(page, 'kanban')).toHaveAttribute('aria-pressed', 'true');
}

test.describe('the kanban board of the inbox (ADR-0064)', () => {
  test('is a choice next to the table that the address and this browser keep, with a column per status in order and its count', async ({ page }) => {
    const { world, column } = await boardWorld();
    await world.openTicket({ body: 'No puedo iniciar sesión desde ayer', subject: 'Sin acceso' });
    await world.openTicket({ body: 'La factura sale en blanco', subject: 'Factura vacía' });
    await signIn(page, world.agent);
    await expect(toggle(page, 'table')).toHaveAttribute('aria-pressed', 'true'); // the table is the default

    await test.step('the toggle shows the board and writes it in the address', async () => {
      await openBoard(page);
      await expect(page.getByRole('table')).toHaveCount(0);
    });

    await test.step('every status is a column in the order a ticket travels, each active one with its count, the empty ones folded to a strip (ADR-0159 §4)', async () => {
      await expect(columns(page).locator('h2 .column__name')).toHaveText(BOARD_ORDER);
      await expect(column(page, 'Nuevo').locator('[data-part="count"]')).toHaveText(message('inbox.kanban.tickets', { count: 2 }, 2));
      await expect(column(page, 'Nuevo').locator('[data-ticket-id]')).toHaveCount(2);
      await expect(column(page, 'En progreso').locator('[data-part="count"] [aria-hidden="true"]')).toHaveText('0');
      await expect(column(page, 'En progreso').locator('[data-part="toggle"]')).toHaveAttribute('aria-expanded', 'false');
      // Its width travels for a moment when the counts arrive and it folds.
      await expect.poll(async () => (await column(page, 'En progreso').boundingBox())?.width ?? Infinity, { message: 'an empty column leaves its room to the others' }).toBeLessThanOrEqual(48);
    });

    await test.step('a press anywhere on a strip opens it, and folding it gives it back to its count', async () => {
      await column(page, 'En progreso').click({ position: { x: 20, y: 300 } });
      await expect(column(page, 'En progreso').locator('[data-part="toggle"]')).toHaveAttribute('aria-expanded', 'true');
      await expect(column(page, 'En progreso').locator('[data-part="count"]')).toHaveText(message('inbox.kanban.tickets', { count: 0 }, 0));
      await column(page, 'En progreso').locator('[data-part="toggle"]').click();
      await expect(column(page, 'En progreso').locator('[data-part="toggle"]')).toHaveAttribute('aria-expanded', 'false');
    });

    await test.step('the solved and closed columns start collapsed, with no count, and open on demand', async () => {
      for (const name of ['Resuelto', 'Cerrado']) {
        await expect(column(page, name).locator('[data-part="toggle"]')).toHaveAttribute('aria-expanded', 'false');
        await expect(column(page, name).locator('[data-part="count"]')).toHaveCount(0);
      }
      await column(page, 'Resuelto').locator('[data-part="toggle"]').click();
      await expect(column(page, 'Resuelto').locator('[data-part="toggle"]')).toHaveAttribute('aria-expanded', 'true');
      await expect(column(page, 'Resuelto').locator('[data-part="count"]')).toHaveText(message('inbox.kanban.tickets', { count: 0 }, 0));
      await expect(column(page, 'Cerrado').locator('[data-part="toggle"]')).toHaveAttribute('aria-expanded', 'false');
      // Collapsed again it is no longer counted (ADR-0064 §3), so the count it had would go stale: it is gone.
      await column(page, 'Resuelto').locator('[data-part="toggle"]').click();
      await expect(column(page, 'Resuelto').locator('[data-part="toggle"]')).toHaveAttribute('aria-expanded', 'false');
      await expect(column(page, 'Resuelto').locator('[data-part="count"]')).toHaveCount(0);
    });

    await test.step('the board survives a reload, and the inbox opens on it without the address saying so', async () => {
      await page.reload();
      await expect(toggle(page, 'kanban')).toHaveAttribute('aria-pressed', 'true');
      await page.goto('/inbox');
      await expect(toggle(page, 'kanban')).toHaveAttribute('aria-pressed', 'true');
      await expect(columns(page)).toHaveCount(BOARD_ORDER.length);
    });

    await test.step('back to the table, which this browser keeps too', async () => {
      await toggle(page, 'table').click();
      await expect(toggle(page, 'table')).toHaveAttribute('aria-pressed', 'true');
      await expect(page).not.toHaveURL(/layout=kanban/);
      await expect(columns(page)).toHaveCount(0);
    });
  });

  test('moves a card with «Cambiar estado» in its menu and by dragging it, waiting for the API, and says so aloud @critical', async ({ page }) => {
    const { world, column, id } = await boardWorld();
    const first = await world.openTicket({ body: 'No puedo iniciar sesión desde ayer', subject: 'Sin acceso' });
    const second = await world.openTicket({ body: 'No me llega el correo de confirmación', subject: 'Sin correo' });
    await signIn(page, world.agent);
    await openBoard(page);
    await expect(card(column(page, 'Nuevo'), first.id)).toBeVisible();

    await test.step('«Cambiar estado» in the menu of the card offers the destinations of its workflow and moves the card there', async () => {
      await changeStatusFromMenu(card(page, first.id), id('En progreso'));
      await expect(card(column(page, 'En progreso'), first.id)).toBeVisible();
      await expect(card(column(page, 'Nuevo'), first.id)).toHaveCount(0);
      await expect(announcer(page)).toHaveText(message('inbox.kanban.move.moved', { number: first.number, status: 'En progreso' }));
      await statusBecomes(world, first.id, id('En progreso'));
    });

    await test.step('dragging a card highlights only its destinations, and the drop moves it', async () => {
      // A synthetic drag with one data transfer for the whole gesture, as the browser keeps it: deterministic, unlike a mouse drag.
      const transfer = await page.evaluateHandle(() => new DataTransfer());
      await card(page, second.id).dispatchEvent('dragstart', { dataTransfer: transfer });
      await expect(column(page, 'En progreso')).toHaveAttribute('data-drop-target', 'true');
      await expect(column(page, 'Esperando cliente')).toHaveAttribute('data-drop-target', 'false'); // no edge from Nuevo
      await column(page, 'En progreso').dispatchEvent('dragenter', { dataTransfer: transfer });
      await column(page, 'En progreso').dispatchEvent('dragover', { dataTransfer: transfer });
      await column(page, 'En progreso').dispatchEvent('drop', { dataTransfer: transfer });
      await card(page, second.id).dispatchEvent('dragend', { dataTransfer: transfer });
      await expect(card(column(page, 'En progreso'), second.id)).toBeVisible();
      await expect(card(column(page, 'Nuevo'), second.id)).toHaveCount(0);
      await expect(page.locator('section[data-drop-target]')).toHaveCount(0);
      await expect(announcer(page)).toHaveText(message('inbox.kanban.move.moved', { number: second.number, status: 'En progreso' }));
      await expect(column(page, 'En progreso').locator('[data-part="count"]')).toHaveText(message('inbox.kanban.tickets', { count: 2 }, 2));
      await expect(column(page, 'Nuevo').locator('[data-part="count"] [aria-hidden="true"]')).toHaveText('0'); // it lost its last ticket: it folds
      await statusBecomes(world, second.id, id('En progreso'));
    });
  });

  test('keeps a card the API refuses to move where it was and says why, on the card and aloud (golden rule 6)', async ({ page }) => {
    const { world, column, id } = await boardWorld();
    const tomas = await specialistOf(world);
    const ticket = await world.openTicket({ body: 'La factura sale en blanco', subject: 'Factura vacía' });
    await world.asAgent.ticketsTransition(ticket.id, { statusId: id('En progreso') });
    await world.asAgent.ticketEscalationsEscalate(ticket.id, { teamId: tomas.teamId, reason: 'Facturas en blanco', summary: 'El PDF sale vacío' });
    await statusBecomes(world, ticket.id, id('En revisión interna'));
    await world.asAgent.ticketsTransition(ticket.id, { statusId: id('En progreso') }); // taken back by hand while the escalation is still open

    await signIn(page, world.agent);
    await openBoard(page);
    await expect(card(column(page, 'En progreso'), ticket.id)).toBeVisible();
    await changeStatusFromMenu(card(page, ticket.id), id('Resuelto'));

    const error = page.locator(`[data-part="move-error"][data-for="${ticket.id}"]`);
    // ADR-0064 §4: the API names the validator (`reason: NO_OPEN_ESCALATIONS`), so the board says the open escalations, not the general refusal.
    const reason = message('escalations.panel.solvedBlocked');
    await expect(error).toHaveText(reason);
    await expect(announcer(page)).toHaveText(message('inbox.kanban.move.refused', { number: ticket.number, status: 'Resuelto', reason }));
    await expect(card(column(page, 'En progreso'), ticket.id)).toBeVisible();
    await expect(card(page, ticket.id)).not.toHaveAttribute('aria-busy', 'true');
    await statusBecomes(world, ticket.id, id('En progreso'));
  });

  test('walks the cards with the keyboard: j/k inside a column, h/l across the expanded ones, the detail following the column (ADR-0064 §7)', async ({ page }) => {
    const { world, column, id } = await boardWorld();
    await world.openTicket({ body: 'No puedo iniciar sesión desde ayer', subject: 'Sin acceso' });
    await world.openTicket({ body: 'La factura sale en blanco', subject: 'Factura vacía' });
    const working = await world.openTicket({ body: 'No me llega el correo de confirmación', subject: 'Sin correo' });
    await world.asAgent.ticketsTransition(working.id, { statusId: id('En progreso') });
    await signIn(page, world.agent);
    await openBoard(page);
    const fresh = column(page, 'Nuevo').locator('[data-ticket-id]');
    await expect(fresh).toHaveCount(2);
    await expect(card(column(page, 'En progreso'), working.id)).toBeVisible();
    // The order inside a column is the inbox's sort: read it from the board rather than assume it.
    const [first, second] = await fresh.evaluateAll((cards) => cards.map((element) => element.getAttribute('data-ticket-id') ?? ''));
    if (first === undefined || second === undefined) throw new Error('Two cards expected in Nuevo');
    const opened = (ticketId: string) => new RegExp(`/inbox/${ticketId}\\?(.*&)?layout=kanban(&|$)`);

    await test.step('j goes down the column of the open card, focusing it, and stops at its end', async () => {
      await card(page, first).locator('a').first().click();
      await expect(page).toHaveURL(opened(first));
      await page.keyboard.press('j');
      await expect(page).toHaveURL(opened(second));
      await expect(card(page, second).locator('a').first()).toBeFocused();
      await page.keyboard.press('j'); // the last card of Nuevo: no wrap and no jump to another column
      await expect(page).toHaveURL(opened(second));
    });

    await test.step('l goes to the first card of the next expanded column with cards, and h comes back', async () => {
      await page.keyboard.press('l');
      await expect(page).toHaveURL(opened(working.id));
      await expect(card(page, working.id).locator('a').first()).toBeFocused();
      await page.keyboard.press('h');
      await expect(page).toHaveURL(opened(first));
    });

    await test.step('the previous and next of the detail follow the same column', async () => {
      await expect(page.locator('[data-part="previous"]')).toBeDisabled();
      await page.locator('[data-part="next"]').click();
      await expect(page).toHaveURL(opened(second));
      await expect(page.locator('[data-part="next"]')).toBeDisabled(); // the end of Nuevo, which has no more pages
      await page.locator('[data-part="previous"]').click();
      await expect(page).toHaveURL(opened(first));
    });

    await test.step('Escape closes the detail and keeps the board', async () => {
      await page.keyboard.press('Escape');
      await expect(page).toHaveURL(/\/inbox\?(.*&)?layout=kanban(&|$)/);
      await expect(page.locator('[data-part="next"]')).toHaveCount(0);
    });
  });

  test('scrolls in one place: the board sideways, a column down, never the page as well', async ({ page }) => {
    const { world, column } = await boardWorld();
    for (let index = 0; index < 12; index += 1) {
      await world.openTicket({ body: `No puedo iniciar sesión (${index})`, subject: `Sin acceso ${index}` });
    }
    await signIn(page, world.agent);
    await openBoard(page);
    await expect(column(page, 'Nuevo').locator('[data-ticket-id]')).toHaveCount(12);
    // An empty status is a strip, so the board is wider than the window only with its columns open.
    const folded = page.locator('section[data-status-id] [data-part="toggle"][aria-expanded="false"]');
    for (let left = await folded.count(); left > 0; left -= 1) {
      await folded.first().click();
      await expect(folded).toHaveCount(left - 1);
    }

    /** How far each scroller overflows its box, in pixels: what it can scroll. */
    const overflow = () =>
      page.evaluate(() => {
        const of = (element: Element | null) => (element === null ? undefined : { x: element.scrollWidth - element.clientWidth, y: element.scrollHeight - element.clientHeight });
        return {
          page: of(document.scrollingElement),
          main: of(document.querySelector('#main')),
          board: of(document.querySelector('.kanban__columns')),
          column: of(document.querySelector('section[data-status-id] .column__body')),
        };
      });

    for (const viewport of [{ width: 1280, height: 720 }, { width: 390, height: 844 }]) {
      await test.step(`at ${viewport.width}×${viewport.height}`, async () => {
        await page.setViewportSize(viewport);
        // Measured once the new size is laid out: the board takes its height from where the columns start, read by a ResizeObserver on the next frame.
        await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
        // Positioned text for assistive technology inside a column (its count) is clipped by the board, not laid out on the page beyond it.
        const measured = await overflow();
        expect(measured.page).toEqual({ x: 0, y: 0 });
        expect(measured.main?.x).toBe(0);
        expect(measured.board?.x).toBeGreaterThan(0);
        expect(measured.board?.y).toBe(0);
        expect(measured.column?.y).toBeGreaterThan(0);
      });
    }
  });

  test('is not offered on the discarded list, even when the address or this browser ask for it', async ({ page }) => {
    const { world } = await boardWorld();
    await signIn(page, world.agent);
    await openBoard(page); // this browser now prefers the board
    await page.goto('/discarded?layout=kanban');
    await expect(page.getByText(message('inbox.empty.discarded.title'))).toBeVisible(); // the list answered: its table is what shows, with no board
    await expect(page.locator('[data-layout]')).toHaveCount(0);
    await expect(columns(page)).toHaveCount(0);
  });
});
