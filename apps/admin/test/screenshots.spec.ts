import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import type { PublishWorkflowVersionRequest, TasukeClient } from '@tasuke/sdk';
import { platformAdminClient } from './support/admin-api';
import { message } from './support/messages';
import { agent } from './support/ports';
import { seedWorkspace, signIn } from './support/seed';
import type { Workspace } from './support/seed';

/**
 * Pictures for design review, not assertions about behavior: `E2E_SCREENSHOTS=1 corepack pnpm turbo run test:e2e --filter=admin` writes them to apps/admin/.impeccable/review/ (git-ignored).
 * The tickets are real, made through the API from the longest wait to the shortest within each priority, so the order of the inbox is the real triage order; only the clock of what the browser is told is moved, so that the bands show the waiting times of a working day: the API cannot back-date a ticket.
 */
test.skip(process.env.E2E_SCREENSHOTS !== '1', 'screenshots are taken on request (E2E_SCREENSHOTS=1)');
const directory = fileURLToPath(new URL('../.impeccable/review/', import.meta.url));

interface Made {
  readonly id: string;
  readonly number: string;
  readonly minutes: number;
  readonly priority: 'LOW' | 'NORMAL' | 'HIGH' | 'URGENT';
  /** Whether an SLA clock of the ticket still runs: waiting for the customer pauses it and solving stops it (on hold does not pause it in a new product). */
  readonly clockRuns: boolean;
}

const RANK = { URGENT: 0, HIGH: 1, NORMAL: 2, LOW: 3 } as const;

/**
 * The order the triage sort promises (ADR-0058 §4): priority first, then the tickets with a running SLA clock by their nearest due instant, then those with no running clock by the oldest
 * activity. Every ticket here has the same targets, so within a priority the nearest due instant is the longest wait: running before not running, then who has waited longest.
 */
const triageOrder = (made: readonly Made[]): string[] =>
  [...made].sort((a, b) => RANK[a.priority] - RANK[b.priority] || Number(b.clockRuns) - Number(a.clockRuns) || b.minutes - a.minutes).map((ticket) => ticket.id);

async function expectTriageOrder(page: Page, made: readonly Made[]): Promise<void> {
  await expect(page.locator('tbody [data-ticket-id]')).toHaveCount(made.length);
  const shown = await page.locator('tbody [data-ticket-id]').evaluateAll((rows) => rows.map((row) => row.getAttribute('data-ticket-id')));
  expect(shown).toEqual(triageOrder(made));
}

async function realisticInbox(world: Workspace): Promise<Made[]> {
  // Created from the longest wait to the shortest within each priority: the API stamps the time of a ticket itself, so creation order is what the triage sort reads (the browser only moves the clock of what it shows).
  const specs = [
    { body: 'El panel de facturación responde error 500 desde hace una hora y no podemos emitir facturas.', subject: 'Facturación caída', priority: 'URGENT', minutes: 12, topicId: world.topics.billing },
    { body: 'No puedo iniciar sesión desde ayer, me dice que mi cuenta no existe aunque ya la usaba.', priority: 'HIGH', minutes: 47, topicId: world.topics.access },
    { body: 'Quisiera cambiar el contacto de facturación de mi cuenta cuando sea posible, gracias.', priority: 'NORMAL', minutes: 26 * 60, topicId: world.topics.billing },
    { body: '¿Cómo agrego a un nuevo usuario a mi empresa? No encuentro la opción en el menú de configuración.', priority: 'NORMAL', minutes: 5 * 60, topicId: world.topics.access },
    { body: 'Necesito que me envíen de nuevo el certificado de la última obra, el archivo adjunto no abre.', subject: 'Reenvío de certificado', priority: 'NORMAL', minutes: 190, topicId: world.topics.access },
    { body: 'Una sugerencia: sería útil poder exportar el listado de obras a una planilla.', subject: 'Exportar obras a planilla', priority: 'LOW', minutes: 3 * 24 * 60 },
  ] as const;
  const made: Made[] = [];
  for (const spec of specs) {
    const { minutes, ...ticket } = spec;
    made.push({ ...(await world.openTicket(ticket)), minutes, priority: spec.priority, clockRuns: true });
  }
  return made;
}

/**
 * A working inbox is not all NEW: some tickets are in progress, waiting for the customer, on hold or solved, and one is assigned. The moves are real transitions through the API (the first status of each
 * category), so the status seals of the capture show every color of the family, the vermilion 済 included. Returns the tickets with `clockRuns` as the moves leave it: the longer NORMAL wait goes
 * on hold (its clock keeps running) and the shorter one waits for the customer (its clock pauses), so the bands still read from the longest wait to the shortest.
 */
async function mixStatuses(world: Workspace, made: readonly Made[]): Promise<Made[]> {
  const catalog = await world.asAgent.statusesRead(world.productId);
  const first = (category: string): string => catalog.statuses.find((status) => status.category === category && !status.archived)!.id;
  const moves: ReadonlyArray<readonly [number, readonly string[]]> = [
    [1, ['OPEN']],
    [2, ['OPEN', 'ON_HOLD']],
    [3, ['OPEN', 'WAITING_CUSTOMER']],
    [4, ['OPEN', 'SOLVED']],
  ];
  for (const [index, path] of moves) for (const category of path) await world.asAgent.ticketsTransition(made[index]!.id, { statusId: first(category) });
  await world.asAgent.ticketsAssign(made[0]!.id, { agentId: world.agent.id });
  const stopped = new Set(moves.filter(([, path]) => path.includes('WAITING_CUSTOMER') || path.includes('SOLVED')).map(([index]) => index));
  return made.map((ticket, index) => (stopped.has(index) ? { ...ticket, clockRuns: false } : ticket));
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
    const world = await seedWorkspace({ companyName: `Constructora Andes ${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}` }) // company names are unique across the run: every spec tags its own;
    const made = await mixStatuses(world, await realisticInbox(world));
    const urgent = made[0]!;
    await world.asAgent.ticketsAddNote(urgent.id, { body: 'Ya lo vimos con infraestructura: el servicio de facturación no responde desde las 10:40.\nPedir al cliente el número de la última factura emitida antes de escalar.' });
    await ageTickets(page, made);

    await page.setViewportSize({ width: 1440, height: 900 });
    await signIn(page, world.agent);
    await expectTriageOrder(page, made);
    await page.getByRole('row').filter({ hasText: urgent.number }).getByRole('link', { name: urgent.number }).click();
    await expect(page.locator('.note')).toHaveCount(1);
    await expect(page.locator('#ticket-status')).toBeVisible();
    await page.screenshot({ path: `${directory}desktop.png` });

    // ADR-0068: the same ticket widened over the workspace, in two columns; «Reducir» brings the side panel back for the pictures that follow.
    await page.locator('[data-part="expand"]').click();
    await expect(page).toHaveURL(/[?&]full=1/);
    await expect(page.locator('.detail--wide')).toBeVisible();
    await page.screenshot({ path: `${directory}desktop-full.png` });
    await page.locator('[data-part="expand"]').click();
    await expect(page.locator('.detail--wide')).toHaveCount(0);

    // The inbox with the detail closed: one-line rows, the whole width of the list.
    await page.goto('/inbox');
    await expect(page.locator('tbody [data-ticket-id]')).toHaveCount(made.length);
    await page.screenshot({ path: `${directory}inbox-wide.png` });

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

const WIDE = { width: 1440, height: 900 } as const;
const PHONE = { width: 390, height: 844 } as const;

/** Takes the same screen on a desktop and on a phone (the whole page, so what is below the fold is seen too). */
async function both(page: Page, name: string, ready: () => Promise<void>): Promise<void> {
  await page.setViewportSize(WIDE);
  await ready();
  await page.screenshot({ path: `${directory}${name}.png` });
  await page.setViewportSize(PHONE);
  await ready();
  await page.screenshot({ path: `${directory}${name}-mobile.png`, fullPage: true });
}

async function publishNext(admin: TasukeClient, productId: string, from: string, to: string): Promise<number> {
  const catalog = await admin.statusesRead(productId);
  const id = (name: string): string => catalog.statuses.find((status) => status.name === name)!.id;
  const versions = await admin.workflowsList(productId);
  const current = await admin.workflowsRead(productId, String(versions.items[0]!.number));
  const request: PublishWorkflowVersionRequest = {
    basedOnVersion: current.number,
    transitions: [...current.transitions.map((t) => ({ fromStatusId: t.fromStatusId, toStatusId: t.toStatusId, conditions: t.conditions, validators: t.validators })), { fromStatusId: id(from), toStatusId: id(to) }],
  };
  return (await admin.workflowsPublish(productId, request)).number;
}

test.describe('screenshots of the workflow, the companies and the platform', () => {
  test('the workflow: versions, editor, comparison and the conflict of two administrators, on a desktop and on a phone', async ({ page }) => {
    mkdirSync(directory, { recursive: true });
    const world = await seedWorkspace();
    await publishNext(world.asAgent, world.productId, 'Esperando cliente', 'Cerrado');
    await page.setViewportSize(WIDE);
    await signIn(page, world.agent);
    const tab = (name: 'versions' | 'edit' | 'compare') => page.getByRole('tab', { name: message(`config.workflow.tabs.${name}`) });
    const open = async (name: 'versions' | 'edit' | 'compare'): Promise<void> => {
      await page.goto('/product/workflow');
      await expect(page.getByRole('heading', { level: 1, name: message('config.workflow.title') })).toBeVisible();
      await tab(name).click();
    };

    await both(page, 'workflow-versions', async () => {
      await open('versions');
      await expect(page.locator('tr[data-version="2"]')).toBeVisible();
    });

    await both(page, 'workflow-compare', async () => {
      await open('compare');
      await page.getByRole('combobox', { name: message('config.workflow.compare.left') }).selectOption('1');
      await expect(page.locator('tr[data-kind="added"]')).toHaveCount(1);
    });

    await page.setViewportSize(WIDE);
    await open('edit');
    await page.getByRole('button', { name: message('config.workflow.editor.addStepFrom', { status: 'Nuevo' }) }).click();
    const form = page.getByRole('dialog');
    const target = form.getByLabel(message('config.workflow.step.target'));
    await target.selectOption((await target.locator('option', { hasText: /^Resuelto \(/ }).getAttribute('value')) ?? '');
    await page.screenshot({ path: `${directory}workflow-step-dialog.png` });
    await form.getByRole('button', { name: message('config.workflow.step.submitAdd') }).click();
    await expect(page.locator('[data-part="changes"]')).toContainText('1');
    await page.screenshot({ path: `${directory}workflow-edit.png` });
    await page.setViewportSize(PHONE);
    await page.screenshot({ path: `${directory}workflow-edit-mobile.png`, fullPage: true });
    await page.setViewportSize(WIDE);

    await publishNext(world.asAgent, world.productId, 'Nuevo', 'Cerrado');
    await page.locator('[data-part="publish"]').click();
    await expect(page.locator('[data-part="conflict"]')).toBeVisible();
    await page.screenshot({ path: `${directory}workflow-conflict.png` });
    await page.setViewportSize(PHONE);
    await page.screenshot({ path: `${directory}workflow-conflict-mobile.png`, fullPage: true });
  });

  test('the companies, the agents and the API keys of the platform, on a desktop and on a phone', async ({ page }) => {
    mkdirSync(directory, { recursive: true });
    const admin = await platformAdminClient();
    for (const name of ['Constructora Andes', 'Inmobiliaria Sur', 'Ingeniería del Norte']) {
      const { id } = await admin.companiesCreate({ name: `${name} ${Date.now().toString(36).slice(-4)}` });
      await admin.companiesAddDomain(id, { domain: `${name.split(' ')[0]!.toLowerCase()}-${Date.now().toString(36).slice(-5)}.test` });
    }
    const world = await seedWorkspace();
    const { id: other } = await admin.agentsRegister({ displayName: 'Barbara Liskov' });
    await admin.agentsLinkIdentity(other, { provider: agent.provider, subject: `shot-${Date.now().toString(36)}` });
    await admin.agentsGrantRole(other, world.productId, { role: 'SUPERVISOR' });
    await admin.apiKeysCreate({ label: 'Backoffice', productId: world.productId, scopes: ['tickets:create', 'tickets:read'] });
    await page.setViewportSize(WIDE);
    await signIn(page, agent);

    await both(page, 'companies', async () => {
      await page.goto('/companies');
      await expect(page.getByRole('heading', { level: 1, name: message('config.companies.title') })).toBeVisible();
      await expect(page.getByRole('row').nth(1)).toBeVisible();
    });
    await both(page, 'platform-agents', async () => {
      await page.goto('/platform/agents');
      await expect(page.getByRole('row').filter({ hasText: 'Barbara Liskov' }).first()).toBeVisible();
    });
    await page.setViewportSize(WIDE);
    await page.goto('/platform/agents');
    await page.getByRole('button', { name: message('platform.agents.register') }).click();
    await page.getByRole('dialog').getByRole('button', { name: message('platform.agents.emailHelpLabel') }).click();
    await page.screenshot({ path: `${directory}platform-agents-register.png` });
    await page.setViewportSize(PHONE);
    await page.screenshot({ path: `${directory}platform-agents-register-mobile.png` });
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');

    await both(page, 'platform-keys', async () => {
      await page.goto('/platform/api-keys');
      await expect(page.getByRole('row').filter({ hasText: 'Backoffice' }).first()).toBeVisible();
    });

    await page.setViewportSize(WIDE);
    await page.getByRole('button', { name: message('platform.keys.create') }).click();
    await page.getByRole('dialog').getByLabel(message('platform.keys.labelLabel')).fill('Nueva integración');
    await page.getByRole('dialog').getByLabel(message('platform.keys.productLabel')).selectOption({ label: `Producto ${world.prefix}` });
    await page.getByRole('dialog').getByLabel(message('platform.keys.scopeChoice.tickets:create')).check();
    await page.screenshot({ path: `${directory}platform-keys-create.png` });
    await page.getByRole('dialog').getByRole('button', { name: message('platform.keys.createSubmit') }).click();
    await expect(page.getByRole('dialog', { name: message('platform.keys.secret.title') })).toBeVisible();
    await page.screenshot({ path: `${directory}platform-keys-secret.png` });
    await page.setViewportSize(PHONE);
    await page.screenshot({ path: `${directory}platform-keys-secret-mobile.png` });
  });
});

test.describe('screenshots of a discarded ticket and of the narrowest screens', () => {
  test('a discarded ticket: the row with its stamp and the detail with the restore deadline, on a desktop and on a phone', async ({ page }) => {
    mkdirSync(directory, { recursive: true });
    const world = await seedWorkspace({ companyName: `Constructora ${Math.random().toString(36).replace(/[^a-z]/g, '').slice(0, 5)}` });
    const spam = await world.openTicket({ body: 'Gana dinero rápido desde casa, entra a este enlace y recibe tu premio hoy mismo.', subject: 'Premio para usted', priority: 'LOW' });
    await world.openTicket({ body: 'No puedo iniciar sesión desde ayer.', subject: 'Sin acceso' });
    await world.asAgent.ticketsDiscard(spam.id, { reason: 'SPAM' });
    await signIn(page, world.agent);

    await both(page, 'discarded-list', async () => {
      await page.goto('/discarded');
      await expect(page.getByRole('row').filter({ hasText: spam.number }).locator('[data-part="stamp"]')).toBeVisible();
    });
    await both(page, 'discarded-detail', async () => {
      await page.goto(`/discarded/${spam.id}`);
      await expect(page.getByRole('region', { name: message('tickets.detail.label') }).locator('[data-part="deadline"]')).toBeVisible();
    });
  });

  test('the inbox and a ticket at 320 px, the narrowest width the panel promises', async ({ page }) => {
    mkdirSync(directory, { recursive: true });
    const world = await seedWorkspace({ companyName: `Constructora Andes ${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}` });
    const made = await realisticInbox(world);
    await ageTickets(page, made);
    await page.setViewportSize({ width: 320, height: 640 });
    await signIn(page, world.agent);
    await expectTriageOrder(page, made);
    await page.screenshot({ path: `${directory}inbox-320.png`, fullPage: true });
    await page.getByRole('row').filter({ hasText: made[0]!.number }).getByRole('link', { name: made[0]!.number }).click();
    await expect(page.locator('#ticket-status')).toBeVisible();
    await page.screenshot({ path: `${directory}detail-320.png`, fullPage: true });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  });

  test('the page of a company: its domains and the history of its tickets, on a desktop and on a phone', async ({ page }) => {
    mkdirSync(directory, { recursive: true });
    const world = await seedWorkspace({ companyName: `Constructora Andes ${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}` });
    const history = await world.openTicket({ body: 'Necesito que me envíen de nuevo el certificado de la última obra.', subject: 'Reenvío de certificado', priority: 'HIGH' });
    await world.openTicket({ body: 'El panel de facturación responde error 500 desde hace una hora.', subject: 'Facturación caída', priority: 'URGENT' });
    await signIn(page, world.agent);
    await both(page, 'company-detail', async () => {
      await page.goto(`/companies/${world.company}`);
      await expect(page.getByRole('row').filter({ hasText: history.number })).toBeVisible();
    });
  });
});

test.describe('screenshots of the key moments of Tasu', () => {
  test('the login page, the empty inbox, no results and an unreachable list, on a desktop and on a phone', async ({ page }) => {
    mkdirSync(directory, { recursive: true });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/login');
    await expect(page.getByRole('heading', { name: message('auth.login.title') })).toBeVisible();
    await page.waitForFunction(() => [...document.images].every((image) => image.complete));
    await page.screenshot({ path: `${directory}login.png` });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: `${directory}login-mobile.png`, fullPage: true });

    await page.setViewportSize({ width: 1440, height: 900 });
    const world = await seedWorkspace();
    await signIn(page, world.agent);
    await expect(page.getByText(message('inbox.empty.inbox.title'))).toBeVisible();
    await page.waitForFunction(() => [...document.images].every((image) => image.complete));
    await page.screenshot({ path: `${directory}inbox-empty.png` });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: `${directory}inbox-empty-mobile.png`, fullPage: true });

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.route('**/api/tickets?*', (route) => route.abort());
    await page.reload();
    await expect(page.locator('[data-part="tasu"]')).toHaveAttribute('src', '/brand/tasu-fixing.webp');
    await expect.poll(() => page.locator('[data-part="tasu"]').evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth > 0)).toBe(true);
    await page.screenshot({ path: `${directory}inbox-error.png` });
  });

  test('a long company on a phone', async ({ page }) => {
    mkdirSync(directory, { recursive: true });
    const world = await seedWorkspace({ companyName: `Construcciones y Servicios Industriales ${Date.now().toString(36)}` });
    await world.openTicket({ body: 'No puedo iniciar sesión desde ayer.', subject: 'Sin acceso' });
    await page.setViewportSize({ width: 390, height: 844 });
    await signIn(page, world.agent);
    await expect(page.locator('tbody [data-ticket-id]')).toHaveCount(1);
    await page.screenshot({ path: `${directory}inbox-mobile-long-company.png` });
  });
});
