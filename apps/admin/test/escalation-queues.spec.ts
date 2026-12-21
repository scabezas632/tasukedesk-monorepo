import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { message } from './support/messages';
import { agentClient, seedWorkspace, signIn } from './support/seed';
import { specialistOf } from './support/specialist';

const ALL_DAY = [{ start: '00:00', end: '24:00' }];
const REM = 16;

interface Listed {
  readonly items: Array<{ sla: unknown; ticketIds: string[] }>;
  readonly tickets: Record<string, { number: string }>;
}

/**
 * The real rows with the differences that used to move a subject: the first has the longest badge, the second has none, the third has a long number and a second ticket («+1»).
 */
async function varyRows(page: Page): Promise<void> {
  await page.route(/\/api\/(me\/)?escalations(\?|$)/, async (route) => {
    // A page that navigates away disposes the response of a read in flight, and nobody is waiting for that read any more.
    try {
      const response = await route.fetch();
      const body = (await response.json()) as Listed;
      const [first, second, third] = body.items;
      const dueIn = new Date(Date.now() + (23 * 60 + 29) * 60_000 + 30_000).toISOString();
      if (first !== undefined) first.sla = { take: { state: 'RUNNING', standing: 'AT_RISK', dueAt: dueIn }, resolve: { state: 'RUNNING', standing: 'ON_TIME', dueAt: new Date(Date.now() + 90 * 3_600_000).toISOString() } };
      if (second !== undefined) second.sla = null;
      if (third !== undefined) {
        const [ticketId] = third.ticketIds;
        const ticket = ticketId === undefined ? undefined : body.tickets[ticketId];
        if (ticket !== undefined) ticket.number = 'ACME-1234';
        third.ticketIds = [...third.ticketIds, 'another-ticket'];
      }
      await route.fulfill({ response, json: body });
    } catch {
      await route.abort().catch(() => undefined);
    }
  });
}

/** What a list measures on screen, read in one go. */
const measureList = (page: Page, part: string) =>
  page.locator(`[data-part="${part}"] table`).evaluate((table) => {
    const rows = [...table.querySelectorAll<HTMLElement>('tbody tr')];
    const sheet = table.closest('.queue-sheet')?.getBoundingClientRect();
    return {
      subjects: rows.map((row) => Math.round((row.querySelector('[data-part="subject"]')?.getBoundingClientRect().left ?? -1) * 10) / 10),
      firstRowTop: Math.round(rows[0]?.getBoundingClientRect().top ?? -1),
      badgeCells: rows.flatMap((row) => {
        const badge = row.querySelector('[data-part="sla-badge"]');
        return badge === null ? [] : [badge.closest('td')?.className ?? 'none'];
      }),
      sheet: { left: Math.round(sheet?.left ?? -1), right: Math.round(sheet?.right ?? -1) },
      /** What is left to a subject between where it starts and the padding of its cell. */
      subjectRoom: Math.round(
        Math.min(
          ...rows.map((row) => {
            const cell = row.querySelector('.row__summary');
            const subject = row.querySelector('[data-part="subject"]');
            return cell === null || subject === null ? -1 : cell.getBoundingClientRect().right - parseFloat(getComputedStyle(cell).paddingRight) - subject.getBoundingClientRect().left;
          }),
        ),
      ),
      /** Badges that leave their cell. */
      badgesOut: rows.flatMap((row) => {
        const badge = row.querySelector('[data-part="sla-badge"]')?.getBoundingClientRect();
        const cell = row.querySelector('.row__clock');
        if (badge === undefined || cell === null) return [];
        return badge.right > cell.getBoundingClientRect().right - parseFloat(getComputedStyle(cell).paddingRight) + 0.5 ? [Math.round(badge.width)] : [];
      }),
      /** How far each column of the head starts from the cells under it; the state leaves the head of its own when it goes under the clock. */
      headsOff: ['tape', 'summary', 'clock', 'team', 'assignee'].flatMap((column) => {
        const [head, cell] = [table.querySelector(`thead .col-${column}`), rows[0]?.querySelector(`.row__${column}`)].map((element) => element?.getBoundingClientRect());
        return head === undefined || cell === undefined || Math.abs(head.left - cell.left) <= 1 ? [] : [column];
      }),
    };
  });

/** The boxes of a row, to see that nothing lies on anything else, nothing leaves the row and no word that has to be whole is cut. */
const measureBlocks = (page: Page, part: string) =>
  page.locator(`[data-part="${part}"] table`).evaluate((table) =>
    [...table.querySelectorAll<HTMLElement>('tbody tr')].map((row) => {
      const box = row.getBoundingClientRect();
      const parts = [...row.querySelectorAll<HTMLElement>('.tape, [data-part="number"], [data-part="sla-badge"], [data-part="escalation-state"], [data-part="team"], [data-part="take"], .row__menu button')];
      const seen = parts.map((element) => ({ name: element.dataset.part ?? element.className, rect: element.getBoundingClientRect() })).filter(({ rect }) => rect.width > 1 && rect.height > 1);
      return {
        overlaps: seen.flatMap((one, index) =>
          seen.slice(index + 1).flatMap((other) => (one.rect.left < other.rect.right - 0.5 && other.rect.left < one.rect.right - 0.5 && one.rect.top < other.rect.bottom - 0.5 && other.rect.top < one.rect.bottom - 0.5 ? [`${one.name} on ${other.name}`] : [])),
        ),
        outside: seen.filter(({ rect }) => rect.right > box.right + 0.5 || rect.left < box.left - 0.5).map(({ name }) => name),
        cut: [...row.querySelectorAll<HTMLElement>('[data-part="sla-text"], [data-part="escalation-state"], [data-part="take"] .assignee__name')].filter((element) => element.clientWidth > 1 && element.scrollWidth > element.clientWidth).map((element) => element.textContent.trim()),
      };
    }),
  );

const sideways = (page: Page): Promise<number> => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

async function escalatedWorld() {
  const world = await seedWorkspace();
  const tomas = await specialistOf(world);
  await world.asAgent.teamsAddMember(tomas.teamId, { agentId: world.agent.id });
  const sla = await world.asAgent.productsSla(world.productId);
  await world.asAgent.productsConfigureSla(world.productId, {
    ...sla,
    enabled: true,
    calendar: { ...sla.calendar, weeklySchedule: { MONDAY: ALL_DAY, TUESDAY: ALL_DAY, WEDNESDAY: ALL_DAY, THURSDAY: ALL_DAY, FRIDAY: ALL_DAY, SATURDAY: ALL_DAY, SUNDAY: ALL_DAY }, holidays: [] },
    levelTargets: [],
  });
  const numbers: string[] = [];
  const escalationIds: string[] = [];
  for (const subject of ['Exportar obras', 'Informe nuevo', 'Un asunto bastante largo para ver cómo se acomoda en la fila de la cola']) {
    const ticket = await world.openTicket({ body: 'No puedo exportar las obras', subject });
    await world.asAgent.ticketsAssign(ticket.id, { agentId: world.agent.id });
    const { escalationId } = await world.asAgent.ticketEscalationsEscalate(ticket.id, { teamId: tomas.teamId, reason: 'Falla', summary: 'Sale vacío' });
    numbers.push(ticket.number);
    escalationIds.push(escalationId);
  }
  return { world, tomas, numbers, escalationIds };
}

test.describe('the escalation queues as work views', () => {
  test.describe.configure({ timeout: 300_000 });

  test('at 1440x900 each queue has the look of the inbox: a head of one row, the filters, the tabs on the sheet and a column for the SLA', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const { world, tomas } = await escalatedWorld();
    await varyRows(page);
    await signIn(page, world.agent);

    for (const [path, part] of [[`/escalations?teamId=${tomas.teamId}`, 'escalation-queue'], ['/my-escalations', 'my-escalations']] as const) {
      await test.step(path, async () => {
        await page.goto(path);
        await expect(page.locator(`[data-part="${part}"] tbody tr`)).toHaveCount(3);
        const seen = await measureList(page, part);
        expect.soft(new Set(seen.subjects).size, `every subject starts at one x: ${seen.subjects.join(', ')}`).toBe(1);
        expect.soft(seen.firstRowTop, 'the first row is high on the page').toBeLessThan(230);
        expect.soft(seen.badgeCells, 'the two badges are in the column of the SLA').toEqual(['row__clock', 'row__clock']);
        expect.soft(seen.headsOff, 'each head is over its cells').toEqual([]);
        expect.soft(seen.sheet, 'the sheet takes the work area, as the inbox').toEqual({ left: 212, right: 1428 });
        const title = await page.locator('h1').boundingBox();
        const order = await page.locator('[data-part="queue-tools"] #filter-sort').boundingBox();
        expect.soft(title && order && order.x > title.x + title.width && order.y < title.y + title.height && title.y < order.y + order.height, 'the title and how the list is shown, in one row').toBe(true);
        await expect.soft(page.locator(`[data-part="${part}"] [data-part="status-tabs"]`)).toBeVisible();
      });
    }

    await test.step('the copy of each head', async () => {
      await page.goto(`/escalations?teamId=${tomas.teamId}`);
      await expect(page.locator('h1')).toHaveText(message('escalations.queue.title'));
      await expect(page.locator('[data-part="queue-note"]')).toHaveCount(0);
      await page.goto('/my-escalations');
      await expect(page.locator('[data-part="queue-note"]')).toHaveText(message('escalations.mine.context'));
    });
  });

  // ADR-0161 §5: the head of a column orders the whole list, not the rows on screen.
  test('orders by the subject from the head of its column, and takes the breached ones alone', async ({ page }) => {
    const { world, tomas, numbers } = await escalatedWorld();
    await signIn(page, world.agent);
    await page.goto(`/escalations?teamId=${tomas.teamId}`);
    const listed = page.locator('[data-part="escalation-queue"] tbody [data-part="number"]');
    await expect(listed).toHaveCount(3);
    const head = page.getByRole('columnheader', { name: message('escalations.table.ticket') });
    await head.getByRole('button').click();
    await expect(page).toHaveURL(/[?&]sort=subject$/);
    await expect(head).toHaveAttribute('aria-sort', 'ascending');
    await expect(listed).toHaveText(numbers); // «Exportar obras», «Informe nuevo», «Un asunto…»
    await head.getByRole('button').click();
    await expect(page).toHaveURL(/[?&]sort=subject-desc$/);
    await expect(listed).toHaveText([...numbers].reverse());

    await page.getByRole('button', { name: message('escalations.filters.breached') }).click();
    await expect(page).toHaveURL(/[?&]breached=true/);
    await expect(page.getByText(message('escalations.empty.filtered.title'))).toBeVisible(); // nothing is late yet
    await page.locator('.state').getByRole('button', { name: message('inbox.filters.clear') }).click();
    await expect(listed).toHaveCount(3);
  });

  for (const [width, height] of [[1440, 900], [1280, 800], [1024, 768]] as const) {
    test(`the closed ones hold at ${width.toString()}px: the subject's room, each in its column, and when it closed where there is room`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      const { world, tomas, escalationIds } = await escalatedWorld();
      const asTomas = await agentClient(tomas.subject, tomas.email);
      for (const id of escalationIds) {
        await asTomas.escalationsTake(id);
        await asTomas.escalationsResolve(id, { resolution: 'Corregido' });
      }
      await signIn(page, world.agent);
      await page.goto('/my-escalations?scope=opened&state=RESOLVED');
      await expect(page.locator('[data-part="my-escalations"] tbody tr')).toHaveCount(3);
      const seen = await measureList(page, 'my-escalations');
      expect.soft(seen.subjectRoom, 'the subject keeps its room').toBeGreaterThanOrEqual(240);
      expect.soft(seen.headsOff, 'each head is over its cells').toEqual([]);
      expect.soft(new Set(seen.subjects).size, `every subject starts at one x: ${seen.subjects.join(', ')}`).toBe(1);
      expect.soft(await sideways(page), 'no sideways scroll').toBeLessThanOrEqual(0);
      if (width < 1440) return;
      for (const closed of await page.locator('[data-part="my-escalations"] [data-part="age"]').all()) {
        await expect.soft(closed).toHaveText(new RegExp(`^${message('escalations.row.closed', { ago: '' })}\\S`));
        expect.soft(await closed.evaluate((element) => element.scrollWidth <= element.clientWidth), 'it reads whole').toBe(true);
      }
    });
  }

  for (const [width, height] of [[1920, 1080], [1440, 900], [1280, 800], [1024, 768], [768, 1024], [390, 844], [320, 640]] as const) {
    for (const colorScheme of ['light', 'dark'] as const) {
      test(`both queues hold at ${width.toString()}px in ${colorScheme}, with no sideways scroll`, async ({ page }) => {
        await page.setViewportSize({ width, height });
        await page.emulateMedia({ colorScheme });
        const { world, tomas } = await escalatedWorld();
        await varyRows(page);
        await signIn(page, world.agent);
        const phone = width < 48 * REM;
        for (const [path, part] of [[`/escalations?teamId=${tomas.teamId}`, 'escalation-queue'], ['/my-escalations', 'my-escalations']] as const) {
          await test.step(path, async () => {
            await page.goto(path);
            await expect(page.locator(`[data-part="${part}"] tbody tr`)).toHaveCount(3);
            await expect(page.locator('html')).toHaveAttribute('data-theme', colorScheme);
            expect.soft(await sideways(page), 'no sideways scroll').toBeLessThanOrEqual(0);
            for (const block of await measureBlocks(page, part)) expect.soft(block, 'nothing lies on anything else, leaves its row or is cut').toEqual({ overlaps: [], outside: [], cut: [] });
            if (phone) return;
            const seen = await measureList(page, part);
            expect.soft(new Set(seen.subjects).size, `every subject starts at one x: ${seen.subjects.join(', ')}`).toBe(1);
            expect.soft(seen.subjectRoom, 'the subject keeps room to read').toBeGreaterThanOrEqual(220);
            expect.soft(seen.badgesOut, 'the longest badge stays in its cell').toEqual([]);
            expect.soft(seen.headsOff, 'each head is over its cells').toEqual([]);
          });
        }
      });
    }
  }
});
