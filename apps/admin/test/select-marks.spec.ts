import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { message } from './support/messages';
import { seedWorkspace, signIn } from './support/seed';

const detail = (page: Page): Locator => page.getByRole('region', { name: message('tickets.detail.label') });
const select = (page: Page, key: string): Locator => detail(page).getByLabel(message(key), { exact: true });
const asMe = (name: string): string => message('tickets.actions.assigneeMe', { name });

async function openTicket(page: Page): Promise<void> {
  const world = await seedWorkspace();
  const { number } = await world.openTicket({ body: 'No puedo iniciar sesión', subject: 'No puedo entrar', priority: 'HIGH' });
  await signIn(page, world.agent);
  await page.getByRole('row').filter({ hasText: number }).getByRole('link', { name: number }).click();
  await expect(detail(page).locator('[data-part="number"]')).toHaveText(number);
}

/** The words of each option of a select, as the system list and a screen reader get them. */
const optionTexts = (control: Locator): Promise<string[]> => control.evaluate((element) => [...(element as HTMLSelectElement).options].map((option) => option.text));

test.describe('a select in every browser', () => {
  test('keeps the words of its options alone, and is chosen by label as a native select', async ({ page }) => {
    await openTicket(page);
    const priority = select(page, 'tickets.actions.priority');
    const assignee = select(page, 'tickets.actions.assignee');
    await test.step('no kanji, tape code or initials join the words', async () => {
      expect(await optionTexts(priority)).toEqual(['URGENT', 'HIGH', 'NORMAL', 'LOW'].map((value) => message(`tickets.priority.${value}`)));
      expect(await optionTexts(assignee)).toContain(message('inbox.row.unassigned'));
      const status = await optionTexts(select(page, 'tickets.actions.status'));
      expect(status.join('')).not.toMatch(/[新進待止済閉]/u);
    });
    await test.step('choosing by label still reaches the API and shows', async () => {
      await priority.selectOption({ label: message('tickets.priority.URGENT') });
      await expect(priority).toHaveValue('URGENT');
      await assignee.selectOption({ label: asMe('Grace Hopper') });
      await expect(assignee).not.toHaveValue('');
      await assignee.selectOption({ label: message('inbox.row.unassigned') });
      await expect(assignee).toHaveValue('');
    });
  });
});

test.describe('a browser with no list of the panel', () => {
  test('keeps the system list: nothing of the panel is drawn over the select', async ({ page, browserName }) => {
    test.skip(browserName !== 'firefox', 'only an engine without base-select');
    await openTicket(page);
    const priority = select(page, 'tickets.actions.priority');
    expect(await priority.evaluate((element) => CSS.supports('appearance', 'base-select') || getComputedStyle(element).appearance)).toBe('none');
    await expect(priority.locator('button')).toBeHidden();
    await expect(priority.locator('[data-part="mark"]').first()).toBeHidden();
    expect((await priority.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(36);
  });
});

test.describe('the list of the panel', () => {
  test.skip(({ browserName }) => browserName !== 'chromium', 'only an engine with base-select');

  test('shows the mark of the chosen option in the closed select, and follows the model', async ({ page }) => {
    await openTicket(page);
    const priority = select(page, 'tickets.actions.priority');
    const chosen = priority.locator('selectedcontent');
    expect(await priority.evaluate((element) => getComputedStyle(element).appearance)).toBe('base-select');
    await expect(chosen).toHaveText(message('tickets.priority.HIGH'));
    await expect(chosen.locator('.tape--high')).toBeVisible();
    await priority.selectOption('URGENT');
    await expect(chosen).toHaveText(message('tickets.priority.URGENT'));
    await expect(chosen.locator('.tape--urgent')).toBeVisible();
    await expect(select(page, 'tickets.actions.assignee').locator('selectedcontent .agent-mark--nobody')).toBeVisible();
    const status = select(page, 'tickets.actions.status');
    await expect(status.locator('selectedcontent .seal--new')).toBeVisible();
    await test.step('a change of language reaches the closed select, not only its options', async () => {
      // The language is the agent's preference, at /profile (ADR-0102 §1.1, §5); back on the ticket the closed select speaks it.
      const chooseLocale = async (locale: 'es' | 'en'): Promise<void> => {
        await page.locator('[data-part="profile-link"]').first().click();
        await page.locator('[data-part="preferences"] [data-part="locale"] select').selectOption(locale);
        // The i18n module's cookie is what `setLocale` writes once the panel speaks the language: the same explicit signal both ways.
        await expect.poll(async () => (await page.context().cookies()).find((cookie) => cookie.name === 'tasuke_locale')?.value).toBe(locale);
        await page.goBack();
      };
      await chooseLocale('en');
      const anyLanguage = page.locator('#ticket-priority selectedcontent'); // the names that find it above change with the language too
      await expect(anyLanguage).toHaveText('Urgent');
      await expect(anyLanguage.locator('.tape--urgent')).toBeVisible();
      await chooseLocale('es');
      await expect(chosen).toHaveText(message('tickets.priority.URGENT'));
    });
    await test.step('a status the API moved shows its own seal', async () => {
      await status.selectOption({ label: 'En progreso' });
      await expect(status.locator('selectedcontent .seal--open')).toBeVisible();
      await expect(status.locator('selectedcontent')).toHaveText('En progreso');
    });
  });

  test('opens with the mouse, shows a mark on each option and takes the choice', async ({ page }) => {
    await openTicket(page);
    const assignee = select(page, 'tickets.actions.assignee');
    await assignee.click();
    await expect(assignee.locator('option', { hasText: asMe('Grace Hopper') }).locator('[data-part="agent-mark"]')).toHaveAttribute('data-initials', 'GH');
    await assignee.locator('option', { hasText: asMe('Grace Hopper') }).click();
    await expect(assignee).not.toHaveValue('');
    await expect(assignee.locator('selectedcontent [data-part="agent-mark"]')).toHaveAttribute('data-initials', 'GH');
    await expect(assignee.locator('option').first()).toBeHidden();
  });

  test('works with the keyboard, and its keys are not the queue\'s', async ({ page }) => {
    await openTicket(page);
    const url = page.url();
    const priority = select(page, 'tickets.actions.priority');
    await priority.focus();
    await page.keyboard.press('Enter');
    await expect(priority.locator('option').first()).toBeVisible();
    await page.keyboard.press('j'); // typed in the list, not a move of the queue
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('Escape'); // closes the list, not the ticket
    await expect(priority.locator('option').first()).toBeHidden();
    await expect(priority).toBeFocused();
    await expect(priority).toHaveValue('HIGH');
    await expect(detail(page)).toBeVisible();
    expect(page.url()).toBe(url);
    await page.keyboard.press('Enter');
    await page.keyboard.press('ArrowUp'); // from Alta to Urgente, the first of the list
    await page.keyboard.press('Enter');
    await expect(priority).toHaveValue('URGENT');
  });

  test('says the word alone to assistive technology: a combobox, its value, and options named by their words', async ({ page }) => {
    await openTicket(page);
    const cdp = await page.context().newCDPSession(page);
    await select(page, 'tickets.actions.priority').focus();
    const { nodes } = await cdp.send('Accessibility.getFullAXTree') as { nodes: Array<{ role?: { value?: string }; name?: { value?: string }; value?: { value?: string }; ignored?: boolean }> };
    const shown = nodes.filter((node) => node.ignored !== true);
    // The label is drawn in capitals here, and Chromium reads the text as it is drawn.
    const box = shown.find((node) => node.role?.value === 'combobox' && node.name?.value?.toLowerCase() === message('tickets.actions.priority').toLowerCase());
    expect(box?.value?.value).toBe(message('tickets.priority.HIGH'));
    const options = shown.filter((node) => node.role?.value === 'option').map((node) => node.name?.value);
    for (const value of ['URGENT', 'HIGH', 'NORMAL', 'LOW']) expect(options).toContain(message(`tickets.priority.${value}`));
    expect(shown.some((node) => /^(URG|ALTA|NORM|BAJA|[新進待止済閉])$/u.test(node.name?.value ?? ''))).toBe(false);
  });

  test('draws a select with words alone the same way: its chosen word, no inner button, the list of the panel', async ({ page }) => {
    await openTicket(page);
    await detail(page).locator('[data-part="change-topic"]').click();
    const topic = page.getByRole('dialog').getByRole('combobox').first();
    expect(await topic.evaluate((element) => getComputedStyle(element).appearance)).toBe('base-select');
    await expect(topic.locator('button')).toHaveCount(0);
    expect((await topic.boundingBox())?.height ?? 0).toBeLessThanOrEqual(38);
    await topic.click();
    await topic.locator('option').nth(1).click();
    await expect(topic).not.toHaveValue('');
  });

  test('takes one stop of the Tab key: its inner button is not a second one', async ({ page }) => {
    await openTicket(page);
    await select(page, 'tickets.actions.priority').focus();
    await page.keyboard.press('Tab');
    await expect(select(page, 'tickets.actions.assignee')).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(select(page, 'tickets.actions.priority')).toBeFocused();
  });

  test('opens over a dialog without closing it, and Escape closes only the list', async ({ page }) => {
    await openTicket(page);
    await detail(page).locator('[data-part="change-topic"]').click();
    const dialog = page.getByRole('dialog');
    const topic = dialog.getByRole('combobox').first();
    await topic.click();
    const option = topic.locator('option').first();
    await expect(option).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(option).toBeHidden();
    await expect(dialog).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
  });

  test('shows the status the ticket is in when a move is refused or still on its way, never the one pressed', async ({ page }) => {
    const world = await seedWorkspace();
    const catalog = await world.asAgent.statusesRead(world.productId);
    const v1 = await world.asAgent.workflowsRead(world.productId, '1');
    const fromNew = v1.transitions.filter((edge) => edge.fromStatusId === catalog.defaultNewStatusId);
    const restricted = fromNew[0]!;
    const nameOf = (id: string): string => catalog.statuses.find((status) => status.id === id)!.name;
    const current = nameOf(catalog.defaultNewStatusId);
    const restrictedName = nameOf(restricted.toStatusId);
    await world.asAgent.workflowsPublish(world.productId, {
      basedOnVersion: 1,
      transitions: v1.transitions.map((edge) => ({ fromStatusId: edge.fromStatusId, toStatusId: edge.toStatusId, validators: edge.validators, conditions: edge === restricted ? { ...edge.conditions, assigneeOnly: true } : edge.conditions })),
    });
    const { number } = await world.openTicket({ body: 'Un movimiento que el flujo rechaza', subject: 'Rechazo' });
    await signIn(page, world.agent);
    await page.getByRole('row').filter({ hasText: number }).getByRole('link', { name: number }).click();
    const status = select(page, 'tickets.actions.status');
    const chosen = status.locator('selectedcontent');
    await expect(chosen).toHaveText(current);

    await test.step('a move still on its way shows the status the ticket is in', async () => {
      let release = (): void => undefined;
      const held = new Promise<void>((resolve) => {
        release = resolve;
      });
      await page.route('**/api/tickets/*/transitions', async (route) => {
        await held;
        await route.continue();
      });
      await status.click();
      await status.locator('option', { hasText: restrictedName }).click();
      await expect(status).toBeDisabled();
      await expect(chosen).toHaveText(current);
      await expect(chosen.locator('.seal--new')).toBeVisible();
      release();
    });

    await test.step('a move the API refused goes back to the status and the seal of the ticket', async () => {
      await expect(detail(page).locator('[data-part="refused-moves"]')).toContainText(message('errors.TRANSITION_NOT_ALLOWED'));
      await expect(status).toBeEnabled();
      await expect(chosen).toHaveText(current);
      await expect(chosen.locator('.seal--new')).toBeVisible();
      await expect(status.locator('option:checked')).toHaveText(current);
    });

    await test.step('an assignment by script, with no render of the panel, is mirrored by the browser', async () => {
      await status.evaluate((element) => {
        const control = element as HTMLSelectElement;
        control.value = control.options[1]!.value;
      });
      await expect(chosen).not.toHaveText(current);
      await status.evaluate((element, statusId) => {
        (element as HTMLSelectElement).value = statusId;
      }, catalog.defaultNewStatusId);
      await expect(chosen).toHaveText(current);
      await expect(chosen.locator('.seal--new')).toBeVisible();
    });
  });

  test('keeps long, disabled and empty options in reach, and 44 px in a phone-sized window', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openTicket(page);
    const priority = select(page, 'tickets.actions.priority');
    await priority.evaluate((element) => {
      const options = (element as HTMLSelectElement).options;
      options[0]!.querySelector('.select-mark__word')!.textContent = 'Una opción con un nombre muy largo que no cabe en una sola línea de la lista del panel '.repeat(2);
      options[3]!.disabled = true; // Baja: another option than the current one
    });
    await priority.click();
    const first = priority.locator('option').first();
    await expect(first).toBeVisible();
    const box = await first.boundingBox();
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
    expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(390);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await test.step('a disabled option is no choice, and the value stays', async () => {
      await priority.locator('option').nth(3).click({ force: true });
      await expect(priority).toHaveValue('HIGH');
      await page.keyboard.press('Escape');
    });
    await test.step('the empty option of a placeholder can be seen and chosen', async () => {
      await detail(page).locator('[data-part="change-topic"]').click();
      const topic = page.getByRole('dialog').getByRole('combobox').first();
      await topic.click();
      const empty = topic.locator('option').first();
      await expect(empty).toHaveText(message('tickets.topic.none'));
      expect((await empty.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
      await topic.locator('option').nth(1).click();
      await expect(topic).not.toHaveValue('');
      await topic.click();
      await empty.click();
      await expect(topic).toHaveValue('');
      await expect(empty).toBeHidden();
    });
  });
});

test.describe('on a touch screen', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });
  test.skip(({ browserName }) => browserName !== 'chromium', 'Firefox has no phone emulation, and no base-select');

  test('keeps the phone\'s own picker: no list of the panel, and the select chosen as before', async ({ page }) => {
    await openTicket(page);
    const priority = select(page, 'tickets.actions.priority');
    expect(await priority.evaluate((element) => getComputedStyle(element).appearance)).toBe('none');
    await expect(priority.locator('button')).toBeHidden();
    await priority.selectOption({ label: message('tickets.priority.URGENT') });
    await expect(priority).toHaveValue('URGENT');
  });
});

test.describe('the pickers of an inbox row', () => {
  test('wear the marks beside the words', async ({ page }) => {
    const world = await seedWorkspace();
    const { id, number } = await world.openTicket({ body: 'Otro ticket', subject: 'Otro' });
    await world.asAgent.ticketsAssign(id, { agentId: world.agent.id }); // a ticket nobody has offers to take it instead
    await signIn(page, world.agent);
    const row = page.getByRole('row').filter({ hasText: number });
    await row.locator('[data-part="assignee-picker"]').click();
    const choices = page.locator('[data-part="picker-assign-target"]');
    await expect(choices.first()).toBeVisible();
    await expect(choices.first().locator('[data-part="agent-mark"]')).toHaveAttribute('data-initials', 'GH');
    await expect(choices.last().locator('.agent-mark--nobody')).toBeVisible();
    await expect(choices.last()).toHaveText(message('inbox.row.unassigned'));
  });
});
