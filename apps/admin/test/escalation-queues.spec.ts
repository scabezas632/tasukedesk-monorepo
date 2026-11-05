import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { message } from './support/messages';
import { seedWorkspace, signIn } from './support/seed';
import { specialistOf } from './support/specialist';

const ALL_DAY = [{ start: '00:00', end: '24:00' }];
const REM = 16;

interface Listed {
  readonly items: Array<{ sla: unknown; ticketIds: string[] }>;
  readonly tickets: Record<string, { number: string }>;
}

/**
 * The real rows with the differences that used to move a subject: the second has no SLA badge, the third has a long number and a second ticket («+1»).
 */
async function varyRows(page: Page): Promise<void> {
  await page.route(/\/api\/(me\/)?escalations(\?|$)/, async (route) => {
    const response = await route.fetch();
    const body = (await response.json()) as Listed;
    const [, second, third] = body.items;
    if (second !== undefined) second.sla = null;
    if (third !== undefined) {
      const [ticketId] = third.ticketIds;
      const ticket = ticketId === undefined ? undefined : body.tickets[ticketId];
      if (ticket !== undefined) ticket.number = 'ACME-1234';
      third.ticketIds = [...third.ticketIds, 'another-ticket'];
    }
    await route.fulfill({ response, json: body });
  });
}

/** What a list measures on screen, read in one go. */
const measureList = (page: Page, part: string) =>
  page.locator(`table[data-part="${part}"]`).evaluate((table) => {
    const rows = [...table.querySelectorAll<HTMLElement>('tbody tr')];
    const heads = [...table.querySelectorAll<HTMLElement>('thead th')];
    const stateHead = heads.findIndex((head) => head.textContent.trim() === 'Estado');
    const sheet = table.closest('.queue-sheet')?.getBoundingClientRect();
    return {
      subjects: rows.map((row) => Math.round((row.querySelector('[data-part="subject"]')?.getBoundingClientRect().left ?? -1) * 10) / 10),
      firstRowTop: Math.round(rows[0]?.getBoundingClientRect().top ?? -1),
      badgeCells: rows.flatMap((row) => {
        const badge = row.querySelector('[data-part="sla-badge"]');
        return badge === null ? [] : [badge.closest('td') === row.children[stateHead] ? 'Estado' : (badge.closest('td')?.className ?? 'none')];
      }),
      sheet: { left: Math.round(sheet?.left ?? -1), right: Math.round(sheet?.right ?? -1) },
      summaryWidth: Math.round(rows[0]?.querySelector('.row__summary')?.getBoundingClientRect().width ?? -1),
    };
  });

/** The boxes of a phone's block, to see that nothing lies on anything else and nothing leaves its row. */
const measureBlocks = (page: Page, part: string) =>
  page.locator(`table[data-part="${part}"]`).evaluate((table) =>
    [...table.querySelectorAll<HTMLElement>('tbody tr')].map((row) => {
      const box = row.getBoundingClientRect();
      const cells = [...row.querySelectorAll<HTMLElement>(':scope > td')].filter((cell) => getComputedStyle(cell).display !== 'none');
      const rects = cells.map((cell) => ({ name: cell.className, rect: cell.getBoundingClientRect() }));
      const overlaps = rects.flatMap((one, index) =>
        rects.slice(index + 1).flatMap((other) => (one.rect.left < other.rect.right - 0.5 && other.rect.left < one.rect.right - 0.5 && one.rect.top < other.rect.bottom - 0.5 && other.rect.top < one.rect.bottom - 0.5 ? [`${one.name} on ${other.name}`] : [])),
      );
      const parts = [...row.querySelectorAll<HTMLElement>('[data-part="sla-badge"], [data-part="escalation-state"], .tape')];
      const outside = parts.filter((element) => element.getBoundingClientRect().right > box.right + 0.5 || element.getBoundingClientRect().left < box.left - 0.5).map((element) => element.className);
      return { overlaps, outside };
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
  for (const subject of ['Exportar obras', 'Informe nuevo', 'Un asunto bastante largo para ver cómo se acomoda en la fila de la cola']) {
    const ticket = await world.openTicket({ body: 'No puedo exportar las obras', subject });
    await world.asAgent.ticketsAssign(ticket.id, { agentId: world.agent.id });
    await world.asAgent.ticketEscalationsEscalate(ticket.id, { teamId: tomas.teamId, reason: 'Falla', summary: 'Sale vacío' });
    numbers.push(ticket.number);
  }
  return { world, tomas, numbers };
}

test.describe('the escalation queues as work views', () => {
  test.describe.configure({ timeout: 300_000 });

  test('at 1440x900 the head is one row, the first row is high, the sheet is wide, the subjects line up and the badge is in the state cell', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const { world, tomas } = await escalatedWorld();
    await varyRows(page);
    await signIn(page, world.agent);

    for (const [path, part] of [[`/escalations?teamId=${tomas.teamId}`, 'escalation-queue'], ['/my-escalations', 'my-escalations']] as const) {
      await test.step(path, async () => {
        await page.goto(path);
        await expect(page.locator(`table[data-part="${part}"] tbody tr`)).toHaveCount(3);
        const seen = await measureList(page, part);
        expect.soft(new Set(seen.subjects).size, `every subject starts at one x: ${seen.subjects.join(', ')}`).toBe(1);
        expect.soft(seen.firstRowTop, 'the first row is high on the page').toBeLessThan(150);
        expect.soft(seen.badgeCells.length, 'two rows carry a badge').toBe(2);
        expect.soft(new Set(seen.badgeCells), 'the badge is in the Estado cell').toEqual(new Set(['Estado']));
        expect.soft(seen.sheet, 'the sheet takes the work area, as the inbox').toEqual({ left: 212, right: 1428 });
        const title = await page.locator('h1').boundingBox();
        const filter = await page.locator('[data-part="queue-filters"] select').first().boundingBox();
        expect.soft(title && filter && filter.x > title.x + title.width && filter.y < title.y + title.height && title.y < filter.y + filter.height, 'the title, then the filters, in one row').toBe(true);
      });
    }

    await test.step('the copy of each head', async () => {
      await page.goto(`/escalations?teamId=${tomas.teamId}`);
      await expect(page.locator('h1')).toHaveText(message('escalations.queue.title'));
      await expect(page.locator('[data-part="description"], [data-part="context"]')).toHaveCount(0);
      const level = page.locator('[data-part="level"]').first();
      await expect(level).toHaveText(/^\d+$/);
      expect((await page.locator('th.col-level').boundingBox())?.width, 'the level stays narrow').toBeLessThanOrEqual(4 * REM + 1);
      await page.goto('/my-escalations');
      await expect(page.locator('[data-part="queue-note"]')).toHaveText(message('escalations.mine.order'));
    });
  });

  for (const [width, height] of [[1920, 1080], [1440, 900], [1024, 768], [390, 844], [320, 640]] as const) {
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
            await expect(page.locator(`table[data-part="${part}"] tbody tr`)).toHaveCount(3);
            await expect(page.locator('html')).toHaveAttribute('data-theme', colorScheme);
            expect.soft(await sideways(page), 'no sideways scroll').toBeLessThanOrEqual(0);
            const blocks = await measureBlocks(page, part);
            for (const block of blocks) {
              expect.soft(block.overlaps, 'nothing lies on anything else').toEqual([]);
              expect.soft(block.outside, 'nothing leaves its row').toEqual([]);
            }
            const seen = await measureList(page, part);
            if (!phone) {
              expect.soft(new Set(seen.subjects).size, `every subject starts at one x: ${seen.subjects.join(', ')}`).toBe(1);
              expect.soft(seen.summaryWidth, 'the ticket keeps room to read').toBeGreaterThanOrEqual(13 * REM);
            }
            if (phone && part === 'escalation-queue') {
              const level = page.locator('[data-part="level"]').first();
              expect.soft(await level.evaluate((element) => getComputedStyle(element, '::before').content), 'a phone has no column head: the level says what it is').not.toBe('none');
              await expect.soft(level).toHaveAttribute('data-label', message('escalations.queue.table.level'));
            }
          });
        }
      });
    }
  }
});
