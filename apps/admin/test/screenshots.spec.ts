import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { seedWorkspace, signIn } from './support/seed';
import type { Workspace } from './support/seed';

/**
 * Pictures for design review, not assertions about behavior: `E2E_SCREENSHOTS=1 corepack pnpm turbo run test:e2e --filter=admin` writes them to apps/admin/.impeccable/review/ (git-ignored).
 * The tickets are real, made through the API; only the clock of what the browser is told is moved, so that the bands show the waiting times of a working day: the API cannot back-date a ticket.
 */
test.skip(process.env.E2E_SCREENSHOTS === undefined, 'screenshots are taken on request (E2E_SCREENSHOTS=1)');
const directory = fileURLToPath(new URL('../.impeccable/review/', import.meta.url));

interface Made {
  readonly id: string;
  readonly number: string;
  readonly minutes: number;
}

async function realisticInbox(world: Workspace): Promise<Made[]> {
  const specs = [
    { body: 'El panel de facturación responde error 500 desde hace una hora y no podemos emitir facturas.', subject: 'Facturación caída', priority: 'URGENT', minutes: 12, topicId: world.topics.billing },
    { body: 'No puedo iniciar sesión desde ayer, me dice que mi cuenta no existe aunque ya la usaba.', priority: 'HIGH', minutes: 47, topicId: world.topics.access },
    { body: 'Necesito que me envíen de nuevo el certificado de la última obra, el archivo adjunto no abre.', subject: 'Reenvío de certificado', priority: 'NORMAL', minutes: 190, topicId: world.topics.access },
    { body: '¿Cómo agrego a un nuevo usuario a mi empresa? No encuentro la opción en el menú de configuración.', priority: 'NORMAL', minutes: 5 * 60, topicId: world.topics.access },
    { body: 'Quisiera cambiar el contacto de facturación de mi cuenta cuando sea posible, gracias.', priority: 'NORMAL', minutes: 26 * 60, topicId: world.topics.billing },
    { body: 'Una sugerencia: sería útil poder exportar el listado de obras a una planilla.', subject: 'Exportar obras a planilla', priority: 'LOW', minutes: 3 * 24 * 60 },
  ] as const;
  const made: Made[] = [];
  for (const spec of specs) {
    const { minutes, ...ticket } = spec;
    made.push({ ...(await world.openTicket(ticket)), minutes });
  }
  return made;
}

/** Tells the browser the tickets are as old as a working day makes them. */
async function ageTickets(page: Page, made: readonly Made[]): Promise<void> {
  const age = (ticket: Record<string, unknown>): void => {
    const found = made.find((candidate) => candidate.id === ticket.id);
    if (found === undefined) return;
    const at = (minutesAgo: number): string => new Date(Date.now() - minutesAgo * 60_000).toISOString();
    ticket.lastMessageAt = at(found.minutes);
    ticket.createdAt = at(found.minutes);
    const messages = ticket.messages as { createdAt: string; visibility: string }[] | undefined;
    messages?.forEach((message, index) => (message.createdAt = at(Math.max(1, found.minutes - index * 4))));
  };
  await page.route(/\/api\/tickets(\?.*)?$/, async (route) => {
    const response = await route.fetch();
    const body = (await response.json()) as { items: Record<string, unknown>[] };
    body.items.forEach(age);
    await route.fulfill({ response, json: body });
  });
  await page.route(/\/api\/tickets\/[0-9a-f-]+$/, async (route) => {
    const response = await route.fetch();
    const body = (await response.json()) as Record<string, unknown>;
    age(body);
    await route.fulfill({ response, json: body });
  });
}

test.describe('screenshots for design review', () => {
  test('the inbox with a ticket open on a desktop, and on a phone', async ({ page }) => {
    mkdirSync(directory, { recursive: true });
    const world = await seedWorkspace({ companyName: 'Constructora Andes' });
    const made = await realisticInbox(world);
    const urgent = made[0]!;
    await world.asAgent.ticketsAddNote(urgent.id, { body: 'Ya lo vimos con infraestructura: el servicio de facturación no responde desde las 10:40.\nPedir al cliente el número de la última factura emitida antes de escalar.' });
    await ageTickets(page, made);

    await page.setViewportSize({ width: 1440, height: 900 });
    await signIn(page, world.agent);
    await expect(page.locator('tbody [data-ticket-id]')).toHaveCount(made.length);
    await page.getByRole('row').filter({ hasText: urgent.number }).getByRole('link', { name: urgent.number }).click();
    await expect(page.locator('.note')).toHaveCount(1);
    await expect(page.locator('[data-part="move"]').first()).toBeVisible();
    await page.screenshot({ path: `${directory}desktop.png` });

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/inbox');
    await expect(page.locator('tbody [data-ticket-id]')).toHaveCount(made.length);
    await page.screenshot({ path: `${directory}mobile.png` });

    await page.getByRole('row').filter({ hasText: urgent.number }).getByRole('link', { name: urgent.number }).click();
    await expect(page.locator('.note')).toHaveCount(1);
    await page.screenshot({ path: `${directory}mobile-detail.png` });
    await page.screenshot({ path: `${directory}mobile-detail-full.png`, fullPage: true });
  });

  test('the configuration screens on a desktop, and the teams on a phone', async ({ page }) => {
    mkdirSync(directory, { recursive: true });
    const world = await seedWorkspace();
    await page.setViewportSize({ width: 1440, height: 900 });
    await signIn(page, world.agent);
    for (const screen of ['teams', 'statuses', 'topics', 'identity']) {
      await page.goto(`/product/${screen}`);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      await expect(page.getByText('Cargando la configuración…')).toHaveCount(0);
      await page.screenshot({ path: `${directory}config-${screen}.png` });
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/product/teams');
    await expect(page.getByRole('row').filter({ hasText: 'Mesa de ayuda' })).toBeVisible();
    await page.screenshot({ path: `${directory}config-teams-mobile.png`, fullPage: true });
  });
});
