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
      // The box shortens long names; its accessible name carries the whole one.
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
    await expect(edge.locator('[data-part="edge-label"]')).toHaveText(message('config.workflow.canvas.validator'));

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
