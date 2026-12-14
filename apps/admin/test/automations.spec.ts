import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { message } from './support/messages';
import { seedWorkspace, signIn } from './support/seed';

const ACK_RULE = 'Acuse de recibo';
const ESC_RULE = 'Aviso al derivar';

const openAutomations = async (page: Page): Promise<void> => {
  const world = await seedWorkspace();
  await signIn(page, world.agent);
  await page.goto('/product/automations');
  await expect(page.getByRole('heading', { level: 1, name: message('config.automations.title') })).toBeVisible();
};
const rows = (page: Page): Locator => page.locator('[data-part="automation-rule"]');
const rowOf = (page: Page, name: string): Locator => rows(page).filter({ hasText: name });
const menuButton = (row: Locator, name: string): Locator => row.getByRole('button', { name: message('config.moreActionsOf', { name }) });
/** Two frames: what the page does once an answer arrived has been done by the time the test looks. */
const settled = (page: Page): Promise<unknown> => page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));

/** The contrast of the two colors `rgb()` the browser computed (WCAG relative luminance). */
function contrast(first: string, second: string): number {
  const luminance = (color: string): number => {
    const [r = 0, g = 0, b = 0] = (color.match(/[\d.]+/g) ?? []).map(Number).map((part) => part / 255).map((part) => (part <= 0.03928 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const [light, dark] = [luminance(first), luminance(second)].sort((a, b) => b - a) as [number, number];
  return (light + 0.05) / (dark + 0.05);
}
const inkOnGround = async (text: Locator, ground: Locator): Promise<number> =>
  Promise.all([text.evaluate((element) => getComputedStyle(element).color), ground.evaluate((element) => getComputedStyle(element).backgroundColor)]).then(([ink, ground]) => contrast(ink ?? '', ground ?? ''));

/** Automation rules of a product (ADR-0085 §10): list, editor and run history. */
test.describe('automation rules of a product', () => {
  test('lists pre-created customer notice rules @critical', async ({ page }) => {
    const world = await seedWorkspace();
    await signIn(page, world.agent);
    await page.goto('/product/automations');
    await expect(page.getByRole('heading', { level: 1, name: message('config.automations.title') })).toBeVisible();
    await expect(page.locator('[data-part="automation-rule"]').filter({ hasText: 'Acuse de recibo' })).toBeVisible();
    await expect(page.locator('[data-part="automation-rule"]').filter({ hasText: 'Aviso al derivar' })).toBeVisible();
  });

  test('creates a new event rule from the editor', async ({ page }) => {
    const world = await seedWorkspace();
    await signIn(page, world.agent);
    await page.goto('/product/automations');
    await expect(page.getByRole('heading', { level: 1, name: message('config.automations.title') })).toBeVisible();
    const ruleName = `Regla E2E ${world.prefix}`;

    await page.getByRole('button', { name: message('config.automations.add') }).click();
    const editor = page.locator('[data-part="automation-rule-editor"]');
    await expect(editor).toBeVisible();
    await editor.getByLabel(message('config.automations.editor.name')).fill(ruleName);
    await editor.getByRole('button', { name: message('common.save') }).click();
    await expect(editor).toHaveCount(0);
    const row = page.locator('[data-part="automation-rule"]').filter({ hasText: ruleName });
    await expect(row).toBeVisible();
    await expect(row.getByRole('switch')).not.toBeChecked();
  });

  test('says what a rule needs at its field, and stops saying it once it is right', async ({ page }) => {
    await openAutomations(page);
    await page.getByRole('button', { name: message('config.automations.add') }).click();
    const editor = page.locator('[data-part="automation-rule-editor"]');
    const name = editor.getByLabel(message('config.automations.editor.name'));
    await editor.getByRole('button', { name: message('common.save') }).click();
    await expect(name).toBeFocused();
    await expect(name).toBeInViewport();
    await expect(name).toHaveAccessibleDescription(message('config.automations.editor.validation.name'));
    await name.fill('Regla con nombre');
    await expect(editor.getByText(message('config.automations.editor.validation.name'))).toHaveCount(0);
  });

  test('opens a rule by its name and goes back to the list, asking first when there are unsaved changes', async ({ page }) => {
    await openAutomations(page);
    const editor = page.locator('[data-part="automation-rule-editor"]');
    const name = editor.getByLabel(message('config.automations.editor.name'));
    const question = page.getByRole('dialog', { name: message('config.unsavedChanges.title') });

    await test.step('without changes the back of the browser returns to the list', async () => {
      await page.getByRole('link', { name: ACK_RULE, exact: true }).click();
      await expect(page).toHaveURL(/\/product\/automations\?rule=/);
      await expect(name).toHaveValue(ACK_RULE);
      await page.goBack();
      await expect(page).toHaveURL(/\/product\/automations$/);
      await expect(rowOf(page, ACK_RULE)).toBeVisible();
    });

    await test.step('with changes it asks, and staying keeps the address and what was typed', async () => {
      await page.getByRole('link', { name: ACK_RULE, exact: true }).click();
      await name.fill('Otro nombre');
      await page.evaluate(() => history.back());
      await expect(question).toBeVisible();
      await question.getByRole('button', { name: message('config.unsavedChanges.stay') }).click();
      await expect(question).toHaveCount(0);
      await expect(name).toHaveValue('Otro nombre');
      await expect(page).toHaveURL(/\?rule=/);
    });

    await test.step('discarding goes on to the list, which is in the history once', async () => {
      await editor.getByRole('button', { name: message('common.cancel') }).click();
      await question.getByRole('button', { name: message('config.unsavedChanges.leave') }).click();
      await expect(editor).toHaveCount(0);
      await expect(page).toHaveURL(/\/product\/automations$/);
      await expect(rowOf(page, ACK_RULE)).toBeVisible();
      await page.goForward();
      await expect(name).toHaveValue(ACK_RULE);
    });
  });

  test('duplicates a rule into a copy turned off, with the focus on it', async ({ page }) => {
    await openAutomations(page);
    const row = rowOf(page, ACK_RULE);
    await menuButton(row, ACK_RULE).click();
    await row.getByRole('menuitem', { name: message('config.automations.duplicate') }).click();
    const copyName = message('config.automations.copyName', { name: ACK_RULE });
    const copy = rows(page).last();
    await expect(copy).toContainText(copyName);
    await expect(copy.getByRole('switch', { name: copyName })).not.toBeChecked();
    await expect(menuButton(copy, copyName)).toBeFocused();
  });

  test('warns that a rule would change no status with the current flow, and saves it anyway when asked (ADR-0144 §4)', async ({ page }) => {
    const world = await seedWorkspace();
    await signIn(page, world.agent);
    await page.goto('/product/automations');
    const ruleName = `Regla E2E ${world.prefix}`;
    await page.getByRole('button', { name: message('config.automations.add') }).click();
    const editor = page.locator('[data-part="automation-rule-editor"]');
    await editor.getByLabel(message('config.automations.editor.name')).fill(ruleName);
    // A created ticket is «Nuevo», and no step goes from there to «Resuelto».
    await editor.locator('[data-part="automation-action-0"] select').first().selectOption('SET_STATUS');
    await editor.locator('[data-part="action-status"] select').selectOption({ label: 'Resuelto' });
    await editor.getByRole('button', { name: message('common.save') }).click();
    const warning = page.getByRole('dialog', { name: message('config.automations.statusWarning.title') });
    await expect(warning).toContainText(message('config.automations.statusWarning.suggestion.NO_TRANSITION'));
    await warning.getByRole('button', { name: message('config.automations.statusWarning.saveAnyway') }).click();
    await expect(editor).toHaveCount(0);
    await expect(rowOf(page, ruleName)).toBeVisible();
  });

  test('opens run history for a rule', async ({ page }) => {
    const world = await seedWorkspace();
    await signIn(page, world.agent);
    await page.goto('/product/automations');
    await expect(page.getByRole('heading', { level: 1, name: message('config.automations.title') })).toBeVisible();
    const row = page.locator('[data-part="automation-rule"]').filter({ hasText: 'Acuse de recibo' });
    await menuButton(row, 'Acuse de recibo').click();
    await row.getByRole('menuitem', { name: message('config.automations.runs.open') }).click();
    await expect(page.getByText(message('config.automations.runs.none'))).toBeVisible();
    await expect(page.getByRole('heading', { name: message('config.automations.runs.title', { name: 'Acuse de recibo' }) })).toBeVisible();
  });

  test('says the state of a rule in its switch and keeps the other actions in its menu', async ({ page }) => {
    await openAutomations(page);
    const row = rowOf(page, ACK_RULE);
    const toggle = row.getByRole('switch', { name: ACK_RULE });
    await expect(toggle).not.toBeChecked();
    await expect(toggle).toHaveText(message('config.automations.disabled'));
    await toggle.press('Space');
    await expect(toggle).toBeChecked();
    await expect(toggle).toHaveText(message('config.automations.enabled'));
    await expect(toggle).toBeFocused();
    await expect(row.getByRole('button', { name: message('config.automations.edit') })).toHaveCount(0);
    await expect(row.getByRole('button', { name: message('config.automations.delete') })).toHaveCount(0);

    await menuButton(row, ACK_RULE).click();
    await expect(row.getByRole('menuitem')).toHaveText([message('config.automations.runs.open'), message('config.automations.edit'), message('config.automations.duplicate'), message('config.automations.delete')]);
    await expect(row.getByRole('menu').getByRole('separator')).toBeVisible();

    await row.getByRole('menuitem', { name: message('config.automations.delete') }).click();
    await expect(page.locator('[data-part="automation-delete-dialog"]')).toContainText(ACK_RULE);
    await page.keyboard.press('Escape');
    await expect(page.locator('[data-part="automation-delete-dialog"]')).toHaveCount(0);
    await expect(rowOf(page, ACK_RULE)).toBeVisible();
  });

  test('reorders the rules and reaches every action from the keyboard, returning the focus', async ({ page }) => {
    await openAutomations(page);
    const row = rowOf(page, ACK_RULE);
    const trigger = menuButton(row, ACK_RULE);

    await test.step('the order controls answer the keyboard', async () => {
      await expect(rows(page).first()).toContainText(ACK_RULE);
      await row.locator('[data-part="automation-move-down"]').focus();
      await page.keyboard.press('Enter');
      await expect(rows(page).first()).toContainText(ESC_RULE);
      await expect(row.locator('[data-part="automation-move-down"]'), 'the focus stays on the control, so the rule can keep moving').toBeFocused();
      const count = await rows(page).count();
      for (let index = 2; index < count; index += 1) {
        await page.keyboard.press('Enter');
        await expect(rows(page).nth(index)).toContainText(ACK_RULE);
      }
      await expect(rows(page).last()).toContainText(ACK_RULE);
      await expect(row.locator('[data-part="automation-move-up"]'), 'at the end of the list the focus goes to the control that still works').toBeFocused();
      for (let index = count - 2; index >= 1; index -= 1) {
        await page.keyboard.press('Space');
        await expect(rows(page).nth(index)).toContainText(ACK_RULE);
        await expect(row.locator('[data-part="automation-move-up"]'), 'the focus is back before the next press').toBeFocused();
      }
      await page.keyboard.press('Space');
      await expect(rows(page).first()).toContainText(ACK_RULE);
    });

    await test.step('the arrows walk the menu and Escape gives the focus back', async () => {
      await trigger.focus();
      await page.keyboard.press('ArrowDown');
      await expect(row.getByRole('menuitem', { name: message('config.automations.runs.open') })).toBeFocused();
      await page.keyboard.press('End');
      await expect(row.getByRole('menuitem', { name: message('config.automations.delete') })).toBeFocused();
      await page.keyboard.press('Escape');
      await expect(row.getByRole('menu')).toHaveCount(0);
      await expect(trigger).toBeFocused();
    });

    await test.step('closing the run history gives the focus back to the menu button', async () => {
      await page.keyboard.press('ArrowDown');
      await page.keyboard.press('Enter');
      await expect(page.getByRole('heading', { name: message('config.automations.runs.title', { name: ACK_RULE }) })).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(page.getByRole('heading', { name: message('config.automations.runs.title', { name: ACK_RULE }) })).toHaveCount(0);
      await expect(trigger).toBeFocused();
    });

    await test.step('cancelling a delete gives the focus back to the menu button', async () => {
      await page.keyboard.press('ArrowDown');
      await page.keyboard.press('End');
      await page.keyboard.press('Enter');
      await expect(page.locator('[data-part="automation-delete-dialog"]')).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(page.locator('[data-part="automation-delete-dialog"]')).toHaveCount(0);
      await expect(trigger).toBeFocused();
    });
  });

  for (const [name, focused] of [['its own row', ACK_RULE], ['the other row', ESC_RULE]] as const) {
    test(`leaves the focus on the menu of ${name} when the user moved there while the order was saved`, async ({ page }) => {
      await openAutomations(page);
      let release: () => void = () => undefined;
      const gate = new Promise<void>((resolve) => (release = resolve));
      await page.route(
        (url) => url.pathname.endsWith('/automation-rules/reorder'),
        async (route) => {
          await gate;
          await route.continue();
        },
      );
      const arrow = rowOf(page, ACK_RULE).locator('[data-part="automation-move-down"]');
      await arrow.focus();
      await page.keyboard.press('Enter');
      await expect(arrow).toBeDisabled();
      const elsewhere = menuButton(rowOf(page, focused), focused);
      await elsewhere.focus();
      release();
      await expect(rows(page).first()).toContainText(ESC_RULE);
      await expect(arrow).toBeEnabled();
      await settled(page);
      await expect(elsewhere).toBeFocused();
    });
  }

  test.describe('while the order is saved', () => {
    async function heldSave(page: Page): Promise<{ arrow: Locator; release: () => void }> {
      await openAutomations(page);
      let release: () => void = () => undefined;
      const gate = new Promise<void>((resolve) => (release = resolve));
      await page.route(
        (url) => url.pathname.endsWith('/automation-rules/reorder'),
        async (route) => {
          await gate;
          await route.continue();
        },
      );
      const arrow = rowOf(page, ACK_RULE).locator('[data-part="automation-move-down"]');
      await arrow.focus();
      await page.keyboard.press('Enter');
      await expect(arrow).toBeDisabled();
      return { arrow, release };
    }
    const saved = async (page: Page, arrow: Locator): Promise<void> => {
      await expect(rows(page).first()).toContainText(ESC_RULE);
      await expect(arrow).toBeEnabled();
      await settled(page);
    };

    for (const [name, spoil] of [
      ['was removed', (button: HTMLButtonElement): void => button.remove()],
      ['was disabled', (button: HTMLButtonElement): void => void (button.disabled = true)],
    ] as const) {
      test(`falls back to the arrow when what the user moved to ${name}`, async ({ page }) => {
        const { arrow, release } = await heldSave(page);
        await page.evaluate(() => {
          const button = document.createElement('button');
          button.id = 'moved-to';
          document.querySelector('.cfg')?.append(button);
          button.focus();
        });
        await page.locator('#moved-to').evaluate(spoil);
        release();
        await saved(page, arrow);
        await expect(arrow).toBeFocused();
      });
    }

    test('gives the focus back to the arrow after repeated presses on it while it is disabled', async ({ page }) => {
      await openAutomations(page);
      let release: () => void = () => undefined;
      const gate = new Promise<void>((resolve) => (release = resolve));
      await page.route(
        (url) => url.pathname.endsWith('/automation-rules/reorder'),
        async (route) => {
          await gate;
          await route.continue();
        },
      );
      const arrow = rowOf(page, ACK_RULE).locator('[data-part="automation-move-down"]');
      const box = await arrow.boundingBox();
      const [x, y] = [(box?.x ?? 0) + (box?.width ?? 0) / 2, (box?.y ?? 0) + (box?.height ?? 0) / 2];
      await page.mouse.click(x, y);
      await expect(arrow).toBeDisabled();
      await page.mouse.click(x, y);
      await page.mouse.click(x, y);
      release();
      await saved(page, arrow);
      await expect(arrow).toBeFocused();
      await expect(rows(page).nth(1), 'the presses on the disabled arrow moved nothing').toContainText(ACK_RULE);
    });

    test('leaves the focus on the page after a press on its blank space, which takes it', async ({ page }) => {
      const { arrow, release } = await heldSave(page);
      await page.locator('.cfg > .cfg__head h1').click();
      release();
      await saved(page, arrow);
      await expect(page.locator('main')).toBeFocused();
    });

    /** A blank place outside the page that cannot take the focus. */
    const addBlank = (page: Page): Promise<void> =>
      page.evaluate(() => {
        const blank = document.createElement('div');
        blank.id = 'blank';
        blank.style.cssText = 'position: fixed; inset: 0 auto auto 0; width: 40px; height: 40px; z-index: 9999';
        document.body.append(blank);
      });

    test('leaves the focus on nothing after a press on blank space outside the page', async ({ page }) => {
      const { arrow, release } = await heldSave(page);
      await addBlank(page);
      await page.locator('#blank').click();
      release();
      await saved(page, arrow);
      await expect(arrow).not.toBeFocused();
      expect(await page.evaluate(() => document.activeElement === document.body)).toBe(true);
    });

    test('gives the focus back to the arrow after a press on the scrollbar of the window', async ({ page }) => {
      const { arrow, release } = await heldSave(page);
      // Beyond the client box of <html>, where the scrollbar of the window lies: the event is built by hand, since a real press there would need the browser's own scrollbar in a headless run.
      await page.evaluate(() => document.documentElement.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'mouse', clientX: document.documentElement.clientWidth + 1, clientY: 1 })));
      release();
      await saved(page, arrow);
      await expect(arrow).toBeFocused();
    });

    test('gives the focus back to the arrow after a press on the overlay scrollbar of the window, which lies inside the client box of <html>', async ({ page }) => {
      const { arrow, release } = await heldSave(page);
      await page.evaluate(() => document.documentElement.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'mouse', clientX: document.documentElement.clientWidth - 2, clientY: 1 })));
      release();
      await saved(page, arrow);
      await expect(arrow).toBeFocused();
    });

    for (const overflow of ['visible', 'auto'] as const) {
      for (const side of ['right', 'bottom'] as const) {
        test(`a press on the ${side} border of a box with overflow ${overflow} is a press elsewhere, not a scrollbar`, async ({ page }) => {
          const { arrow, release } = await heldSave(page);
          await page.evaluate((chosen) => {
            const box = document.createElement('div');
            box.id = 'bordered';
            box.style.cssText = `position: fixed; inset: 0 auto auto 0; box-sizing: border-box; width: 120px; height: 120px; border: solid currentColor; border-width: 0 20px 20px 0; overflow: ${chosen}; z-index: 9999; background: white`;
            document.body.append(box);
          }, overflow);
          await (side === 'right' ? page.mouse.click(110, 40) : page.mouse.click(40, 110));
          release();
          await saved(page, arrow);
          await expect(arrow).not.toBeFocused();
          expect(await page.evaluate(() => document.activeElement === document.body)).toBe(true);
        });
      }
    }

    test('gives the focus back to the arrow after a press on the scrollbar of a nested scroller', async ({ playwright, baseURL }) => {
      // A headless browser hides its scrollbars unless told otherwise, and a real press needs a real one.
      const browser = await playwright.chromium.launch({ ignoreDefaultArgs: ['--hide-scrollbars'] });
      const context = await browser.newContext(baseURL === undefined ? {} : { baseURL });
      const page = await context.newPage();
      const { arrow, release } = await heldSave(page);
      const scroller = await page.evaluate(() => {
        const box = document.createElement('div');
        box.id = 'scroller';
        box.style.cssText = 'position: fixed; inset: 0 auto auto 0; width: 120px; height: 120px; overflow: scroll; z-index: 9999; background: white';
        box.innerHTML = '<div style="height: 600px; width: 600px"></div>';
        document.body.append(box);
        const { x, y, width } = box.getBoundingClientRect();
        return { barX: x + width - 5, y: y + 40, bar: box.offsetWidth - box.clientWidth };
      });
      expect(scroller.bar, 'the scroller has a real scrollbar in this run').toBeGreaterThan(0);
      const target = page.evaluate(() => new Promise<string>((resolve) => document.addEventListener('pointerdown', (press) => resolve((press.target as Element).id), { once: true, capture: true })));
      await page.mouse.move(scroller.barX, scroller.y);
      await page.mouse.down();
      await page.mouse.up();
      expect(await target, 'the press targets the scroller itself').toBe('scroller');
      release();
      await saved(page, arrow);
      await expect(arrow).toBeFocused();
      await browser.close();
    });

    test('gives the focus back to the arrow after a touch that may start a scroll', async ({ page }) => {
      const { arrow, release } = await heldSave(page);
      await addBlank(page);
      await page.locator('#blank').evaluate((blank) => blank.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch' })));
      release();
      await saved(page, arrow);
      await expect(arrow).toBeFocused();
    });
  });

  test('sends the focus to a button that is still there when the editor closes or a delete is confirmed', async ({ page }) => {
    await openAutomations(page);
    const add = page.getByRole('button', { name: message('config.automations.add') });
    const editor = page.locator('[data-part="automation-rule-editor"]');
    const openEditor = async (name: string): Promise<void> => {
      const row = rowOf(page, name);
      await menuButton(row, name).click();
      await row.getByRole('menuitem', { name: message('config.automations.edit') }).click();
      await expect(editor).toBeVisible();
    };
    const confirmDelete = async (name: string): Promise<void> => {
      const row = rowOf(page, name);
      await menuButton(row, name).click();
      await row.getByRole('menuitem', { name: message('config.automations.delete') }).click();
      await page.locator('dialog[open] [data-part="submit"]').click();
      await expect(row).toHaveCount(0);
    };

    await test.step('cancelling an edit returns to the menu button of its row', async () => {
      await openEditor(ESC_RULE);
      await editor.getByRole('button', { name: message('common.cancel') }).click();
      await expect(editor).toHaveCount(0);
      await expect(menuButton(rowOf(page, ESC_RULE), ESC_RULE)).toBeFocused();
    });
    await test.step('saving an edit returns to the menu button of its row', async () => {
      await openEditor(ESC_RULE);
      await editor.getByRole('button', { name: message('common.save') }).click();
      await expect(editor).toHaveCount(0);
      await expect(menuButton(rowOf(page, ESC_RULE), ESC_RULE)).toBeFocused();
    });
    await test.step('closing the editor of a new rule returns to «Nueva regla»', async () => {
      await add.click();
      await editor.getByRole('button', { name: message('common.cancel') }).click();
      await expect(editor).toHaveCount(0);
      await expect(add).toBeFocused();
    });
    await test.step('deleting a rule moves on to the next row', async () => {
      await expect(rows(page).nth(1)).toContainText(ESC_RULE);
      const next = await rows(page).nth(2).locator('.automations__name').innerText();
      await confirmDelete(ESC_RULE);
      await expect(menuButton(rowOf(page, next), next)).toBeFocused();
      await test.step('deleting the last row moves on to «Nueva regla», and so does emptying the list', async () => {
        const left = await rows(page).locator('.automations__name').allInnerTexts();
        for (const name of left.reverse()) {
          await confirmDelete(name);
          await expect(add).toBeFocused();
        }
        await expect(rows(page)).toHaveCount(0);
      });
    });
  });

  test('holds one raised sheet of rows of about 64 px at desktop width', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openAutomations(page);
    await expect(rows(page).first()).toBeVisible();
    const sheet = page.locator('.automations__list');
    expect(await sheet.evaluate((element) => getComputedStyle(element).boxShadow)).not.toBe('none');
    const heights = await rows(page).evaluateAll((items) => items.map((item) => item.getBoundingClientRect().height));
    expect(heights.length).toBeGreaterThan(1);
    for (const height of heights) {
      expect(height).toBeGreaterThanOrEqual(60);
      expect(height).toBeLessThanOrEqual(68);
    }
    const lefts = await rows(page).evaluateAll((items) => items.map((item) => item.querySelector('[role="switch"]')?.getBoundingClientRect().left));
    expect(new Set(lefts).size, 'the switches line up from row to row').toBe(1);
  });

  for (const width of [390, 320]) {
    test(`fits a ${width} px phone with no sideways scroll and targets of 44 px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      await openAutomations(page);
      const row = rowOf(page, ACK_RULE);
      await expect(row).toBeVisible();
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
      const sheetBox = await page.locator('.automations__list').boundingBox();
      expect((sheetBox?.x ?? 0) + (sheetBox?.width ?? Infinity)).toBeLessThanOrEqual(width);
      expect(await rows(page).evaluateAll((items) => items.every((item) => item.scrollWidth <= item.clientWidth)), 'no row overflows the sheet').toBe(true);
      const tracks = await rows(page).evaluateAll((items) => items.map((item) => Math.round(item.querySelector('[data-part="switch-track"]')?.getBoundingClientRect().left ?? -1)));
      expect(new Set(tracks).size, 'the switches line up from row to row').toBe(1);
      const targets = await row.locator('button').evaluateAll((buttons) => buttons.map((button) => button.getBoundingClientRect()).map(({ width: w, height: h }) => [w, h]));
      expect(targets).toHaveLength(4);
      for (const [w = 0, h = 0] of targets) {
        expect(w).toBeGreaterThanOrEqual(44);
        expect(h).toBeGreaterThanOrEqual(44);
      }
      const boxes = await rows(page).evaluateAll((items) => items.map((item) => [...item.querySelectorAll('button')].map((button) => button.getBoundingClientRect()).map(({ left, right }) => ({ left, right }))));
      for (const buttons of boxes) {
        for (const [index, button] of buttons.entries()) expect(button.left, 'the controls of a row do not overlap').toBeGreaterThanOrEqual(buttons[index - 1]?.right ?? 0);
        expect(buttons.at(-1)?.right ?? Infinity, 'the menu closes the row').toBeLessThanOrEqual(width);
      }

      await test.step('the menu of the last rule opens whole inside the window', async () => {
        const last = rows(page).last();
        await last.scrollIntoViewIfNeeded();
        await expect.poll(() => last.evaluate((element) => element.getBoundingClientRect().bottom <= window.innerHeight)).toBe(true);
        await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))); // the scroll event of the step above has been delivered, as it has for a person
        await last.locator('[data-part="automation-menu"]').click();
        const menu = last.getByRole('menu');
        await expect(menu).toBeVisible();
        const panel = await menu.boundingBox();
        expect(panel?.x ?? -1).toBeGreaterThanOrEqual(0);
        expect((panel?.x ?? 0) + (panel?.width ?? Infinity)).toBeLessThanOrEqual(width);
        expect((panel?.y ?? 0) + (panel?.height ?? Infinity)).toBeLessThanOrEqual(800);
        await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
      });
    });
  }

  test('keeps the sheet and the state legible in the dark theme', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'dark' });
    await openAutomations(page);
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    const row = rowOf(page, ACK_RULE);
    const sheet = page.locator('.automations__list');
    const toggle = row.getByRole('switch', { name: ACK_RULE });
    const word = toggle.locator('[data-part="switch-state"]');
    await expect(toggle).not.toBeChecked();
    expect(await inkOnGround(word, sheet), 'off').toBeGreaterThanOrEqual(4.5);
    await toggle.click();
    await expect(toggle).toBeChecked();
    expect(await inkOnGround(word, sheet), 'on').toBeGreaterThanOrEqual(4.5);
    const [surface, ground] = await page.locator('.automations__list').evaluate((element) => [getComputedStyle(element).backgroundColor, getComputedStyle(document.body).backgroundColor]);
    expect(surface).not.toBe(ground);
    expect(surface).not.toBe('rgb(255, 255, 255)');
  });
});
