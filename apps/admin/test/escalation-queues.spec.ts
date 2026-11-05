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
        const cell = row.querySelector('.row__state');
        if (badge === undefined || cell === null) return [];
        return badge.right > cell.getBoundingClientRect().right - parseFloat(getComputedStyle(cell).paddingRight) + 0.5 ? [Math.round(badge.width)] : [];
      }),
    };
  });

/** The boxes of a phone's block, to see that nothing lies on anything else and nothing leaves its row. */
const measureBlocks = (page: Page, part: string) =>
  page.locator(`table[data-part="${part}"]`).evaluate((table) =>
    [...table.querySelectorAll<HTMLElement>('tbody tr')].map((row) => {
      const box = row.getBoundingClientRect();
      const cells = [...row.querySelectorAll<HTMLElement>(':scope > td')];
      const rects = cells.map((cell) => ({ name: cell.className, rect: cell.getBoundingClientRect() }));
      const overlaps = rects.flatMap((one, index) =>
        rects.slice(index + 1).flatMap((other) => (one.rect.left < other.rect.right - 0.5 && other.rect.left < one.rect.right - 0.5 && one.rect.top < other.rect.bottom - 0.5 && other.rect.top < one.rect.bottom - 0.5 ? [`${one.name} on ${other.name}`] : [])),
      );
      const parts = [...row.querySelectorAll<HTMLElement>('[data-part="sla-badge"], [data-part="escalation-state"], .tape')];
      const outside = parts.filter((element) => element.getBoundingClientRect().right > box.right + 0.5 || element.getBoundingClientRect().left < box.left - 0.5).map((element) => element.className);
      const placed = Object.fromEntries(
        cells.map((cell) => {
          const content = cell.firstElementChild?.getBoundingClientRect();
          const { display, gridRowStart } = getComputedStyle(cell);
          return [cell.className.replace('row__', ''), display !== 'none' && (content?.width ?? 0) > 0 ? gridRowStart : 'hidden'];
        }),
      );
      return { overlaps, outside, placed };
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
        const filter = await page.locator('[data-part="queue-tools"] select').first().boundingBox();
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
      await expect(page.locator('[data-part="queue-note"]')).toHaveText(`${message('escalations.mine.context')} · ${message('escalations.mine.order')}`);
    });
  });

  test('the inline labels are for the filters: a field in the content keeps its own layout', async ({ page }) => {
    const { world } = await escalatedWorld();
    await signIn(page, world.agent);
    await page.goto('/my-escalations');
    await expect(page.locator('table[data-part="my-escalations"] tbody tr')).toHaveCount(3);
    const filter = await page.locator('[data-part="queue-tools"] .field').first().evaluate((field) => {
      const label = field.querySelector('label');
      return { direction: getComputedStyle(field).flexDirection, label: label && getComputedStyle(label).whiteSpace };
    });
    expect(filter, 'a real filter in the head keeps its label inline').toEqual({ direction: 'row', label: 'nowrap' });
    const seen = await page.locator('.queue-frame__body').evaluate((body) => {
      const field = document.createElement('div');
      field.className = 'field';
      field.innerHTML = '<label class="field__label">x</label><select class="field__control"></select>';
      body.append(field);
      const [label, control] = [field.querySelector('label'), field.querySelector('select')];
      return { gap: getComputedStyle(field).columnGap, label: label && getComputedStyle(label).whiteSpace, control: control && getComputedStyle(control).alignSelf };
    });
    expect(seen).toEqual({ gap: 'normal', label: 'normal', control: 'auto' });
  });

  // ADR-0062 §2: the view of the closed ones is for when each closed, so that date stays at the cost of the subject at 1024 px, where nothing else is left to drop (the team has gone, the state never goes).
  for (const [width, height, floor] of [[1280, 800, 240], [1024, 768, 185]] as const) {
    test(`the closed view holds at ${width.toString()}px: the subject's room, the badge in its cell and the date it closed`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      const { world, tomas, escalationIds } = await escalatedWorld();
      const asTomas = await agentClient(tomas.subject, tomas.email);
      for (const id of escalationIds) {
        await asTomas.escalationsTake(id);
        await asTomas.escalationsResolve(id, { resolution: 'Corregido' });
      }
      await varyRows(page);
      await signIn(page, world.agent);
      await page.goto('/my-escalations?scope=opened&state=closed');
      await expect(page.locator('table[data-part="my-escalations"] tbody tr')).toHaveCount(3);
      const seen = await measureList(page, 'my-escalations');
      expect.soft(seen.subjectRoom, 'the subject keeps its room').toBeGreaterThanOrEqual(floor);
      expect.soft(seen.badgeCells.length, 'the badges are there to measure').toBeGreaterThan(0);
      expect.soft(seen.badgesOut, 'the badge stays in its cell').toEqual([]);
      expect.soft(new Set(seen.subjects).size, `every subject starts at one x: ${seen.subjects.join(', ')}`).toBe(1);
      expect.soft(await sideways(page), 'no sideways scroll').toBeLessThanOrEqual(0);
      await expect.soft(page.locator('th.col-age')).toHaveText(message('escalations.mine.columns.closed'));
      const dates = page.locator('[data-part="age"]');
      for (const date of await dates.all()) {
        await expect.soft(date).toBeVisible();
        expect.soft(await date.evaluate((element) => element.scrollWidth <= element.clientWidth), 'the date reads whole').toBe(true);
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
              expect.soft(seen.subjectRoom, 'the subject keeps room to read').toBeGreaterThanOrEqual(240);
              expect.soft(seen.badgesOut, 'the longest badge stays in its cell').toEqual([]);
            }
            if (phone) {
              const areas = part === 'escalation-queue' ? { level: 'level', taker: 'taker', opened: 'opened', state: 'state' } : { age: 'age', team: 'team', state: 'state' };
              for (const block of blocks) expect.soft(block.placed, 'every cell of a phone block is on screen, in its grid area').toMatchObject(areas);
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
