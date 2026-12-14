import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { message } from './support/messages';
import { seedWorkspace, signIn } from './support/seed';
import type { Workspace } from './support/seed';

// The workflow canvas of ADR-0093 in a real browser: the full-screen modal, real pointer drags (capture, zoom), positions kept by the API across a reload, and the side panel's two modes.

const tab = (page: Page): Locator => page.getByRole('tab', { name: message('config.workflow.tabs.edit') });
const openButton = (page: Page): Locator => page.getByRole('button', { name: message('config.workflow.canvas.open') });
const modal = (page: Page): Locator => page.getByRole('dialog', { name: message('config.workflow.canvas.title') });
const svg = (page: Page): Locator => modal(page).locator('[data-part="canvas"] svg.canvas__svg');
const node = (page: Page, statusId: string): Locator => modal(page).locator(`g[data-status="${statusId}"]`);
const panel = (page: Page): Locator => modal(page).locator('[data-part="panel"]');
const changes = (page: Page): Locator => page.locator('[data-part="changes"]');

/** The ids of the statuses of the product, by name. */
async function statusIds(world: Workspace): Promise<(name: string) => string> {
  const catalog = await world.asAgent.statusesRead(world.productId);
  return (name) => {
    const found = catalog.statuses.find((status) => status.name === name);
    if (found === undefined) throw new Error(`No status ${name}`);
    return found.id;
  };
}

async function openEditor(page: Page): Promise<void> {
  await page.goto('/product/workflow');
  await tab(page).click();
  await expect(openButton(page)).toBeVisible();
}

/** Opens the canvas and waits until the saved positions were read and the nodes are drawn. */
async function openCanvas(page: Page): Promise<void> {
  const read = page.waitForResponse((response) => response.url().endsWith('/workflow-canvas') && response.request().method() === 'GET');
  await openButton(page).click();
  await read;
  await expect(svg(page)).toBeVisible();
}

/** Where a node sits in canvas units, as the canvas drew it. */
async function placeOf(page: Page, statusId: string): Promise<{ x: number; y: number }> {
  const g = node(page, statusId);
  return { x: Number(await g.getAttribute('data-x')), y: Number(await g.getAttribute('data-y')) };
}

/** The centre of a locator on screen. */
async function centre(locator: Locator): Promise<{ x: number; y: number }> {
  const box = await locator.boundingBox();
  if (box === null) throw new Error('not visible');
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/** A point inside the box of a node, away from its + (on the right). */
async function bodyOf(page: Page, statusId: string): Promise<{ x: number; y: number }> {
  const box = await node(page, statusId).locator('rect.node__box').boundingBox();
  if (box === null) throw new Error('not visible');
  return { x: box.x + 16, y: box.y + box.height / 2 };
}

test.describe('the workflow canvas (ADR-0093)', () => {
  // ADR-0146: the edge of the side panel, beside the canvas; on a narrow screen the panel is a sheet and has no edge to drag.
  test('resizes the side panel by its edge and keeps its width', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const world = await seedWorkspace();
    const id = await statusIds(world);
    await signIn(page, world.agent);
    await openEditor(page);
    await openCanvas(page);
    const edge = modal(page).getByRole('separator', { name: message('common.resizePanel.label') });
    const width = async (): Promise<number> => (await panel(page).boundingBox())?.width ?? 0;
    await expect(edge).toHaveCount(0);
    const at = await bodyOf(page, id('Nuevo'));
    await page.mouse.click(at.x, at.y);
    await expect(panel(page)).toBeVisible();
    const first = await width();
    const from = await centre(edge);
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x - 120, from.y, { steps: 4 });
    await page.mouse.up();
    expect(Math.abs((await width()) - (first + 120))).toBeLessThanOrEqual(1);
    await page.keyboard.press('Escape');
    await expect(modal(page), 'with no drag, Escape is the dialog’s again').toBeHidden();
    await openCanvas(page);
    const again = await bodyOf(page, id('Nuevo'));
    await page.mouse.click(again.x, again.y);
    expect(Math.abs((await width()) - (first + 120))).toBeLessThanOrEqual(1);
    await page.setViewportSize({ width: 900, height: 900 });
    await expect(edge).toBeHidden();
  });

  test('opens in a full-screen modal over the list, closes with Escape back to the button, and keeps the unpublished draft', async ({ page }) => {
    const world = await seedWorkspace();
    const id = await statusIds(world);
    await signIn(page, world.agent);
    await openEditor(page);

    await page.getByRole('button', { name: message('config.workflow.editor.addStepFrom', { status: 'Esperando cliente' }) }).click();
    const form = page.getByRole('dialog');
    const target = form.getByLabel(message('config.workflow.step.target'));
    await target.selectOption(id('Cerrado'));
    await form.getByRole('button', { name: message('config.workflow.step.submitAdd') }).click();
    await expect(changes(page)).toHaveText('1 cambio sin publicar');

    await openCanvas(page);
    const box = await modal(page).boundingBox();
    const viewport = page.viewportSize();
    expect(box?.width).toBe(viewport?.width);
    expect(box?.height).toBe(viewport?.height);
    await expect(modal(page).locator(`g[data-edge="${id('Esperando cliente')}>${id('Cerrado')}"]`)).toBeVisible();

    await page.keyboard.press('Escape');
    await expect(modal(page)).toBeHidden();
    await expect(openButton(page)).toBeFocused();
    await expect(changes(page)).toHaveText('1 cambio sin publicar');
    await expect(page.locator(`li[data-edge="${id('Esperando cliente')}>${id('Cerrado')}"]`)).toBeVisible();
  });

  test('a plain click on the + of a status opens a new step from it, and an arrow drawn to another status presets both ends; the step reaches the list', async ({ page }) => {
    const world = await seedWorkspace();
    const id = await statusIds(world);
    const [from, to] = [id('Esperando cliente'), id('Cerrado')];
    await signIn(page, world.agent);
    await openEditor(page);
    await openCanvas(page);

    await test.step('a plain click on the +', async () => {
      await node(page, id('Cerrado')).locator('[data-part="handle"]').click();
      await expect(panel(page)).toHaveAttribute('data-mode', 'step');
      await expect(panel(page).locator('[data-part="origin"] select')).toHaveValue(id('Cerrado'));
      await expect(panel(page).locator('[data-part="target"] select')).toHaveValue('');
      await panel(page).locator('[data-part="close-panel"]').click();
      await expect(panel(page)).toBeHidden();
    });

    await test.step('an arrow drawn from the + of one status to another', async () => {
      const start = await centre(node(page, from).locator('[data-part="handle"]'));
      const end = await centre(node(page, to).locator('rect.node__box'));
      await page.mouse.move(start.x, start.y);
      await page.mouse.down();
      await page.mouse.move(end.x, end.y, { steps: 8 });
      await page.mouse.up();
      await expect(panel(page).locator('[data-part="origin"] select')).toHaveValue(from);
      await expect(panel(page).locator('[data-part="target"] select')).toHaveValue(to);
      await panel(page).getByRole('button', { name: message('config.workflow.step.submitAdd') }).click();
      await expect(modal(page).locator(`g[data-edge="${from}>${to}"]`)).toBeVisible();
    });

    await page.keyboard.press('Escape');
    await expect(modal(page)).toBeHidden();
    await expect(page.locator(`li[data-edge="${from}>${to}"]`)).toBeVisible();
    await expect(changes(page)).toHaveText('1 cambio sin publicar');
  });

  test('a dragged status keeps its place across a reload, at zoom 1 and zoom 1.25, while the statuses nobody placed stay still', async ({ page }) => {
    const world = await seedWorkspace();
    const id = await statusIds(world);
    const [moved, zoomed] = [id('Cerrado'), id('Esperando cliente')];
    const others = [id('Nuevo'), id('En progreso'), id('Resuelto')];
    await signIn(page, world.agent);
    await openEditor(page);
    await openCanvas(page);
    const saved = (statusId: string) => page.waitForResponse((response) => response.url().endsWith(`/workflow-canvas/nodes/${statusId}`) && response.request().method() === 'PUT');

    const before = await placeOf(page, moved);
    const still = await Promise.all(others.map((other) => placeOf(page, other)));
    await test.step('drags a status by 120 × 90 pixels at zoom 1', async () => {
      const grab = await bodyOf(page, moved);
      await page.mouse.move(grab.x, grab.y);
      await page.mouse.down();
      await page.mouse.move(grab.x + 60, grab.y + 45, { steps: 4 });
      await page.mouse.move(grab.x + 120, grab.y + 90, { steps: 4 });
      expect(await Promise.all(others.map((other) => placeOf(page, other)))).toEqual(still); // mid-drag: nobody else moves
      const put = saved(moved);
      await page.mouse.up();
      expect((await put).status()).toBe(204);
    });

    const zoomedBefore = await placeOf(page, zoomed);
    await test.step('zooms in once and drags another status by 100 × 50 pixels: 80 × 40 canvas units', async () => {
      await modal(page).locator('[data-part="zoom-in"]').click();
      await expect(svg(page).locator(':scope > g')).toHaveAttribute('transform', /scale\(1\.25\)/);
      const grab = await bodyOf(page, zoomed);
      await page.mouse.move(grab.x, grab.y);
      await page.mouse.down();
      await page.mouse.move(grab.x + 100, grab.y + 50, { steps: 6 });
      const put = saved(zoomed);
      await page.mouse.up();
      expect((await put).status()).toBe(204);
    });

    await page.reload();
    await tab(page).click();
    await openCanvas(page);
    const near = (actual: { x: number; y: number }, expected: { x: number; y: number }) => {
      expect(Math.abs(actual.x - expected.x)).toBeLessThanOrEqual(1);
      expect(Math.abs(actual.y - expected.y)).toBeLessThanOrEqual(1);
    };
    near(await placeOf(page, moved), { x: before.x + 120, y: before.y + 90 });
    near(await placeOf(page, zoomed), { x: zoomedBefore.x + 80, y: zoomedBefore.y + 40 });
    const stored = await world.asAgent.workflowCanvasRead(world.productId);
    expect(stored.nodes.map((n) => n.statusId).sort()).toEqual([moved, zoomed].sort());
  });

  test('the status panel shows the category with no way to change it, renames at once, and a new status needs a category', async ({ page }) => {
    const world = await seedWorkspace();
    const id = await statusIds(world);
    await signIn(page, world.agent);
    await openEditor(page);
    await openCanvas(page);

    await test.step('an existing status: its category, read only', async () => {
      const at = await bodyOf(page, id('Esperando cliente'));
      await page.mouse.click(at.x, at.y);
      await expect(panel(page)).toHaveAttribute('data-mode', 'status');
      await expect(panel(page).locator('[data-part="status-category"]')).toHaveText(message('tickets.category.WAITING_CUSTOMER'));
      await expect(panel(page).locator('select')).toHaveCount(0);
      await expect(panel(page).getByRole('textbox')).toHaveCount(1); // the name only
    });

    await test.step('renames it: the catalogue changes at once and the node shows the new name', async () => {
      await panel(page).getByRole('textbox').fill('Esperando respuesta');
      const renamed = page.waitForResponse((response) => response.url().includes('/statuses/') && response.url().endsWith('/name') && response.request().method() === 'PUT');
      await panel(page).locator('[data-part="rename-submit"]').click();
      expect((await renamed).status()).toBe(204);
      await expect(node(page, id('Esperando cliente'))).toHaveAttribute('aria-label', `Esperando respuesta (${message('tickets.category.WAITING_CUSTOMER')})`);
      const catalog = await world.asAgent.statusesRead(world.productId);
      expect(catalog.statuses.find((status) => status.id === id('Esperando cliente'))).toMatchObject({ name: 'Esperando respuesta', category: 'WAITING_CUSTOMER' });
    });

    await test.step('a new status: refused without a category, then created and drawn', async () => {
      await modal(page).locator('[data-part="new-status"]').click();
      await expect(panel(page)).toHaveAttribute('data-mode', 'new-status');
      await panel(page).getByLabel(message('config.name.label')).fill('Esperando proveedor');
      await panel(page).locator('[data-part="create-submit"]').click();
      await expect(panel(page).locator('[data-part="category-error"]')).toHaveText(message('config.workflow.canvas.categoryRequired'));
      await panel(page).getByLabel(message('config.statuses.categoryLabel')).selectOption('ON_HOLD');
      const created = page.waitForResponse((response) => response.url().endsWith('/statuses') && response.request().method() === 'POST');
      await panel(page).locator('[data-part="create-submit"]').click();
      expect((await created).ok()).toBe(true); // the BFF route answers the API's creation as 200
      await expect(panel(page)).toBeHidden();
      const fresh = (await world.asAgent.statusesRead(world.productId)).statuses.find((status) => status.name === 'Esperando proveedor');
      expect(fresh?.category).toBe('ON_HOLD');
      await expect(node(page, fresh?.id ?? 'missing')).toBeVisible();
    });
  });

  test('a step into a Resuelto status always carries the open-escalations check, and it cannot be unticked', async ({ page }) => {
    const world = await seedWorkspace();
    const id = await statusIds(world);
    await signIn(page, world.agent);
    await openEditor(page);
    await openCanvas(page);

    await modal(page).locator('[data-part="new-step"]').click();
    await panel(page).locator('[data-part="origin"] select').selectOption(id('Nuevo'));
    await panel(page).locator('[data-part="target"] select').selectOption(id('Resuelto'));
    const validator = panel(page).getByLabel(message('config.workflow.step.validator'));
    await expect(validator).toBeChecked();
    await expect(validator).toBeDisabled();
    await validator.click({ force: true }); // a disabled box ignores the click
    await expect(validator).toBeChecked();
    await panel(page).getByRole('button', { name: message('config.workflow.step.submitAdd') }).click();
    const edge = modal(page).locator(`g[data-edge="${id('Nuevo')}>${id('Resuelto')}"]`);
    await expect(edge).toBeVisible();
    const label = modal(page).locator(`[data-edge-label="${id('Nuevo')}>${id('Resuelto')}"]`);
    await expect(label.locator('[data-part="edge-conditions"]')).toHaveText(message('config.workflow.canvas.validator'));
    await expect(label.locator('[data-part="edge-unpublished"]')).toHaveText(message('config.workflow.canvas.unpublished'));

    await test.step('moving an existing step into Resuelto forces the check too', async () => {
      await modal(page).locator(`g[data-edge="${id('Esperando cliente')}>${id('En progreso')}"]`).focus();
      await page.keyboard.press('Enter');
      await expect(panel(page).getByLabel(message('config.workflow.step.validator'))).toBeEnabled();
      await panel(page).locator('[data-part="target"] select').selectOption(id('Resuelto'));
      await expect(panel(page).getByLabel(message('config.workflow.step.validator'))).toBeChecked();
      await expect(panel(page).getByLabel(message('config.workflow.step.validator'))).toBeDisabled();
    });
  });

  test('pans by dragging the background and zooms with Ctrl and the wheel', async ({ page }) => {
    const world = await seedWorkspace();
    await signIn(page, world.agent);
    await openEditor(page);
    await openCanvas(page);
    const drawing = svg(page).locator(':scope > g');
    const initial = await drawing.getAttribute('transform');

    const area = await svg(page).boundingBox();
    if (area === null) throw new Error('no canvas');
    const empty = { x: area.x + area.width - 12, y: area.y + area.height - 12 }; // a corner the automatic layout never reaches
    await page.mouse.move(empty.x, empty.y);
    await page.mouse.down();
    await page.mouse.move(empty.x - 100, empty.y - 50, { steps: 5 });
    await page.mouse.up();
    await expect(drawing).not.toHaveAttribute('transform', initial ?? '');
    const panned = await drawing.getAttribute('transform');
    expect(panned).toMatch(/scale\(1\)$/);

    await page.mouse.move(area.x + area.width / 2, area.y + area.height / 2);
    await page.keyboard.down('Control');
    await page.mouse.wheel(0, -100);
    await page.keyboard.up('Control');
    await expect(drawing).toHaveAttribute('transform', /scale\(1\.25\)$/);
  });
});

// ADR-0099 in a real browser: what only layout can tell. The draft in words, the way to the list, labels clear of the statuses, targets that keep their size, and the phone.
test.describe('reading the workflow canvas (ADR-0099)', () => {
  const labelFacts = (page: Page) =>
    page.evaluate(() => {
      const boxes = (selector: string) => [...document.querySelectorAll(selector)].map((element) => element.getBoundingClientRect());
      const hit = (a: DOMRect, b: DOMRect): boolean => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
      const [labels, nodes] = [boxes('[data-part="edge-label"]'), boxes('rect.node__box')];
      return {
        labels: labels.length,
        onStatus: labels.filter((label) => nodes.some((node) => hit(label, node))).length,
        onLabel: labels.filter((label, index) => labels.some((other, at) => at !== index && hit(label, other))).length,
      };
    });
  /** The size on screen of a locator. */
  async function sizeOf(locator: Locator): Promise<{ width: number; height: number }> {
    const box = await locator.boundingBox();
    if (box === null) throw new Error('not visible');
    return { width: Math.round(box.width), height: Math.round(box.height) };
  }

  test('the top bar says what is unpublished, and «Revisar y publicar» closes the canvas and leads to the pending changes', async ({ page }) => {
    const world = await seedWorkspace();
    const id = await statusIds(world);
    const [from, to] = [id('Esperando cliente'), id('Cerrado')];
    await signIn(page, world.agent);
    await openEditor(page);
    await openCanvas(page);
    await expect(modal(page).locator('[data-part="canvas-based-on"]')).toHaveText(message('config.workflow.canvas.basedOn', { number: 1 }));
    await expect(modal(page).locator('[data-part="canvas-changes"]')).toHaveText('Sin cambios');
    await expect(modal(page).locator('[data-part="review"]')).toBeDisabled();

    await test.step('a moved status is saved at once and counts for nothing', async () => {
      const grab = await bodyOf(page, id('Nuevo'));
      await page.mouse.move(grab.x, grab.y);
      await page.mouse.down();
      await page.mouse.move(grab.x + 10, grab.y + 200, { steps: 4 });
      const saved = page.waitForResponse((response) => response.url().includes('/workflow-canvas/nodes/') && response.request().method() === 'PUT');
      await page.mouse.up();
      expect((await saved).status()).toBe(204);
      await expect(modal(page).locator('[data-part="canvas-placed"]')).toHaveText(message('config.workflow.canvas.placed'));
      await expect(modal(page).locator('[data-part="canvas-changes"]')).toHaveText('Sin cambios');
    });

    await test.step('a new step waits to be published, and its arrow says so', async () => {
      await modal(page).locator('[data-part="new-step"]').click();
      await panel(page).locator('[data-part="origin"] select').selectOption(from);
      await panel(page).locator('[data-part="target"] select').selectOption(to);
      await panel(page).getByRole('button', { name: message('config.workflow.step.submitAdd') }).click();
      await expect(modal(page).locator('[data-part="canvas-changes"]')).toHaveText('1 cambio sin publicar');
      await expect(modal(page).locator(`[data-edge-label="${from}>${to}"] [data-part="edge-unpublished"]`)).toHaveText(message('config.workflow.canvas.unpublished'));
    });

    await modal(page).locator('[data-part="review"]').click();
    await expect(modal(page)).toBeHidden();
    const pending = page.locator('[data-part="pending"]');
    await expect(pending).toBeFocused();
    await expect(pending).toBeInViewport();
    await expect(page.locator('[data-part="publish"]')).toBeInViewport();
    await expect(pending).toContainText(message('config.workflow.editor.pendingAdded', { from: 'Esperando cliente', to: 'Cerrado' }));
    expect((await world.asAgent.workflowsList(world.productId)).items).toHaveLength(1); // nothing was published
  });

  test('an arrow with no condition has no label, and no label falls on a status or on another label', async ({ page }) => {
    const world = await seedWorkspace();
    const id = await statusIds(world);
    await signIn(page, world.agent);
    await openEditor(page);
    await openCanvas(page);
    expect(await labelFacts(page)).toEqual({ labels: 3, onStatus: 0, onLabel: 0 }); // only the three steps into Resuelto ask something (ADR-0125 §4 adds one)
    await expect(modal(page).locator(`[data-edge-label="${id('Nuevo')}>${id('En progreso')}"]`)).toHaveCount(0);
    for (const name of ['Pendiente de comunicar', 'En revisión interna', 'Esperando cliente']) {
      const text = node(page, id(name)).locator('[data-part="status-name"]');
      await expect(text).toHaveText(name);
      expect(await text.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
    }
    await expect(node(page, id('Esperando cliente')).locator('[data-part="seal"]')).toHaveText('待');
  });

  test('a saved position stays where it is, and «Ajustar a la vista» moves only the view', async ({ page }) => {
    const world = await seedWorkspace();
    const id = await statusIds(world);
    await world.asAgent.workflowCanvasMove(world.productId, id('Cerrado'), { x: 2400, y: 1000 });
    await signIn(page, world.agent);
    await openEditor(page);
    await openCanvas(page);
    expect(await placeOf(page, id('Cerrado'))).toEqual({ x: 2400, y: 1000 });
    const writes: string[] = [];
    page.on('request', (request) => {
      if (['PUT', 'POST', 'PATCH', 'DELETE'].includes(request.method())) writes.push(request.url());
    });
    await modal(page).locator('[data-part="zoom-fit"]').click();
    await expect(svg(page).locator(':scope > g')).not.toHaveAttribute('transform', /scale\(1\)$/);
    expect(await placeOf(page, id('Cerrado'))).toEqual({ x: 2400, y: 1000 });
    await expect(node(page, id('Cerrado')).locator('rect.node__box')).toBeInViewport();
    await page.waitForLoadState('networkidle');
    expect(writes).toEqual([]);
  });

  test('the + and the ends of an arrow keep their size on screen at every zoom', async ({ page }) => {
    const world = await seedWorkspace();
    const id = await statusIds(world);
    await signIn(page, world.agent);
    await openEditor(page);
    await openCanvas(page);
    await modal(page).locator(`g[data-edge="${id('Esperando cliente')}>${id('En progreso')}"]`).focus();
    await page.keyboard.press('Enter');
    const handle = node(page, id('En progreso')).locator('[data-part="handle"]');
    const expectSizes = async (): Promise<void> => {
      expect(await sizeOf(handle.locator('.node__handle-hit'))).toEqual({ width: 44, height: 44 });
      const drawn = await sizeOf(handle.locator('circle'));
      expect(drawn.width).toBeGreaterThanOrEqual(24);
      expect(drawn.width).toBeLessThanOrEqual(26); // the ring adds its stroke
      expect(await sizeOf(modal(page).locator('[data-part="endpoint"]').first())).toEqual({ width: 24, height: 24 });
    };
    await expectSizes();
    for (const [button, step] of [['zoom-out', 2], ['zoom-in', 6]] as const) {
      for (let i = 0; i < step; i += 1) await modal(page).locator(`[data-part="${button}"]`).click();
      await expectSizes();
    }
  });

  test('the help opens when pressed, not when hovered, and Escape closes it without closing the canvas', async ({ page }) => {
    const world = await seedWorkspace();
    await signIn(page, world.agent);
    await openEditor(page);
    await openCanvas(page);
    const help = modal(page).getByRole('button', { name: message('config.workflow.canvas.howTo') });
    const text = message('config.workflow.canvas.hint');
    await expect(modal(page).getByText(text)).toHaveCount(0);
    await help.hover();
    await expect(modal(page).getByText(text)).toHaveCount(0);
    await help.click();
    await expect(modal(page).getByText(text)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(modal(page).getByText(text)).toHaveCount(0);
    await expect(modal(page)).toBeVisible();
  });

  test('at a tablet width the form is a bottom sheet under the toolbar, and it scrolls to its last control', async ({ page }) => {
    const world = await seedWorkspace();
    const id = await statusIds(world);
    const [from, to] = [id('Esperando cliente'), id('En progreso')];
    await page.setViewportSize({ width: 820, height: 600 });
    await signIn(page, world.agent);
    await openEditor(page);
    await openCanvas(page);
    await modal(page).locator(`g[data-edge="${from}>${to}"]`).focus();
    await page.keyboard.press('Enter');

    const sheet = await panel(page).boundingBox();
    if (sheet === null) throw new Error('no sheet');
    expect(sheet.width).toBe(820);
    expect(sheet.y + sheet.height).toBeCloseTo(600, 0);
    const tools = await modal(page).locator('[data-part="canvas-tools"]').boundingBox();
    expect((tools?.y ?? 0) + (tools?.height ?? 0)).toBeLessThanOrEqual(sheet.y); // the toolbar stays in sight above it
    await expect(modal(page).locator('[data-part="new-step"]')).toBeVisible(); // the toolbar of a wide screen, not the phone's menu
    expect(await panel(page).evaluate((element) => element.scrollHeight > element.clientHeight)).toBe(true); // this form is taller than the sheet

    const last = panel(page).locator('[data-part="edge-to-anchor"] select');
    await last.scrollIntoViewIfNeeded();
    await expect(last).toBeInViewport({ ratio: 1 });
    const saved = page.waitForResponse((response) => response.url().endsWith(`/workflow-canvas/edges/${from}/${to}`) && response.request().method() === 'PUT');
    await last.selectOption('top-center');
    expect((await saved).status()).toBe(204);
    await expect(last).toHaveValue('top-center');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });

  test('on a phone the canvas keeps the screen, «Añadir» holds both actions and the form is a bottom sheet', async ({ page }) => {
    const world = await seedWorkspace();
    const id = await statusIds(world);
    await page.setViewportSize({ width: 390, height: 844 });
    await signIn(page, world.agent);
    await openEditor(page);
    await openCanvas(page);
    const viewport = await modal(page).locator('.canvas__viewport').boundingBox();
    expect(viewport?.y).toBeLessThanOrEqual(170);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await expect(modal(page).locator('[data-part="new-status"]')).toBeHidden();

    await modal(page).locator('[data-part="canvas-add"]').click();
    await modal(page).locator('[data-part="add-menu-step"]').click();
    await expect(panel(page)).toHaveAttribute('data-mode', 'step');
    await page.keyboard.press('Escape');
    await expect(panel(page)).toBeHidden();

    await modal(page).locator(`g[data-edge="${id('Esperando cliente')}>${id('En progreso')}"]`).focus();
    await page.keyboard.press('Enter');
    const sheet = await panel(page).boundingBox();
    if (sheet === null) throw new Error('no sheet');
    expect(sheet.width).toBe(390);
    expect(sheet.y + sheet.height).toBeCloseTo(844, 0);
    expect(sheet.y).toBeGreaterThanOrEqual(96); // the top bar stays in sight
    expect(sheet.height).toBeGreaterThan(400);
    await expect(modal(page).locator('[data-part="close-canvas"]')).toBeInViewport();
    await expect(panel(page).locator('[data-part="origin"] select')).toBeInViewport();
  });
});

// ADR-0094 in a real browser: an end of an arrow pinned by dragging it onto another anchor, the shape chosen in the panel, both kept by the API across a reload, and the provisional arrow.
test.describe('the arrows of the workflow canvas (ADR-0094)', () => {
  const edge = (page: Page, from: string, to: string): Locator => modal(page).locator(`g[data-edge="${from}>${to}"]`);
  const styled = (page: Page, from: string, to: string) =>
    page.waitForResponse((response) => response.url().endsWith(`/workflow-canvas/edges/${from}/${to}`) && response.request().method() === 'PUT');
  async function choose(page: Page, from: string, to: string): Promise<void> {
    await edge(page, from, to).focus();
    await page.keyboard.press('Enter');
    await expect(panel(page)).toHaveAttribute('data-mode', 'step');
  }
  async function reopen(page: Page): Promise<void> {
    await page.reload();
    await tab(page).click();
    await openCanvas(page);
  }
  /** Every request that would change something (PUT, POST, PATCH, DELETE), wherever it goes. */
  function recordWrites(page: Page): string[] {
    const writes: string[] = [];
    page.on('request', (request) => {
      if (['PUT', 'POST', 'PATCH', 'DELETE'].includes(request.method())) writes.push(`${request.method()} ${request.url()}`);
    });
    return writes;
  }
  async function dragTo(page: Page, handle: Locator, to: { x: number; y: number }): Promise<void> {
    const start = await centre(handle);
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 8 });
    await page.mouse.up();
  }

  test('an end dragged onto another anchor of its status stays pinned there after a reload', async ({ page }) => {
    const world = await seedWorkspace();
    const id = await statusIds(world);
    const [from, to] = [id('Esperando cliente'), id('En progreso')];
    await signIn(page, world.agent);
    await openEditor(page);
    await openCanvas(page);
    await choose(page, from, to);
    await expect(modal(page).locator('[data-part="anchor"]')).toHaveCount(24);

    const anchor = modal(page).locator(`[data-part="anchor"][data-status="${to}"][data-anchor="bottom-start"]`);
    const start = await centre(modal(page).locator('[data-part="endpoint"][data-end="to"]'));
    const end = await centre(anchor);
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    await page.mouse.move(end.x, end.y, { steps: 8 });
    const put = styled(page, from, to);
    await page.mouse.up();
    expect((await put).status()).toBe(204);
    await expect(panel(page).locator('[data-part="edge-to-anchor"] select')).toHaveValue('bottom-start');

    await reopen(page);
    await choose(page, from, to);
    await expect(panel(page).locator('[data-part="edge-to-anchor"] select')).toHaveValue('bottom-start');
    await expect(panel(page).locator('[data-part="edge-from-anchor"] select')).toHaveValue('auto');
    const [dot, pinned] = await Promise.all([centre(anchor), centre(modal(page).locator('[data-part="endpoint"][data-end="to"]'))]);
    expect(Math.abs(dot.x - pinned.x)).toBeLessThanOrEqual(1);
    expect(Math.abs(dot.y - pinned.y)).toBeLessThanOrEqual(1);
    const stored = await world.asAgent.workflowCanvasRead(world.productId);
    expect(stored.edges).toEqual([{ fromStatusId: from, toStatusId: to, shape: 'curved', fromAnchor: null, toAnchor: 'bottom-start' }]);

    await test.step('«Automático» releases the pinned end, and it stays released after a reload', async () => {
      const released = styled(page, from, to);
      await panel(page).locator('[data-part="edge-to-anchor"] select').selectOption('auto');
      expect((await released).status()).toBe(204);
      await reopen(page);
      await choose(page, from, to);
      await expect(panel(page).locator('[data-part="edge-to-anchor"] select')).toHaveValue('auto');
      const after = await world.asAgent.workflowCanvasRead(world.productId);
      expect(after.edges).toEqual([{ fromStatusId: from, toStatusId: to, shape: 'curved', fromAnchor: null, toAnchor: null }]);
    });
  });

  test('an end dropped on the empty canvas or on an anchor of the other status changes nothing and saves nothing', async ({ page }) => {
    const world = await seedWorkspace();
    const id = await statusIds(world);
    const [from, to] = [id('Esperando cliente'), id('En progreso')];
    await signIn(page, world.agent);
    await openEditor(page);
    await openCanvas(page);
    const writes = recordWrites(page);
    await choose(page, from, to);
    const line = edge(page, from, to).locator('.edge__line');
    const before = await line.getAttribute('d');
    const endpoint = modal(page).locator('[data-part="endpoint"][data-end="to"]');

    const area = await svg(page).boundingBox();
    if (area === null) throw new Error('no canvas');
    await dragTo(page, endpoint, { x: area.x + area.width - 12, y: area.y + area.height - 12 }); // a corner the automatic layout never reaches
    await dragTo(page, endpoint, await centre(modal(page).locator(`[data-part="anchor"][data-status="${from}"][data-anchor="top-center"]`)));
    await page.waitForLoadState('networkidle');
    await expect(line).toHaveAttribute('d', before ?? '');
    expect(writes).toEqual([]);

    await reopen(page);
    await choose(page, from, to);
    await expect(panel(page).locator('[data-part="edge-to-anchor"] select')).toHaveValue('auto');
    expect((await world.asAgent.workflowCanvasRead(world.productId)).edges).toEqual([]);
  });

  /** A straight arrow is an orthogonal connector (ADR-0094 §2, 2026-10-29): `M … L …` corners where each one shares an x or a y with the one before. */
  async function expectOrthogonal(line: Locator): Promise<void> {
    await expect(line).toHaveAttribute('d', /^M [\d.-]+ [\d.-]+( L [\d.-]+ [\d.-]+)+$/);
    const numbers = ((await line.getAttribute('d')) ?? '').match(/-?\d+(\.\d+)?/g)?.map(Number) ?? [];
    for (let i = 2; i < numbers.length; i += 2) expect(numbers[i] === numbers[i - 2] || numbers[i + 1] === numbers[i - 1]).toBe(true);
  }

  test('an arrow switched to straight in the panel is drawn with right angles and stays so after a reload', async ({ page }) => {
    const world = await seedWorkspace();
    const id = await statusIds(world);
    const [from, to] = [id('Nuevo'), id('En progreso')];
    await signIn(page, world.agent);
    await openEditor(page);
    await openCanvas(page);
    await expect(edge(page, from, to).locator('.edge__line')).toHaveAttribute('d', / C /);
    await choose(page, from, to);
    const put = styled(page, from, to);
    await panel(page).locator('[data-part="edge-shape"] select').selectOption('straight');
    expect((await put).status()).toBe(204);
    await expectOrthogonal(edge(page, from, to).locator('.edge__line'));
    // Arriving on the top of the target makes the arrow bend: still only horizontal and vertical runs, never a diagonal.
    const pinned = styled(page, from, to);
    await panel(page).locator('[data-part="edge-to-anchor"] select').selectOption('top-center');
    expect((await pinned).status()).toBe(204);
    await expectOrthogonal(edge(page, from, to).locator('.edge__line'));

    await reopen(page);
    await expectOrthogonal(edge(page, from, to).locator('.edge__line'));
    await choose(page, from, to);
    await expect(panel(page).locator('[data-part="edge-shape"] select')).toHaveValue('straight');
    expect((await world.asAgent.workflowCanvasRead(world.productId)).edges).toEqual([{ fromStatusId: from, toStatusId: to, shape: 'straight', fromAnchor: null, toAnchor: 'top-center' }]);
  });

  test('the arrow of a step being created shows while its panel is open and goes on cancel, storing nothing', async ({ page }) => {
    const world = await seedWorkspace();
    const id = await statusIds(world);
    await signIn(page, world.agent);
    await openEditor(page);
    await openCanvas(page);
    const writes = recordWrites(page);
    const provisional = modal(page).locator('[data-part="provisional-edge"]');

    await modal(page).locator('[data-part="new-step"]').click();
    await panel(page).locator('[data-part="origin"] select').selectOption(id('Nuevo'));
    await expect(provisional).toHaveCount(0);
    await panel(page).locator('[data-part="target"] select').selectOption(id('Cerrado'));
    await expect(provisional).toBeVisible();
    await expect(provisional).toHaveAttribute('data-edge', `${id('Nuevo')}>${id('Cerrado')}`);
    await panel(page).locator('[data-part="target"] select').selectOption(id('Esperando cliente'));
    await expect(provisional).toHaveAttribute('data-edge', `${id('Nuevo')}>${id('Esperando cliente')}`);

    await panel(page).locator('[data-part="close-panel"]').click();
    await expect(panel(page)).toBeHidden();
    await expect(provisional).toHaveCount(0);
    await expect(edge(page, id('Nuevo'), id('Esperando cliente'))).toHaveCount(0);
    await page.waitForLoadState('networkidle');
    expect(writes).toEqual([]);

    // Back on the list, the draft did not gain the step.
    await page.keyboard.press('Escape');
    await expect(modal(page)).toBeHidden();
    await expect(page.locator(`li[data-edge="${id('Nuevo')}>${id('Esperando cliente')}"]`)).toHaveCount(0);
    await expect(changes(page)).toHaveText('Sin cambios');
  });
});
