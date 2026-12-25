import type { Locator } from '@playwright/test';

/**
 * Presses an action of a table row. A row with three or more actions keeps one in sight and the rest behind its «⋯» menu (named `menuLabel`), so the menu is opened first when the
 * action is not in sight. Whether it is in sight is decided only once the row shows the action or its menu: a row still loading shows neither, and a check made then would be a stale
 * snapshot that opens the menu for an action that was about to appear in sight. Both stay locators, re-read by every call, never element handles kept across a re-render.
 */
export async function pressRowAction(row: Locator, name: string, menuLabel: string): Promise<void> {
  const action = row.getByRole('button', { name, exact: true });
  const menu = row.getByRole('button', { name: menuLabel, exact: true });
  await action.or(menu).first().waitFor({ state: 'visible' });
  if (!(await action.isVisible())) await openRowMenu(row, menuLabel);
  await action.click();
}

/** Opens the «⋯» menu of a row, brought into sight first: a menu laid over the page closes when the page scrolls, which is what a click on a row out of sight makes it do. */
export async function openRowMenu(row: Locator, menuLabel: string): Promise<void> {
  const menu = row.getByRole('button', { name: menuLabel, exact: true });
  await menu.scrollIntoViewIfNeeded();
  await menu.click();
}
