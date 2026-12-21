import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { message } from './support/messages';
import { agentClient, seedWorkspace, signIn } from './support/seed';
import type { Workspace } from './support/seed';
import { specialistOf } from './support/specialist';

const row = (page: Page, number: string) => page.getByRole('row').filter({ hasText: number });
const ALL_DAY = [{ start: '00:00', end: '24:00' }];

/**
 * A product whose clock never closes, a first response of one minute for a normal ticket and of ten hours for a low one: in a minute of real time the API holds one
 * breached ticket and one on time, whatever the day or the hour the suite runs.
 */
async function oneBreachedOneOnTime(): Promise<{ world: Workspace; breached: { id: string; number: string; dueAt: string }; onTime: { id: string; number: string } }> {
  const world = await seedWorkspace();
  const sla = await world.asAgent.productsSla(world.productId);
  await world.asAgent.productsConfigureSla(world.productId, {
    ...sla,
    enabled: true,
    calendar: { ...sla.calendar, weeklySchedule: { MONDAY: ALL_DAY, TUESDAY: ALL_DAY, WEDNESDAY: ALL_DAY, THURSDAY: ALL_DAY, FRIDAY: ALL_DAY, SATURDAY: ALL_DAY, SUNDAY: ALL_DAY }, holidays: [] },
    customerTargets: { ...sla.customerTargets, NORMAL: { ...sla.customerTargets.NORMAL, firstResponseMinutes: 1 }, LOW: { ...sla.customerTargets.LOW, firstResponseMinutes: 600 } },
  });
  const opened = await world.openTicket({ body: 'No podemos entrar al panel desde la mañana', subject: 'Sin acceso al panel' });
  await world.asAgent.ticketsAssign(opened.id, { agentId: world.agent.id }); // the SLA notices go to the assignee (ADR-0058 §5)
  const onTime = await world.openTicket({ body: 'Quisiera cambiar el logo de mi cuenta cuando pueda', subject: 'Cambiar el logo', priority: 'LOW' });
  await expect
    .poll(async () => (await world.asAgent.ticketsList({ productId: world.productId, breached: 'true' })).items.map((item) => item.id), { message: 'the API reads the one-minute ticket as breached', timeout: 120_000, intervals: [5_000] })
    .toEqual([opened.id]);
  const listed = (await world.asAgent.ticketsList({ productId: world.productId, breached: 'true' })).items[0];
  const dueAt = listed?.sla?.firstResponse?.dueAt;
  if (dueAt == null) throw new Error('the breached ticket has no due moment');
  return { world, breached: { ...opened, dueAt }, onTime };
}

/**
 * The SLA in the inbox (ADR-0058 §4), on the real API: the badge of the most urgent clock in each row, and «Vencidos», which keeps only the breached tickets in the address. The
 * browser's clock is fixed after the due moment, so the badge reads the same words on every run.
 */
test.describe('the SLA in the inbox', () => {
  test('a breached ticket wears its badge, and «Vencidos» keeps only the breached ones @critical', async ({ page }) => {
    test.setTimeout(240_000);
    const { world, breached, onTime } = await oneBreachedOneOnTime();
    await page.clock.setFixedTime(new Date(Date.parse(breached.dueAt) + 125 * 60_000));
    await signIn(page, world.agent);

    await test.step('each row says where its SLA stands, in words, with the clock and its due moment as the title', async () => {
      const badge = row(page, breached.number).locator('[data-part="sla-badge"]');
      await expect(badge.locator('[data-part="sla-text"]')).toHaveText(message('tickets.sla.badge.breached', { time: '2 h 5 min' }));
      await expect(badge).toHaveAttribute('title', new RegExp(`^${message('tickets.sla.clock.firstResponse')} · `));
      await expect(row(page, onTime.number).locator('[data-part="sla-text"]')).toHaveText(new RegExp(`^${message('tickets.sla.badge.onTime', { time: '' })}`));
    });

    await test.step('«Vencidos» lives in the address and lists only the breached ticket', async () => {
      const breachedFilter = page.locator('[data-sla="breached"]');
      await breachedFilter.click();
      await expect(page).toHaveURL(/[?&]breached=true(&|$)/);
      await expect(row(page, breached.number)).toBeVisible();
      await expect(row(page, onTime.number)).toHaveCount(0);
      await expect(breachedFilter).toHaveAttribute('aria-pressed', 'true');
      await expect(breachedFilter.locator('[data-part="sla-count"]')).toHaveText('1');
      await page.reload();
      await expect(breachedFilter).toHaveAttribute('aria-pressed', 'true');
      await expect(row(page, onTime.number)).toHaveCount(0);
    });

    await test.step('the open ticket shows the same badge in its header', async () => {
      await row(page, breached.number).locator('[data-part="number"]').click();
      await expect(page.locator('.head__line [data-part="sla-text"]')).toHaveText(message('tickets.sla.badge.breached', { time: '2 h 5 min' }));
    });

    await test.step('the bell names the target the ticket breached (ADR-0058 §5)', async () => {
      await expect
        .poll(async () => (await world.asAgent.myNotificationsList()).items.some((notice) => notice.kind === 'SLA_BREACHED' && notice.ticketId === breached.id), { message: 'the breach notice reached the assignee', timeout: 60_000 })
        .toBe(true);
      await page.reload();
      await page.locator('[data-part="bell"]').click();
      await expect(page.locator('[data-part="notification-text"]').filter({ hasText: message('shell.notifications.slaKind.SLA_BREACHED.FIRST_RESPONSE', { number: breached.number }) })).toHaveCount(1);
      await page.keyboard.press('Escape');
    });

    await test.step('on a 320 px phone the row with its badge reflows without pushing the page sideways', async () => {
      await page.goto('/inbox?breached=true');
      await page.setViewportSize({ width: 320, height: 720 });
      const target = row(page, breached.number);
      await expect(target.locator('[data-part="sla-badge"]')).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'the page does not scroll sideways').toBe(true);
      const [rowBox, badgeBox] = await Promise.all([target.boundingBox(), target.locator('[data-part="sla-badge"]').boundingBox()]);
      expect(rowBox && badgeBox && badgeBox.x + badgeBox.width <= rowBox.x + rowBox.width + 0.5, 'the badge stays inside its row').toBe(true);
    });
  });

  // DESIGN.md, The Tape-Is-Priority Rule: the urgent badges wear the warning and error colors in both themes, a clock beside their words, and take no more room upward than the neutral one.
  test('a badge at risk and a breached one keep their own colors and the height of a calm one, even at their longest on a phone', async ({ page }) => {
    test.setTimeout(240_000);
    const { world, breached, onTime } = await oneBreachedOneOnTime();
    const now = Date.parse(breached.dueAt) + 125 * 60_000;
    await page.clock.setFixedTime(new Date(now));
    // The third state comes from the list's own answer: at risk needs most of a target gone by, and nothing in the wording depends on how long the suite waited for it.
    await page.route(
      (url) => url.pathname === '/api/tickets',
      async (route) => {
        const response = await route.fetch();
        const body = (await response.json()) as { items: { id: string; sla?: { firstResponse: { standing: string; dueAt: string | null } } }[] };
        for (const item of body.items) {
          if (item.id === onTime.id && item.sla) item.sla.firstResponse = { ...item.sla.firstResponse, standing: 'AT_RISK', dueAt: new Date(now + 135 * 60_000).toISOString() };
        }
        await route.fulfill({ response, json: body });
      },
    );
    await signIn(page, world.agent);
    const urgent = row(page, breached.number).locator('[data-part="sla-badge"]');
    const atRisk = row(page, onTime.number).locator('[data-part="sla-badge"]');
    await expect(atRisk.locator('[data-part="sla-text"]')).toHaveText(message('tickets.sla.badge.onTime', { time: '2 h 15 min' })); // the inbox leaves the risk to the ground and the clock (ADR-0159 §3)

    const paint = (badge: typeof urgent) =>
      badge.evaluate((node) => {
        const probe = document.createElement('span');
        node.parentElement?.append(probe);
        const resolve = (name: string): string => {
          probe.style.color = `var(${name})`;
          return getComputedStyle(probe).color;
        };
        const style = getComputedStyle(node);
        const painted = { background: style.backgroundColor, edge: style.borderTopColor, edgeWidth: style.borderTopWidth, ink: style.color };
        const tokens = { warningBg: resolve('--color-warning-bg'), warningLine: resolve('--color-warning-line'), errorBg: resolve('--color-error-bg'), errorLine: resolve('--color-error-line'), ink: resolve('--color-ink') };
        probe.remove();
        return { painted, tokens };
      });

    for (const theme of ['light', 'dark']) {
      await test.step(`in the ${theme} theme each badge paints its own tokens`, async () => {
        await page.evaluate((value) => {
          document.documentElement.dataset.theme = value;
        }, theme);
        const risk = await paint(atRisk);
        expect(risk.painted).toEqual({ background: risk.tokens.warningBg, edge: risk.tokens.warningLine, edgeWidth: '1px', ink: risk.tokens.ink });
        const late = await paint(urgent);
        expect(late.painted).toEqual({ background: late.tokens.errorBg, edge: late.tokens.errorLine, edgeWidth: '2px', ink: late.tokens.ink });
      });
    }
    await page.evaluate(() => {
      document.documentElement.dataset.theme = 'light';
    });

    const heightOf = async (badge: typeof urgent): Promise<number | undefined> => (await badge.boundingBox())?.height;
    // A calm badge is the same element in the neutral tone, without the clock, laid in the same place.
    const calm = await atRisk.evaluate((node) => {
      const probe = node.cloneNode(true) as HTMLElement;
      probe.setAttribute('class', (node.getAttribute('class') ?? '').replace(/sla--\w+/, 'sla--onTime'));
      probe.querySelector('svg')?.remove();
      node.parentElement?.append(probe);
      const { height } = probe.getBoundingClientRect();
      probe.remove();
      return height;
    });
    expect(calm).toBeGreaterThan(0);

    await test.step('the clock and the heavier edge do not make a badge taller than a calm one, nor grow its row', async () => {
      expect(await heightOf(urgent)).toBe(calm);
      expect(await heightOf(atRisk)).toBe(calm);
      const rowHeight = async (): Promise<number | undefined> => (await row(page, onTime.number).boundingBox())?.height;
      const withClock = await rowHeight();
      await atRisk.locator('svg').evaluate((node) => node.remove());
      expect(await rowHeight(), 'the row is as tall as without the clock').toBe(withClock);
      await page.reload();
      await expect(atRisk.locator('svg')).toBeVisible();
    });

    await test.step('on a 320 px phone the longest words and the clock stay inside the badge and the row', async () => {
      await page.setViewportSize({ width: 320, height: 720 });
      await expect(atRisk).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'the page does not scroll sideways').toBe(true);
      for (const [number, badge] of [[onTime.number, atRisk], [breached.number, urgent]] as const) {
        const [rowBox, badgeBox] = await Promise.all([row(page, number).boundingBox(), badge.boundingBox()]);
        expect(rowBox && badgeBox && badgeBox.x + badgeBox.width <= rowBox.x + rowBox.width + 0.5, `the badge of ${number} stays inside its row`).toBe(true);
        expect(await badge.evaluate((node) => node.scrollWidth <= node.clientWidth), `the words of ${number} stay inside the badge`).toBe(true);
      }
    });

    await test.step('in the ticket header the badge keeps the same height', async () => {
      await page.setViewportSize({ width: 1280, height: 800 });
      await row(page, breached.number).locator('[data-part="number"]').click();
      const header = page.locator('.head__line [data-part="sla-badge"]');
      await expect(header).toBeVisible();
      expect(await heightOf(header)).toBe(calm);
    });
  });

  // ADR-0058 §3: on an escalated ticket the agent marks the reply that waits for the customer, and the mark travels through the BFF with the reply.
  test('a reply marked «Esperar respuesta del cliente» on an escalated ticket carries the mark, and goes without it once the API refuses it @critical', async ({ page }) => {
    const world = await seedWorkspace();
    const tomas = await specialistOf(world);
    const ticket = await world.openTicket({ body: 'No puedo exportar las obras', subject: 'Exportar obras' });
    const { escalationId } = await world.asAgent.ticketEscalationsEscalate(ticket.id, { teamId: tomas.teamId, reason: 'Falla la exportación', summary: 'El archivo sale vacío' });
    // The step that closes the escalation behind the agent's back needs the panel to keep its last answer (one escalation open) whatever it reads meanwhile: a re-read of the
    // escalations would take the mark away before the API could refuse it. Until then every read goes to the BFF; from then on the panel gets the answer it last had.
    const escalationsPath = `/api/tickets/${ticket.id}/escalations`;
    const isEscalations = (url: URL): boolean => url.pathname === escalationsPath;
    let lastAnswer: unknown;
    let frozen = false;
    await page.route(isEscalations, async (route) => {
      if (route.request().method() !== 'GET') return route.fallback();
      if (frozen && lastAnswer !== undefined) return route.fulfill({ json: lastAnswer });
      const response = await route.fetch();
      lastAnswer = await response.json();
      return route.fulfill({ response, json: lastAnswer });
    });
    await signIn(page, world.agent);
    await page.goto(`/inbox/${ticket.id}`);
    const openReply = (): Promise<void> => page.locator('[data-part="open-reply"]').click();
    const composer = page.locator('[data-part="reply-composer"]');
    await openReply();
    const mark = composer.getByRole('checkbox', { name: message('tickets.replyComposer.awaitCustomerReply') });
    await expect(mark).toBeVisible();
    await expect(mark).not.toBeChecked();
    await mark.check();
    await composer.getByRole('textbox', { name: message('tickets.replyComposer.heading') }).fill('¿Nos envías el archivo que exportaste?');
    const sent = page.waitForRequest((request) => request.method() === 'POST' && new URL(request.url()).pathname === `/api/tickets/${ticket.id}/replies`);
    await composer.locator('[data-part="send-reply"]').click();
    const request = await sent;
    expect(request.postDataJSON()).toEqual({ body: '¿Nos envías el archivo que exportaste?', awaitCustomerReply: true });
    expect((await request.response())?.ok(), 'the API took the marked reply').toBe(true);
    await expect(page.getByRole('status').filter({ hasText: message('tickets.toast.replyScheduled') })).toBeVisible();
    await expect(composer).toBeHidden(); // a sent reply closes its composer, emptied
    await openReply();
    await expect(mark).not.toBeChecked(); // the next reply starts without it

    await test.step('the escalation closes meanwhile: the API refuses the mark, and the agent sends the same text without it', async () => {
      expect(lastAnswer, 'the panel read the open escalation').toBeDefined();
      frozen = true;
      const specialist = await agentClient(tomas.subject, tomas.email);
      await specialist.escalationsTake(escalationId);
      await specialist.escalationsResolve(escalationId, { resolution: 'Exportación corregida' });
      await mark.check(); // the panel still holds the open escalation it read, whatever it reads now
      await composer.getByRole('textbox', { name: message('tickets.replyComposer.heading') }).fill('Ya quedó corregido');
      const refused = page.waitForResponse((response) => response.request().method() === 'POST' && new URL(response.url()).pathname === `/api/tickets/${ticket.id}/replies`);
      await composer.locator('[data-part="send-reply"]').click();
      expect((await refused).status()).toBe(409);
      await expect(page.getByRole('alert').or(page.getByRole('status')).filter({ hasText: message('errors.REPLY_MARK_NOT_APPLICABLE') })).toBeVisible();
      await mark.uncheck();
      const resent = page.waitForRequest((request) => request.method() === 'POST' && new URL(request.url()).pathname === `/api/tickets/${ticket.id}/replies`);
      await composer.locator('[data-part="send-reply"]').click();
      const again = await resent;
      expect(again.postDataJSON()).toEqual({ body: 'Ya quedó corregido' });
      expect((await again.response())?.ok(), 'the API took the reply without the mark').toBe(true);
      await page.unroute(isEscalations);
    });
  });
});
