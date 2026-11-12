import { copy, expect, test } from './support/fixtures.ts';

test.describe('the launcher', () => {
  test('opens from the keyboard, keeps focus inside the panel, and Escape returns focus to the button @critical', async ({ host }) => {
    const { page, launcher } = host;
    await host.open();
    const button = launcher.locator('[part~="launcher-button"]');
    await expect(button).toHaveAccessibleName(copy('launcher.open'));
    await button.focus();
    await page.keyboard.press('Enter');
    const dialog = launcher.getByRole('dialog', { name: copy('launcher.title') });
    await expect(dialog).toBeVisible();
    await expect(button).toHaveAttribute('aria-expanded', 'true');
    await expect(button).toHaveAccessibleName(copy('launcher.close'));
    await expect(launcher.getByRole('button', { name: copy('common.close'), exact: true })).toBeFocused();

    // The page behind is inert: tabbing around never reaches the host's own button.
    for (let step = 0; step < 8; step += 1) {
      await page.keyboard.press('Tab');
      await expect(page.locator('#host-button')).not.toBeFocused();
    }

    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(button).toBeFocused();
    await expect(button).toHaveAttribute('aria-expanded', 'false');
  });

  test('closes from its close button and from a click outside the panel', async ({ host }) => {
    const { page, launcher } = host;
    await host.open();
    const dialog = launcher.getByRole('dialog', { name: copy('launcher.title') });
    await launcher.getByRole('button', { name: copy('launcher.open') }).click();
    await launcher.getByRole('button', { name: copy('common.close'), exact: true }).click();
    await expect(dialog).toBeHidden();
    await launcher.getByRole('button', { name: copy('launcher.open') }).click();
    await expect(dialog).toBeVisible();
    await page.mouse.click(20, 20);
    await expect(dialog).toBeHidden();
  });

  // ADR-0107 point 8: a pill that says «Ayuda», with the count of the requests waiting for the customer.
  test('is a pill that says «Ayuda» and counts the requests waiting for the customer', async ({ host }) => {
    const { launcher, panel } = host;
    await host.open();
    const pill = launcher.locator('[part~="launcher-button"]');
    await expect(pill).toHaveText(copy('launcher.pill'));
    const box = await pill.boundingBox();
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
    expect(box?.width ?? 0).toBeGreaterThan(box?.height ?? 0);
    await pill.click();
    await panel.getByRole('button', { name: copy('myTickets.newTicket') }).click();
    await panel.getByLabel(copy('newTicket.message')).fill('Algo no funciona.');
    await panel.getByRole('button', { name: copy('newTicket.submit') }).click();
    await panel.getByRole('button', { name: copy('newTicket.sent.view') }).click(); // from the confirmation (ADR-0107 point 9)
    await expect(panel.locator('[part~="letter-customer"]')).toBeVisible();
    const created = (await host.events()).find((event) => event.type === 'tasuke:ticket-created')?.detail as { ticketId: string };
    await host.control(`/tickets/${created.ticketId}/category`, { category: 'WAITING_CUSTOMER' });
    await launcher.getByRole('button', { name: copy('common.close'), exact: true }).click();
    await expect(pill.locator('[part~="launcher-count"]')).toHaveText('1');
    await expect(pill).toHaveAccessibleName(copy('launcher.openWaitingOne'));
  });

  test('is a panel of about 380 px on a desktop, beside the page', async ({ host }) => {
    await host.page.setViewportSize({ width: 1280, height: 800 });
    await host.open();
    await host.launcher.getByRole('button', { name: copy('launcher.open') }).click();
    const box = await host.panel.boundingBox();
    expect(box?.width).toBe(380);
    expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(1280 - 16);
  });

  test('takes the whole screen on a phone, with no sideways scroll at 320 px', async ({ host }) => {
    for (const width of [390, 320]) {
      await host.page.setViewportSize({ width, height: 844 });
      await host.open();
      await host.launcher.getByRole('button', { name: copy('launcher.open') }).click();
      await expect.poll(async () => host.panel.boundingBox().then((box) => box && { x: box.x, y: Math.round(box.y), width: box.width, height: Math.round(box.height) })).toEqual({ x: 0, y: 0, width, height: 844 }); // once the opening has settled
      await host.panel.getByRole('button', { name: copy('myTickets.newTicket') }).click();
      const overflow = await host.panel.evaluate((panel) => panel.querySelector('[part~="panel-body"]')?.scrollWidth ?? 0);
      expect(overflow).toBeLessThanOrEqual(width);
    }
  });
});
