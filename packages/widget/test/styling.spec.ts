import { copy, expect, test } from './support/fixtures.ts';

test.describe('styling the widget from the host', () => {
  test('the public variables and ::part restyle it; the Tasuke look is the default', async ({ host }) => {
    await host.open();
    await host.launcher.getByRole('button', { name: copy('launcher.open') }).click();
    const action = host.panel.getByRole('button', { name: copy('myTickets.newTicket') });
    await expect(action).toHaveCSS('background-color', 'rgb(30, 58, 138)'); // Tasuke indigo
    await expect(action).toHaveCSS('border-radius', '10px');

    await host.open({ theme: true });
    await host.launcher.getByRole('button', { name: copy('launcher.open') }).click();
    await expect(action).toHaveCSS('background-color', 'rgb(194, 65, 12)');
    await expect(action).toHaveCSS('border-radius', '0px');
    await expect(action).toHaveCSS('font-family', 'Georgia, serif');
    await expect(host.panel).toHaveCSS('background-color', 'rgb(255, 253, 248)');
    await expect(host.panel.getByRole('heading', { name: copy('launcher.title') })).toHaveCSS('color', 'rgb(28, 25, 23)');
    await expect(host.launcher.locator('[part~="launcher-button"]')).toHaveCSS('border-radius', '8px'); // ::part(launcher-button)
  });

  test('Tasu belongs to the brand layer: brand="off" removes it and keeps the words', async ({ host }) => {
    await host.open();
    await host.launcher.getByRole('button', { name: copy('launcher.open') }).click();
    await expect(host.panel.locator('img[part~="tasu"]')).toBeVisible();
    await expect(host.panel.locator('img[part~="tasu"]')).toHaveAttribute('alt', '');

    await host.open({ brand: 'off' });
    await host.launcher.getByRole('button', { name: copy('launcher.open') }).click();
    await expect(host.panel.getByText(copy('myTickets.emptyTitle'))).toBeVisible();
    await expect(host.panel.locator('img')).toHaveCount(0);
  });

  test('host styles do not leak in, and the widget\'s do not leak out', async ({ host }) => {
    await host.open();
    await host.launcher.getByRole('button', { name: copy('launcher.open') }).click();
    const action = host.panel.getByRole('button', { name: copy('myTickets.newTicket') });
    await expect(action).toHaveCSS('text-transform', 'none'); // the host's `button { text-transform: uppercase }` stays outside
    await expect(action).toHaveCSS('letter-spacing', 'normal');
    await expect(host.page.locator('#host-button')).toHaveCSS('text-transform', 'uppercase');
    await expect(host.page.locator('body')).toHaveCSS('font-family', '"Courier New", monospace');
  });
});
