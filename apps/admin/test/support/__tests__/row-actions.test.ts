import type { Locator } from '@playwright/test';
import { describe, expect, it } from 'vitest';
import { pressRowAction } from '../row-actions';

const MENU = 'Más acciones de Facturación';
const yieldTurn = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

/**
 * A table row as Playwright's locators see it, re-read on every call: it shows nothing while it loads (for `loadingTurns` turns of the event loop), then its actions in sight, and the
 * others once its «⋯» menu is open. A click waits for its button as Playwright's does; `presses` records what was pressed. The row is out of sight: a press on its menu before it is
 * brought into sight scrolls the page, which closes the menu at once.
 */
function fakeRow({ inSight, inMenu, loadingTurns }: { inSight: string[]; inMenu: string[]; loadingTurns: number }) {
  let turns = 0;
  let menuInSight = false;
  let menuOpen = false;
  const presses: string[] = [];
  const ready = (): boolean => turns >= loadingTurns;
  const visible = (name: string): boolean => ready() && (name === MENU || inSight.includes(name) || (menuOpen && inMenu.includes(name)));
  const until = async (done: () => boolean): Promise<void> => {
    while (!done()) {
      turns += 1;
      await yieldTurn();
    }
  };
  const button = (names: string[]) => {
    const self = {
      isVisible: () => Promise.resolve(names.some(visible)),
      waitFor: async () => until(() => names.some(visible)),
      first: () => self,
      or: (other: { names: string[] }) => button([...names, ...other.names]),
      scrollIntoViewIfNeeded: async () => {
        await until(() => names.some(visible));
        if (names.includes(MENU)) menuInSight = true;
      },
      click: async () => {
        await until(() => names.some(visible));
        const name = names.find(visible) ?? '';
        presses.push(name);
        if (name === MENU) menuOpen = menuInSight;
      },
      names,
    };
    return self;
  };
  const row = { getByRole: (_role: string, { name }: { name: string }) => button([name]) } as unknown as Locator;
  return { row, presses };
}

describe('pressing an action of a table row', () => {
  it('presses an action in sight without opening the menu, even when the row is still loading at the press', async () => {
    const { row, presses } = fakeRow({ inSight: ['Renombrar'], inMenu: ['Archivar'], loadingTurns: 3 });
    await pressRowAction(row, 'Renombrar', MENU);
    expect(presses).toEqual(['Renombrar']);
  });

  it('opens the menu first for an action behind it, then presses the action', async () => {
    const { row, presses } = fakeRow({ inSight: ['Renombrar'], inMenu: ['Archivar'], loadingTurns: 3 });
    await pressRowAction(row, 'Archivar', MENU);
    expect(presses).toEqual([MENU, 'Archivar']);
  });
});
