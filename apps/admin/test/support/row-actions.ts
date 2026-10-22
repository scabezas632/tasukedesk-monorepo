import type { Locator } from '@playwright/test';

/**
 * Presses an action of a table row. A row with three or more actions keeps one in sight and the rest behind its «⋯» menu (named `menuLabel`), so the menu is opened first when the
 * action is not in sight. A row that is still loading counts as "not in sight": the menu press waits for it, and the action is then pressed wherever it is.
 */
export async function pressRowAction(row: Locator, name: string, menuLabel: string): Promise<void> {
  const button = row.getByRole('button', { name, exact: true });
  if (!(await button.isVisible())) await row.getByRole('button', { name: menuLabel, exact: true }).click();
  await button.click();
}
