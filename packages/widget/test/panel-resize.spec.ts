import { copy, expect, test } from './support/fixtures.ts';
import type { WidgetHost } from './support/fixtures.ts';
import type { Locator } from '@playwright/test';

// ADR-0117: the customer resizes the launcher's panel from its top-left corner, and the browser remembers the size per product.

const desktop = { width: 1280, height: 860 };
const small = { width: 700, height: 600 };
const phone = { width: 390, height: 844 };
const KEY = 'tasuke.widget.panel-size:demo-product';

interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

async function boxOf(locator: Locator): Promise<Box> {
  const box = await locator.boundingBox();
  if (box === null) throw new Error('the element is not laid out');
  return box;
}

async function openPanel(host: WidgetHost): Promise<void> {
  await host.launcher.getByRole('button', { name: copy('launcher.open') }).click();
  await expect(host.panel).toBeVisible();
  await host.panel.evaluate((panel) => Promise.all(panel.getAnimations().map((animation) => animation.finished))); // it slides in: measure it where it rests
}

/** Presses the pointer on the handle's centre and lets it go `dx`, `dy` away. */
async function dragHandle(host: WidgetHost, dx: number, dy: number): Promise<void> {
  const handle = await boxOf(host.panel.locator('[part~="resize-handle"]'));
  const x = handle.x + handle.width / 2;
  const y = handle.y + handle.height / 2;
  await host.page.mouse.move(x, y);
  await host.page.mouse.down();
  await host.page.mouse.move(x + dx, y + dy, { steps: 5 });
  await host.page.mouse.up();
}

const kept = (host: WidgetHost) => host.page.evaluate((key) => localStorage.getItem(key), KEY);

test.describe('the size of the panel', () => {
  test('follows a drag of its corner, is remembered after a reload, fits a smaller window and goes back on a double click', async ({ host }) => {
    const { page, panel } = host;
    await page.setViewportSize(desktop);
    await host.open();
    await openPanel(host);
    const initial = await boxOf(panel);

    await test.step('a drag up and to the left grows the panel by as much, anchored bottom-right', async () => {
      await dragHandle(host, -100, -80);
      await expect.poll(async () => boxOf(panel)).toEqual({ x: initial.x - 100, y: initial.y - 80, width: initial.width + 100, height: initial.height + 80 });
      expect(JSON.parse((await kept(host)) ?? 'null')).toEqual({ width: initial.width + 100, height: initial.height + 80 });
    });

    await test.step('a reload opens the panel at the same size', async () => {
      await page.reload();
      await openPanel(host);
      await expect.poll(async () => boxOf(panel)).toEqual({ x: initial.x - 100, y: initial.y - 80, width: initial.width + 100, height: initial.height + 80 });
    });

    await test.step('a smaller window holds the whole panel, and the kept size is not forgotten', async () => {
      await page.setViewportSize(small);
      await expect.poll(async () => {
        const box = await boxOf(panel);
        return box.x >= 0 && box.y >= 0 && box.x + box.width <= small.width && box.y + box.height <= small.height;
      }).toBe(true);
      expect(JSON.parse((await kept(host)) ?? 'null')).toEqual({ width: initial.width + 100, height: initial.height + 80 });
      await page.setViewportSize(desktop);
      await expect.poll(async () => (await boxOf(panel)).height).toBe(initial.height + 80);
    });

    await test.step('a double click on the corner goes back to the initial size and forgets the kept one', async () => {
      await panel.locator('[part~="resize-handle"]').dblclick();
      await expect.poll(async () => boxOf(panel)).toEqual(initial);
      expect(await kept(host)).toBeNull();
    });
  });

  test('the corner leaves the Back button free', async ({ host }) => {
    const { page, panel } = host;
    await page.setViewportSize(desktop);
    await host.open();
    await openPanel(host);
    await panel.getByRole('button', { name: copy('myTickets.newTicket') }).click();
    const back = panel.getByRole('button', { name: copy('launcher.back'), exact: true });
    const handle = await boxOf(panel.locator('[part~="resize-handle"]'));
    const button = await boxOf(back);
    expect(handle.x + handle.width <= button.x || handle.y + handle.height <= button.y).toBe(true);
    await back.click({ position: { x: 3, y: 8 } }); // near its top-left corner, inside its rounding: the area a 1rem handle covered
    await expect(back).toBeHidden(); // back on the home, which has no Back button
  });

  test('below 480 px the panel is the whole screen and has no handle', async ({ host }) => {
    const { page, panel } = host;
    await page.setViewportSize(phone);
    await host.open();
    await openPanel(host);
    await expect(panel.locator('[part~="resize-handle"]')).toBeHidden();
    await expect.poll(async () => boxOf(panel)).toEqual({ x: 0, y: 0, width: phone.width, height: phone.height });
  });
});
