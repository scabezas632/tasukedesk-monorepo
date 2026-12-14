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
/** «Nueva regla», from a template or from a trigger alone. */
const startRule = async (page: Page, start: string): Promise<Locator> => {
  await page.getByRole('button', { name: message('config.automations.add') }).click();
  await page.locator('[data-part="rule-start"]').getByText(start, { exact: true }).click(); // the line of a template can hold the name of a trigger
  const editor = page.locator('[data-part="automation-rule-editor"]');
  await expect(editor).toBeVisible();
  return editor;
};
const step = (editor: Locator, name: string): Locator => editor.locator('[data-part="rule-step"]').filter({ has: editor.page().locator('[data-part="step-title"]', { hasText: new RegExp(`^${name}$`) }) });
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
  /** A copy of a rule, so its trigger has two and there is an order to change. */
  const COPY_RULE = message('config.automations.copyName', { name: ACK_RULE });
  /** By its whole name: the triggers of a ticket that was moved or split start with the same words. */
  const group = (page: Page): Locator => page.getByRole('region', { name: message('config.automations.trigger.event.TICKET_CREATED'), exact: true });
  const openWithCopy = async (page: Page): Promise<Locator> => {
    await openAutomations(page);
    await menuButton(rowOf(page, ACK_RULE), ACK_RULE).click();
    await page.getByRole('menuitem', { name: message('config.automations.duplicate') }).click();
    const trigger = menuButton(group(page), COPY_RULE);
    await expect(trigger).toBeFocused();
    return trigger;
  };
  const order = (page: Page): Locator => group(page).locator('[data-part="automation-name"]');

  test('lists the rules by what triggers them, each one said in a sentence', async ({ page }) => {
    await openAutomations(page);
    await expect(rowOf(page, ACK_RULE).locator('[data-part="automation-sentence"]')).toContainText(message('config.automations.sentence.customerSees'));
    await expect(order(page)).toHaveText([ACK_RULE]);
    const escalation = page.getByRole('region', { name: message('config.automations.trigger.event.ESCALATION_CREATED') });
    await expect(escalation.locator('[data-part="automation-name"]')).toHaveText([ESC_RULE]);
  });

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

    const editor = await startRule(page, message('config.automations.eventName.TICKET_CREATED'));
    await editor.getByLabel(message('config.automations.editor.name')).fill(ruleName);
    await editor.getByRole('button', { name: message('config.automations.editor.addAction') }).click();
    await editor.locator('[data-part="pick-SET_PRIORITY"]').click();
    await expect(editor.locator('[data-part="rule-sentence"]')).toContainText(message('config.automations.trigger.event.TICKET_CREATED'));
    await editor.getByRole('button', { name: message('common.save') }).click();
    await expect(editor).toHaveCount(0);
    const row = page.locator('[data-part="automation-rule"]').filter({ hasText: ruleName });
    await expect(row).toBeVisible();
    await expect(row.getByRole('switch')).not.toBeChecked();
  });

  test('starts from a template, which asks for what it cannot know and shows the notice as the customer gets it', async ({ page }) => {
    await openAutomations(page);
    const editor = await startRule(page, message('config.automations.start.template.topicPriority.title'));
    await editor.getByRole('button', { name: message('common.save') }).click();
    await expect(step(editor, message('config.automations.steps.if'))).toContainText(message('config.automations.editor.validation.condition'));
    await page.goBack();
    await page.locator('[data-part="rule-start"]').getByRole('link', { name: message('config.automations.start.template.acknowledgement.title') }).click();
    await step(editor, message('config.automations.steps.then')).click();
    const text = editor.getByRole('textbox', { name: message('config.automations.editor.noticeTemplate') });
    await text.fill('Hola ');
    await editor.getByRole('button', { name: message('config.automations.text.field.contactFirstName') }).click();
    await expect(text).toHaveValue('Hola {{contact.firstName}}');
    await expect(editor.locator('[data-part="text-preview"]')).toContainText(`Hola ${message('config.satisfactionSurvey.sample.firstName')}`);
  });

  test('says what a rule needs at its field, and stops saying it once it is right', async ({ page }) => {
    await openAutomations(page);
    const editor = await startRule(page, message('config.automations.start.template.closeSolved.title'));
    await editor.getByLabel(message('config.automations.editor.name')).fill('');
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
      await editor.getByRole('button', { name: message('config.automations.backToAll') }).click();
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
    const copy = rowOf(page, copyName);
    await expect(copy, 'a copy goes last among the rules of its trigger').toHaveText(new RegExp(`^2`));
    await expect(copy.getByRole('switch', { name: copyName })).not.toBeChecked();
    await expect(menuButton(copy, copyName)).toBeFocused();
  });

  test('warns that a rule would change no status with the current flow, and saves it anyway when asked (ADR-0144 §4)', async ({ page }) => {
    const world = await seedWorkspace();
    await signIn(page, world.agent);
    await page.goto('/product/automations');
    const ruleName = `Regla E2E ${world.prefix}`;
    const editor = await startRule(page, message('config.automations.eventName.TICKET_CREATED'));
    await editor.getByLabel(message('config.automations.editor.name')).fill(ruleName);
    // A created ticket is «Nuevo», and no step goes from there to «Resuelto».
    await editor.getByRole('button', { name: message('config.automations.editor.addAction') }).click();
    await editor.locator('[data-part="pick-SET_STATUS"]').click();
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

  test('tries a rule on a ticket, before saving it and without changing the ticket (ADR-0148)', async ({ page }) => {
    const world = await seedWorkspace();
    const { id, number } = await world.openTicket({ body: 'I cannot pay', subject: 'Payment' });
    await signIn(page, world.agent);
    await page.goto('/product/automations');
    const editor = await startRule(page, message('config.automations.eventName.TICKET_CREATED'));
    await editor.getByRole('button', { name: message('config.automations.editor.addAction') }).click();
    await editor.locator('[data-part="pick-SET_PRIORITY"]').click();
    await editor.getByLabel(message('config.automations.runs.field.priority'), { exact: true }).selectOption({ label: message('tickets.priority.HIGH') });
    const addressOfRule = page.url();
    await editor.locator('[data-part="rule-try"]').click();
    const trial = editor.locator('[data-part="rule-trial"]');
    await expect(trial.getByRole('textbox')).toBeFocused();

    await page.keyboard.type('ZZZ-999999');
    await page.keyboard.press('Enter');
    await expect(trial.getByText(message('errors.AUTOMATION_TRIAL_TICKET_NOT_FOUND'))).toBeVisible();
    await trial.getByRole('textbox').fill(number.toLowerCase());
    await page.keyboard.press('Enter');
    await expect(trial.getByRole('status')).toHaveText(message('config.automations.trial.applies'));
    await expect(trial.locator('[data-part="trial-ticket"]')).toContainText(number);
    await expect(trial.locator('[data-part="trial-action"]')).toContainText([message('tickets.priority.HIGH')]);

    expect(page.url()).toBe(addressOfRule); // Enter tried the rule; it did not save it
    expect(await world.asAgent.ticketsGet(id)).toMatchObject({ priority: 'NORMAL' });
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

  test('reorders the rules of one trigger from the keyboard, with the focus on the menu of the rule', async ({ page }) => {
    const trigger = await openWithCopy(page);
    const choose = async (key: string): Promise<void> => {
      await page.keyboard.press('ArrowDown');
      await expect(page.getByRole('menuitem', { name: message(key), exact: true })).toBeFocused();
      await page.keyboard.press('Enter');
    };
    await choose('config.automations.moveUp');
    await expect(order(page)).toHaveText([COPY_RULE, ACK_RULE]);
    await expect(trigger).toBeFocused();
    await choose('config.automations.moveDown');
    await expect(order(page)).toHaveText([ACK_RULE, COPY_RULE]);
    await expect(trigger).toBeFocused();
    await expect(page.locator('[data-part="automation-moved"]')).toHaveText(message('config.automations.moved', { name: COPY_RULE, position: '2', count: '2' }));
  });

  test('reaches every action of a rule from the keyboard, returning the focus', async ({ page }) => {
    await openAutomations(page);
    const row = rowOf(page, ACK_RULE);
    const trigger = menuButton(row, ACK_RULE);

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
      await expect(page.getByRole('button', { name: message('config.automations.backToAll') })).toBeFocused();
      await page.keyboard.press('Enter');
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

  test.describe('while the order is saved', () => {
    /** Asks to move the copy up and holds the answer until `release`. */
    const heldMove = async (page: Page): Promise<() => void> => {
      let release: () => void = () => undefined;
      const gate = new Promise<void>((resolve) => (release = resolve));
      await page.route(
        (url) => url.pathname.endsWith('/automation-rules/reorder'),
        async (route) => {
          await gate;
          await route.continue();
        },
      );
      await openWithCopy(page);
      const asked = page.waitForRequest((request) => request.url().endsWith('/automation-rules/reorder'));
      await menuButton(group(page), COPY_RULE).click();
      await page.getByRole('menuitem', { name: message('config.automations.moveUp') }).click();
      await asked;
      return release;
    };
    const saved = async (page: Page): Promise<void> => {
      await expect(order(page)).toHaveText([COPY_RULE, ACK_RULE]);
      await settled(page);
    };

    for (const name of [ACK_RULE, COPY_RULE]) {
      test(`the user who went to the switch of «${name}» stays there`, async ({ page }) => {
        const release = await heldMove(page);
        const elsewhere = group(page).getByRole('switch', { name, exact: true });
        await elsewhere.focus();
        release();
        await saved(page);
        await expect(elsewhere).toBeFocused();
      });
    }

    test('a press on the blank space of the page is not undone', async ({ page }) => {
      const release = await heldMove(page);
      await page.locator('.cfg > .cfg__head h1').click();
      release();
      await saved(page);
      await expect(menuButton(group(page), COPY_RULE)).not.toBeFocused();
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
      await editor.getByRole('button', { name: message('config.automations.backToAll') }).click();
      await expect(editor).toHaveCount(0);
      await expect(menuButton(rowOf(page, ESC_RULE), ESC_RULE)).toBeFocused();
    });
    await test.step('saving an edit returns to the menu button of its row', async () => {
      await openEditor(ESC_RULE);
      await editor.getByRole('button', { name: message('common.save') }).click();
      await expect(editor).toHaveCount(0);
      await expect(menuButton(rowOf(page, ESC_RULE), ESC_RULE)).toBeFocused();
    });
    await test.step('going back from the start of a new rule returns to «Nueva regla»', async () => {
      await add.click();
      const back = page.getByRole('button', { name: message('config.automations.backToAll') });
      await expect(back).toBeFocused();
      await back.click();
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

  test('holds a raised sheet of rows of about 64 px for each trigger at desktop width', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openAutomations(page);
    await expect(rows(page).first()).toBeVisible();
    const shadows = await page.locator('.automations__list').evaluateAll((sheets) => sheets.map((sheet) => getComputedStyle(sheet).boxShadow));
    expect(shadows.length).toBeGreaterThan(1);
    expect(shadows).not.toContain('none');
    const heights = await rows(page).evaluateAll((items) => items.map((item) => item.getBoundingClientRect().height));
    expect(heights.length).toBeGreaterThan(1);
    for (const height of heights) {
      expect(height).toBeGreaterThanOrEqual(60);
      expect(height).toBeLessThanOrEqual(68);
    }
    const lefts = await rows(page).evaluateAll((items) => items.map((item) => item.querySelector('[role="switch"]')?.getBoundingClientRect().left));
    expect(new Set(lefts).size, 'the switches line up from row to row').toBe(1);
  });

  test('shows the steps of a rule on one screen of a phone and the detail of each on another', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 800 });
    await openAutomations(page);
    await page.getByRole('link', { name: ACK_RULE, exact: true }).click();
    const editor = page.locator('[data-part="automation-rule-editor"]');
    const action = step(editor, message('config.automations.steps.then'));
    const text = editor.getByRole('textbox', { name: message('config.automations.editor.noticeTemplate') });
    await expect(text).toBeHidden();
    await action.click();
    await expect(text).toBeVisible();
    await expect(action).toBeHidden();
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
    await editor.getByRole('button', { name: message('config.automations.steps.done') }).click();
    await expect(text).toBeHidden();
    await expect(action).toBeFocused();
  });

  for (const width of [390, 320]) {
    test(`fits a ${width} px phone with no sideways scroll and targets of 44 px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      await openAutomations(page);
      const row = rowOf(page, ACK_RULE);
      await expect(row).toBeVisible();
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
      const sheetEnds = await page.locator('.automations__list').evaluateAll((sheets) => sheets.map((sheet) => sheet.getBoundingClientRect().right));
      expect(Math.max(...sheetEnds)).toBeLessThanOrEqual(width);
      expect(await rows(page).evaluateAll((items) => items.every((item) => item.scrollWidth <= item.clientWidth)), 'no row overflows the sheet').toBe(true);
      const tracks = await rows(page).evaluateAll((items) => items.map((item) => Math.round(item.querySelector('[data-part="switch-track"]')?.getBoundingClientRect().left ?? -1)));
      expect(new Set(tracks).size, 'the switches line up from row to row').toBe(1);
      const targets = await row.locator('button').evaluateAll((buttons) => buttons.map((button) => button.getBoundingClientRect()).map(({ width: w, height: h }) => [w, h]));
      expect(targets, 'its switch and its menu').toHaveLength(2);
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
    const sheet = group(page).locator('.automations__list');
    const toggle = row.getByRole('switch', { name: ACK_RULE });
    const word = toggle.locator('[data-part="switch-state"]');
    await expect(toggle).not.toBeChecked();
    expect(await inkOnGround(word, sheet), 'off').toBeGreaterThanOrEqual(4.5);
    await toggle.click();
    await expect(toggle).toBeChecked();
    expect(await inkOnGround(word, sheet), 'on').toBeGreaterThanOrEqual(4.5);
    const [surface, ground] = await sheet.evaluate((element) => [getComputedStyle(element).backgroundColor, getComputedStyle(document.body).backgroundColor]);
    expect(surface).not.toBe(ground);
    expect(surface).not.toBe('rgb(255, 255, 255)');
  });
});
