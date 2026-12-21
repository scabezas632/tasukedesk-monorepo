import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { message } from './support/messages';
import { seedWorkspace, signIn } from './support/seed';
import type { Workspace } from './support/seed';

const row = (page: Page, number: string) => page.getByRole('row').filter({ hasText: number });
const ALL_DAY = [{ start: '00:00', end: '24:00' }];

const filterOf = (page: Page, id: string) => page.locator(`[data-filter="${id}"]`);

/** Checks the options of one filter of the line (its button opens a group of checkboxes), then closes it with Escape. */
async function pickFilter(page: Page, id: 'assignee' | 'priority' | 'topic', ...options: string[]): Promise<void> {
  const filter = filterOf(page, id);
  await filter.locator('[data-part="filter-trigger"]').click();
  for (const option of options) await filter.getByRole('group').getByRole('checkbox', { name: option, exact: true }).check();
  await page.keyboard.press('Escape');
  await expect(filter.getByRole('group')).toHaveCount(0);
}

/** Opens a custom field from «Más filtros»: its filter shows on the line, open. */
async function addField(page: Page, label: string): Promise<void> {
  await page.locator('[data-part="more-filters"]').click();
  await page.locator('[data-more="fields"]').click();
  await page.locator('[data-more^="field:"]').filter({ hasText: label }).click();
}

/** The SLA of the world's product off: the triage order is then priority and the longest wait (ADR-0058 §4: tickets without a clock keep that order), whatever the hour. */
async function withoutSla(world: Workspace): Promise<void> {
  const sla = await world.asAgent.productsSla(world.productId);
  await world.asAgent.productsConfigureSla(world.productId, { ...sla, enabled: false });
}

/** The SLA of the world's product on with a clock that never closes: every due moment is its creation plus the target, so tickets opened one after the other are due one after the other. */
async function withAllDaySla(world: Workspace): Promise<void> {
  const sla = await world.asAgent.productsSla(world.productId);
  const week = { MONDAY: ALL_DAY, TUESDAY: ALL_DAY, WEDNESDAY: ALL_DAY, THURSDAY: ALL_DAY, FRIDAY: ALL_DAY, SATURDAY: ALL_DAY, SUNDAY: ALL_DAY };
  await world.asAgent.productsConfigureSla(world.productId, { ...sla, enabled: true, calendar: { ...sla.calendar, weeklySchedule: week, holidays: [] } });
}

async function worldWithThreeTickets(): Promise<{ world: Workspace; urgent: { id: string; number: string }; normal: { id: string; number: string }; low: { id: string; number: string } }> {
  const world = await seedWorkspace();
  const low = await world.openTicket({ body: 'Quisiera cambiar el logo de mi cuenta cuando pueda', priority: 'LOW', topicId: world.topics.billing });
  const normal = await world.openTicket({ body: 'No me llega el correo de confirmación desde ayer', topicId: world.topics.access });
  const urgent = await world.openTicket({ body: 'No podemos facturar: el panel responde error 500', subject: 'Facturación caída', priority: 'URGENT', topicId: world.topics.billing });
  return { world, urgent, normal, low };
}

test.describe('the inbox', () => {
  test('shows each ticket with its priority tape, its subject or the start of its first message, and names instead of ids @critical', async ({ page }) => {
    const { world, urgent, normal, low } = await worldWithThreeTickets();
    await signIn(page, world.agent);

    await test.step('the tape leads each row with the priority code', async () => {
      await expect(row(page, urgent.number).locator('[data-part="code"]')).toHaveText(message('tickets.tape.code.URGENT'));
      await expect(row(page, normal.number).locator('[data-part="code"]')).toHaveText(message('tickets.tape.code.NORMAL'));
      await expect(row(page, low.number).locator('[data-part="code"]')).toHaveText(message('tickets.tape.code.LOW'));
    });

    await test.step('a ticket with a subject shows it, one without shows the start of its first message', async () => {
      await expect(row(page, urgent.number).locator('[data-part="subject"]')).toHaveText('Facturación caída');
      await expect(row(page, normal.number).locator('[data-part="subject"]')).toHaveCount(0);
      await expect(row(page, normal.number).locator('[data-part="excerpt"]')).toContainText('No me llega el correo');
    });

    await test.step('the contact and the status are names, and the status has a seal column of its own', async () => {
      await expect(row(page, urgent.number).locator('[data-part="contact"]')).toHaveText('Jane Customer');
      await expect(row(page, urgent.number).locator('[data-part="take"]')).toHaveText(message('inbox.assign.me')); // nobody has it: one press takes it
      await expect(row(page, urgent.number).locator('.row__seal [data-part="status"]')).toHaveText('Nuevo');
      await expect(row(page, urgent.number).locator('.row__seal .seal__kanji')).toHaveText('新');
    });
  });

  // The rows keep their two lines beside a ticket (DESIGN.md, «Rows»): a long company ends in an ellipsis, its whole name in the title, and the subject keeps its share.
  test('keeps the company of the customer on one line, its whole name at hand, in every row while the detail is open beside the list', async ({ page }) => {
    const company = 'Construcciones y Servicios Industriales Acme Limitada';
    const world = await seedWorkspace({ companyName: company });
    const first = await world.openTicket({ body: 'No puedo iniciar sesión desde ayer', subject: 'Sin acceso' });
    const second = await world.openTicket({ body: 'Quisiera cambiar el logo de mi cuenta cuando pueda', subject: 'Cambiar el logo' });
    await page.setViewportSize({ width: 1440, height: 900 });
    await signIn(page, world.agent);
    await row(page, first.number).getByRole('link', { name: first.number }).click();
    await expect(page.getByRole('region', { name: message('tickets.detail.label') }).locator('[data-part="number"]')).toHaveText(first.number);
    for (const ticket of [first, second]) {
      const client = row(page, ticket.number).locator('[data-part="client"]');
      await expect(client.locator('[data-part="company"]')).toHaveText(company);
      await expect(client).toHaveAttribute('title', `${company} · Jane Customer`);
      expect((await client.boundingBox())?.height ?? 0, `${ticket.number}: the company takes one line`).toBeLessThanOrEqual(24);
      expect((await row(page, ticket.number).boundingBox())?.height ?? 0, `${ticket.number}: the row stays two lines high`).toBeLessThanOrEqual(63);
    }
    // the cell of the ticket (the subject over its number and its customer) keeps a readable share of the row
    const subject = await row(page, first.number).locator('.row__summary').boundingBox();
    expect(subject?.width ?? 0).toBeGreaterThan(200);
  });

  // The subject is what the agent scans: with the detail open the list is narrow, and a short subject must still read whole.
  test('does not cut a short subject while the detail is open beside the list', async ({ page }) => {
    const world = await seedWorkspace({ companyName: `Constructora Andes ${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}` }) // company names are unique across the run: every spec tags its own;
    const short = await world.openTicket({ body: 'Necesito que me envíen de nuevo el certificado de la última obra', subject: 'Reenvío de certificado' });
    await world.openTicket({ body: 'Una sugerencia sobre el listado', subject: 'Exportar obras a planilla' });
    await page.setViewportSize({ width: 1440, height: 900 });
    await signIn(page, world.agent);
    await row(page, short.number).getByRole('link', { name: short.number }).click();
    await expect(page.getByRole('region', { name: message('tickets.detail.label') }).locator('[data-part="number"]')).toHaveText(short.number);
    for (const subject of ['Reenvío de certificado', 'Exportar obras a planilla']) {
      const text = page.locator('tbody [data-part="subject"]', { hasText: subject });
      await expect(text).toBeVisible();
      expect(await text.evaluate((element) => element.scrollWidth <= element.clientWidth), `${subject} is not cut`).toBe(true);
    }
  });

  test('says in words, with Tasu searching, that a ticket is not there', async ({ page }) => {
    const world = await seedWorkspace();
    await signIn(page, world.agent);
    await page.goto('/inbox/00000000-0000-4000-8000-000000000000');
    await expect(page.getByText(message('errors.TICKET_NOT_FOUND'))).toBeVisible();
    await expect(page.locator('aside [data-part="tasu"]')).toHaveAttribute('src', '/brand/tasu-searching.webp'); // the detail, not the list beside it
  });

  // On a phone the row is a block of lines: a long company ends in an ellipsis on its own, its whole name at hand, and never pushes the page sideways.
  test('keeps a long company on its line of the row on a phone', async ({ page }) => {
    const company = `Construcciones y Servicios Industriales ${Date.now().toString(36)}`; // company names are unique
    const world = await seedWorkspace({ companyName: company });
    const ticket = await world.openTicket({ body: 'No puedo iniciar sesión desde ayer', subject: 'Sin acceso' });
    await page.setViewportSize({ width: 390, height: 844 });
    await signIn(page, world.agent);
    const client = row(page, ticket.number).locator('[data-part="client"]');
    await expect(client.locator('[data-part="company"]')).toHaveText(company);
    await expect(client).toHaveAttribute('title', `${company} · Jane Customer`);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'the page does not scroll sideways').toBe(true);
    const [line, whole] = [await client.boundingBox(), await row(page, ticket.number).boundingBox()];
    expect(line?.height ?? 0, 'it takes one line').toBeLessThanOrEqual(24);
    expect((line?.x ?? 0) + (line?.width ?? 0), 'it ends inside the row').toBeLessThanOrEqual((whole?.x ?? 0) + (whole?.width ?? 0));
  });

  // ADR-0159 §1: on a phone the filters are a sheet from the bottom of the screen, which says what each one has.
  test('gathers the filters in a sheet only where the line is narrow', async ({ page }) => {
    const world = await seedWorkspace();
    await world.openTicket({ body: 'No puedo iniciar sesión desde ayer', subject: 'Sin acceso' });
    await page.setViewportSize({ width: 1440, height: 900 });
    await signIn(page, world.agent);
    const toggle = page.locator('.filters [data-part="toggle"]');
    await expect(filterOf(page, 'priority')).toBeVisible();
    await expect(toggle, 'the button of the sheet stays away where the filters are on the line').toBeHidden();
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(toggle, 'it is the way to the filters on a phone').toBeVisible();
    await expect(filterOf(page, 'priority')).toBeHidden();
    await toggle.click();
    const sheet = page.getByRole('dialog', { name: message('inbox.filters.toggle') });
    await sheet.locator('[data-row="priority"]').getByRole('button').click();
    await page.getByRole('dialog').getByRole('checkbox', { name: message('tickets.priority.URGENT'), exact: true }).check();
    await page.locator('[data-part="sheet-back"]').click();
    await expect(sheet.locator('[data-row="priority"]')).toContainText(message('tickets.priority.URGENT'));
    await page.locator('[data-part="sheet-show"]').click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(toggle.locator('[data-part="toggle-count"]')).toHaveText('1');
    await expect(page).toHaveURL(/priority=URGENT/);
  });

  // ADR-0159 §2: the inbox opens on the tickets that still ask for something, and a tab is one press away from the others.
  test('opens on «Activos», and its tabs reach the solved tickets, with their counts and in the address @critical', async ({ page }) => {
    const { world, urgent, normal, low } = await worldWithThreeTickets();
    const { statuses } = await world.asAgent.statusesRead(world.productId);
    for (const category of ['OPEN', 'SOLVED']) await world.asAgent.ticketsTransition(low.id, { statusId: statuses.find((status) => status.category === category && !status.archived)!.id });
    await signIn(page, world.agent);
    const tab = (id: string) => page.locator(`[data-tab="${id}"]`);
    await expect(tab('ACTIVE')).toHaveAttribute('aria-pressed', 'true');
    await expect(tab('ACTIVE').locator('[data-part="tab-count"]')).toHaveText('2');
    await expect(row(page, urgent.number)).toBeVisible();
    await expect(row(page, normal.number)).toBeVisible();
    await expect(row(page, low.number)).toHaveCount(0);
    await expect(page).not.toHaveURL(/status=/);

    await tab('SOLVED').click();
    await expect(page).toHaveURL(/[?&]status=SOLVED(&|$)/);
    await expect(row(page, low.number)).toBeVisible();
    await expect(row(page, urgent.number)).toHaveCount(0);

    // An exact number looks in every status: whoever types it knows the ticket, not where it is.
    await tab('ACTIVE').click();
    await page.getByLabel(message('inbox.filters.number')).fill(low.number);
    await page.getByRole('button', { name: message('inbox.filters.search') }).click();
    await expect(row(page, low.number)).toBeVisible();
  });

  test('narrows the list with filters that live in the address, and finds a ticket by its exact number', async ({ page }) => {
    const { world, urgent, normal, low } = await worldWithThreeTickets();
    await signIn(page, world.agent);
    await expect(row(page, low.number)).toBeVisible();

    await test.step('a priority filter leaves only that priority and is written in the address', async () => {
      await pickFilter(page, 'priority', message('tickets.priority.URGENT'));
      await expect(row(page, urgent.number)).toBeVisible();
      await expect(row(page, normal.number)).toHaveCount(0);
      await expect(page).toHaveURL(/priority=URGENT/);
    });

    await test.step('the address alone brings the same list back', async () => {
      await page.reload();
      await expect(row(page, urgent.number)).toBeVisible();
      await expect(row(page, low.number)).toHaveCount(0);
    });

    await test.step('with nothing left to show it says so and offers to clear the filters', async () => {
      await pickFilter(page, 'topic', 'Acceso');
      await expect(page.getByText(message('inbox.noResults.activeTitle'))).toBeVisible();
      await expect(page.locator('[data-part="tasu"]')).toHaveAttribute('src', '/brand/tasu-searching.webp');
      await page.locator('.state').getByRole('button', { name: message('inbox.filters.clear') }).click();
      await expect(row(page, low.number)).toBeVisible();
    });

    // ADR-0042: a topic with its subtopics.
    await test.step('a topic filter can bring its subtopics in, and says so in the address', async () => {
      const onLogin = await world.openTicket({ body: 'No puedo iniciar sesión con mi clave nueva', topicId: world.topics.login });
      await page.getByRole('button', { name: message('inbox.refresh') }).click();
      await pickFilter(page, 'topic', 'Acceso');
      await expect(row(page, normal.number)).toBeVisible();
      await expect(row(page, onLogin.number)).toHaveCount(0);
      await filterOf(page, 'topic').locator('[data-part="filter-trigger"]').click();
      await filterOf(page, 'topic').getByRole('checkbox', { name: message('inbox.filters.subtopics') }).check();
      await page.keyboard.press('Escape');
      await expect(row(page, onLogin.number)).toBeVisible();
      await expect(row(page, normal.number)).toBeVisible();
      await expect(page).toHaveURL(/topicScope=subtree/);
      await page.locator('[data-part="clear"]').click();
      await expect(page).not.toHaveURL(/topicScope/);
    });

    await test.step('an exact number finds one ticket however it is typed', async () => {
      await page.getByLabel(message('inbox.filters.number')).fill(normal.number.toLowerCase().replace('-', ' '));
      await page.getByRole('button', { name: message('inbox.filters.search') }).click();
      await expect(row(page, normal.number)).toBeVisible();
      await expect(row(page, urgent.number)).toHaveCount(0);
    });
  });

  // ADR-0082 §5: a text search lists the matches by relevance, and the text lives in the page only: never in the address or the history.
  test('finds tickets by a word of their subject or first message, without the text in the address @critical', async ({ page }) => {
    const { world, urgent, normal, low } = await worldWithThreeTickets();
    await signIn(page, world.agent);
    await expect(row(page, low.number)).toBeVisible();
    await pickFilter(page, 'priority', message('tickets.priority.LOW'), message('tickets.priority.NORMAL'));
    await expect(page).toHaveURL(/priority=NORMAL&priority=LOW|priority=LOW&priority=NORMAL/);
    const address = page.url();

    await page.getByLabel(message('inbox.filters.number')).fill('logo');
    await page.getByRole('button', { name: message('inbox.filters.search') }).click();
    await expect(row(page, low.number)).toBeVisible();
    await expect(row(page, normal.number)).toHaveCount(0);
    await expect(row(page, urgent.number)).toHaveCount(0);
    expect(page.url()).toBe(address);
    expect(page.url()).not.toContain('logo');

    await page.locator('[data-part="search-clear"]').click();
    await expect(row(page, normal.number)).toBeVisible();
    await expect(row(page, low.number)).toBeVisible();
  });

  test('combines several values of a filter: two priorities list the tickets of either, and the address keeps both @critical', async ({ page }) => {
    const { world, urgent, normal, low } = await worldWithThreeTickets();
    await signIn(page, world.agent);
    await expect(row(page, normal.number)).toBeVisible();

    await test.step('urgent and low leave out the normal ticket', async () => {
      await pickFilter(page, 'priority', message('tickets.priority.URGENT'), message('tickets.priority.LOW'));
      await expect(row(page, urgent.number)).toBeVisible();
      await expect(row(page, low.number)).toBeVisible();
      await expect(row(page, normal.number)).toHaveCount(0);
      await expect(page).toHaveURL(/priority=URGENT&priority=LOW/);
      await expect(filterOf(page, 'priority').locator('[data-part="filter-said"]')).toHaveText(`${message('inbox.filters.priority')}: ${message('tickets.priority.URGENT')}, ${message('tickets.priority.LOW')}`);
    });

    await test.step('the address alone brings both back, its list takes one value off, and the × takes the filter off', async () => {
      await page.reload();
      await expect(row(page, low.number)).toBeVisible();
      await expect(row(page, normal.number)).toHaveCount(0);
      await filterOf(page, 'priority').locator('[data-part="filter-trigger"]').click();
      await filterOf(page, 'priority').getByRole('checkbox', { name: message('tickets.priority.LOW'), exact: true }).uncheck();
      await page.keyboard.press('Escape');
      await expect(row(page, low.number)).toHaveCount(0);
      await expect(row(page, urgent.number)).toBeVisible();
      await expect(page).not.toHaveURL(/priority=LOW/);
      await filterOf(page, 'priority').getByRole('button', { name: message('inbox.filters.remove', { filter: `${message('inbox.filters.priority')}: ${message('tickets.priority.URGENT')}` }) }).click();
      await expect(row(page, normal.number)).toBeVisible();
      await expect(page).not.toHaveURL(/priority=/);
    });
  });

  // The inbox opens by triage (user decision, 2026-10-08): by priority and, within each priority, the ticket that has waited longest first, for tickets without an SLA clock. The product's
  // SLA is off, so the order does not depend on the hour the suite runs (with it on, the business hours decide whether two due moments tie).
  test('opens by triage: an urgent ticket created first leads a newer low one, and within a priority the ticket that has waited longest comes first @critical', async ({ page }) => {
    const world = await seedWorkspace();
    await withoutSla(world);
    const urgent = await world.openTicket({ body: 'No podemos facturar: error 500 en el panel', priority: 'URGENT' });
    const waiting = await world.openTicket({ body: 'Pregunta normal que lleva esperando', subject: 'Espera más' });
    const recent = await world.openTicket({ body: 'Pregunta normal más reciente', subject: 'Espera menos' });
    const low = await world.openTicket({ body: 'Un cambio sin prisa', priority: 'LOW' });
    await signIn(page, world.agent);
    const numbers = page.locator('tbody [data-ticket-id] [data-part="number"]');
    await expect(numbers).toHaveText([urgent.number, waiting.number, recent.number, low.number]);

    await test.step('the select says what the list orders by, and the address stays clean while it is the default', async () => {
      await expect(page.getByLabel(message('inbox.filters.sort'), { exact: true })).toHaveValue('triage');
      await expect(page.getByLabel(message('inbox.filters.sort'), { exact: true }).locator('option:checked')).toHaveText(message('common.order.option', { column: message('inbox.table.priority'), order: message('common.order.urgent') }));
      await expect(page).not.toHaveURL(/sort=/);
    });

    await test.step('an answer sends the ticket behind the one that keeps waiting', async () => {
      await world.asAgent.ticketsAddNote(waiting.id, { body: 'Pedí los logs al cliente' });
      await page.getByRole('button', { name: message('inbox.refresh') }).click();
      await expect(numbers).toHaveText([urgent.number, recent.number, waiting.number, low.number]);
    });

    await test.step('another order is one choice away, and the priority column goes back to triage', async () => {
      await page.getByLabel(message('inbox.filters.sort'), { exact: true }).selectOption('newest');
      await expect(page).toHaveURL(/sort=newest/);
      await expect(numbers).toHaveText([low.number, recent.number, waiting.number, urgent.number]);
      await page.getByRole('columnheader', { name: message('inbox.table.priority') }).getByRole('button').click();
      await expect(page).not.toHaveURL(/sort=/);
      await expect(numbers).toHaveText([urgent.number, recent.number, waiting.number, low.number]);
    });
  });

  // ADR-0058 §4: with the SLA on, triage is priority and, within it, the nearest due moment; an internal note does not move a clock, so it does not reorder the list as a wait would.
  test('opens by triage with the SLA on: within a priority the ticket due first comes first, and a note does not move it @critical', async ({ page }) => {
    const world = await seedWorkspace();
    await withAllDaySla(world);
    const urgent = await world.openTicket({ body: 'No podemos facturar: error 500 en el panel', priority: 'URGENT' });
    const dueFirst = await world.openTicket({ body: 'Pregunta normal que vence antes', subject: 'Vence antes' });
    const dueLater = await world.openTicket({ body: 'Pregunta normal que vence después', subject: 'Vence después' });
    const low = await world.openTicket({ body: 'Un cambio sin prisa', priority: 'LOW' });
    const dueOf = async (id: string): Promise<number> => {
      const ticket = await world.asAgent.ticketsGet(id);
      const dueAt = ticket.viewer === 'AGENT' ? ticket.sla?.firstResponse?.dueAt : undefined;
      if (dueAt == null) throw new Error('a ticket of a product with its SLA on has a due moment');
      return Date.parse(dueAt);
    };
    expect(await dueOf(dueFirst.id), 'the ticket opened first is due first').toBeLessThan(await dueOf(dueLater.id));
    await world.asAgent.ticketsAddNote(dueFirst.id, { body: 'Pedí los logs al cliente' }); // a later activity: by wait alone it would go behind
    await signIn(page, world.agent);
    const numbers = page.locator('tbody [data-ticket-id] [data-part="number"]');
    await expect(numbers).toHaveText([urgent.number, dueFirst.number, dueLater.number, low.number]);
    await expect(page).not.toHaveURL(/sort=/);
  });

  // ADR-0161 §5: the head of a column orders by it, then turns it around, then gives the list its own order back.
  test('turns the priority around, and orders by the subject from the head of its column, a ticket without one last both ways', async ({ page }) => {
    const { world, urgent, normal, low } = await worldWithThreeTickets();
    const billing = await world.openTicket({ body: 'Consulta por una boleta', subject: 'álbum de fotos', topicId: world.topics.billing });
    await signIn(page, world.agent);
    const numbers = page.locator('tbody [data-ticket-id] [data-part="number"]');
    const head = (key: string) => page.getByRole('columnheader', { name: message(key) });
    await expect(numbers.first()).toHaveText(urgent.number);

    await page.getByLabel(message('inbox.filters.sort'), { exact: true }).selectOption('priority-desc');
    await expect(page).toHaveURL(/sort=priority-desc/);
    await expect(numbers.first()).toHaveText(low.number);
    await expect(numbers.last()).toHaveText(urgent.number);
    await expect(head('inbox.table.priority')).toHaveAttribute('aria-sort', 'descending');

    await head('inbox.table.summary').getByRole('button').click();
    await expect(page).toHaveURL(/sort=subject$/);
    await expect(numbers).toHaveText([billing.number, urgent.number, normal.number, low.number]); // «álbum» before «Facturación»; the two without a subject by triage
    await head('inbox.table.summary').getByRole('button').click();
    await expect(page).toHaveURL(/sort=subject-desc$/);
    await expect(numbers).toHaveText([urgent.number, billing.number, normal.number, low.number]);
    await head('inbox.table.summary').getByRole('button').click();
    await expect(page).not.toHaveURL(/sort=/);
    await expect(numbers.first()).toHaveText(urgent.number);
  });

  test('moves through the tickets with j and k, and stops at the ends', async ({ page }) => {
    const { world } = await worldWithThreeTickets();
    await signIn(page, world.agent);
    const rows = page.locator('tbody [data-ticket-id]');
    await expect(rows).toHaveCount(3);

    await page.keyboard.press('j');
    await expect(rows.nth(0)).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('j');
    await expect(rows.nth(1)).toHaveAttribute('aria-selected', 'true');
    await expect(rows.nth(0)).toHaveAttribute('aria-selected', 'false');
    await page.keyboard.press('k');
    await expect(rows.nth(0)).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('k');
    await expect(rows.nth(0)).toHaveAttribute('aria-selected', 'true');
  });

  test('says there is nothing to attend when the product has no tickets', async ({ page }) => {
    const world = await seedWorkspace();
    await signIn(page, world.agent);
    await expect(page.getByText(message('inbox.empty.inbox.title'))).toBeVisible();
    const tasu = page.locator('[data-part="tasu"]');
    await expect(tasu, 'Tasu celebrates the empty inbox').toHaveAttribute('src', '/brand/tasu-inbox-zero.webp');
    await expect.poll(() => tasu.evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth > 0), { message: 'the art loads' }).toBe(true);
  });

  test('keeps the discarded tickets in their own view, with the stamp @critical', async ({ page }) => {
    const { world, urgent } = await worldWithThreeTickets();
    await world.asAgent.ticketsDiscard(urgent.id, { reason: 'SPAM' });
    await signIn(page, world.agent);
    await expect(row(page, urgent.number)).toHaveCount(0);
    await page.getByRole('link', { name: message('shell.queue.discarded') }).click();
    await expect(row(page, urgent.number)).toBeVisible();
    await expect(row(page, urgent.number).locator('[data-part="stamp"]')).toHaveText(message('tickets.discard.stamp'));
    const deadline = row(page, urgent.number).locator('[data-part="deadline"]');
    await expect(deadline).toContainText(/^hasta /);
    await expect(deadline).toHaveAttribute('title', /Se puede restaurar hasta el/);
  });

  test('refreshes by itself every 30 seconds while the tab is visible, keeping the selection', async ({ page }) => {
    const { world } = await worldWithThreeTickets();
    await page.clock.install();
    await signIn(page, world.agent);
    const rows = page.locator('tbody [data-ticket-id]');
    await expect(rows).toHaveCount(3);
    await page.keyboard.press('j');
    await expect(rows.nth(0)).toHaveAttribute('aria-selected', 'true');
    const selectedId = await rows.nth(0).getAttribute('data-ticket-id');
    expect(selectedId).not.toBeNull();

    const fresh = await world.openTicket({ body: 'Un ticket que llega mientras se mira la bandeja' });
    await page.clock.fastForward(31_000);
    await expect(row(page, fresh.number)).toBeVisible();
    // By triage the new ticket (NORMAL, the latest activity) takes its place behind the ones that wait longer: the selection stays on the ticket that was selected, and the new one is not selected.
    await expect(page.locator('tbody [data-ticket-id][aria-selected="true"]')).toHaveCount(1);
    await expect(page.locator(`tbody [data-ticket-id="${selectedId ?? ''}"]`)).toHaveAttribute('aria-selected', 'true');
    await expect(row(page, fresh.number)).toHaveAttribute('aria-selected', 'false');
    await expect(rows.nth(2).locator('[data-part="number"]')).toHaveText(fresh.number); // urgent, normal, the new normal, low
  });
});

// ADR-0118 §10, Q9: the filter by custom field value (a field, then its value by type) and a column per chosen field, kept in the address.
test.describe('the custom fields in the inbox', () => {
  test('filters by the value of a field and shows the chosen field as a column', async ({ page }) => {
    const world = await seedWorkspace();
    const platform = await world.asAgent.customFieldsAdd(world.productId, { key: 'platform', label: 'Plataforma', type: 'SELECT', options: [{ value: 'web', label: 'Web' }, { value: 'app', label: 'App móvil' }] });
    const seats = await world.asAgent.customFieldsAdd(world.productId, { key: 'seats', label: 'Puestos', type: 'NUMBER' });
    const app = await world.openTicket({ body: 'La aplicación se cierra al abrir el informe' });
    const web = await world.openTicket({ body: 'El panel web no carga los reportes' });
    await world.asAgent.ticketsChangeCustomFields(app.id, { values: { platform: 'app', seats: 40 } });
    await world.asAgent.ticketsChangeCustomFields(web.id, { values: { platform: 'web', seats: 5 } });
    await signIn(page, world.agent);
    await expect(row(page, web.number)).toBeVisible();

    await test.step('a SELECT «is» one option', async () => {
      await addField(page, 'Plataforma');
      await page.getByRole('radiogroup', { name: 'Plataforma' }).getByRole('radio', { name: 'App móvil', exact: true }).click(); // one choice closes the list
      await expect(row(page, app.number)).toBeVisible();
      await expect(row(page, web.number)).toHaveCount(0);
      await expect(filterOf(page, `field:${platform.id}`).locator('[data-part="filter-said"]')).toHaveText('Plataforma: App móvil');
      await expect(page).toHaveURL(/field=/);
    });

    await test.step('a NUMBER range, every clause applies', async () => {
      await addField(page, 'Puestos');
      await page.locator('[data-part="bound-to"]').fill('10');
      await page.locator('[data-part="bound-to"]').press('Enter');
      await page.keyboard.press('Escape');
      await expect(filterOf(page, `field:${seats.id}`).locator('[data-part="filter-said"]')).toContainText('Puestos');
      await expect(row(page, app.number)).toHaveCount(0);
      await filterOf(page, `field:${platform.id}`).locator('[data-part="filter-clear"]').click();
      await expect(row(page, web.number)).toBeVisible();
    });

    await test.step('a column per chosen field, kept when the filters are cleared', async () => {
      await page.locator('[data-part="view-menu"]').click();
      await page.getByRole('group', { name: message('inbox.view.columns') }).getByRole('checkbox', { name: 'Plataforma', exact: true }).check();
      await page.keyboard.press('Escape');
      await page.locator('[data-part="clear"]').click();
      await expect(page.getByRole('columnheader', { name: 'Plataforma' })).toBeVisible();
      await expect(row(page, app.number).locator('[data-part="field-value"]')).toHaveText('App móvil');
      await expect(row(page, web.number).locator('[data-part="field-value"]')).toHaveText('Web');
    });
  });
});
