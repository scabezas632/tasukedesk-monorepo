import { expect, test } from '@playwright/test';
import type { Locator } from '@playwright/test';
import { message } from './support/messages';
import { seedWorkspace, signIn } from './support/seed';

const LONG = 'Problemas al ingresar con la cuenta de la empresa después de cambiar la contraseña desde el correo';
const named = (index: number, max: number): string => `${String(index).padStart(2, '0')} ${LONG}`.slice(0, max).trim();

/** The rows of a list that are shorter than their own words, which then fall over the next row. */
async function cutRows(list: Locator): Promise<string[]> {
  await expect(list).toBeVisible();
  expect(await list.evaluate((element) => element.scrollHeight > element.clientHeight), 'the list is full: its rows only shrink then').toBe(true);
  return list.evaluate((element) =>
    [...element.children].flatMap((row) => {
      const words = row.querySelector('label');
      if (words === null) return ['a row without words'];
      const [height, needed] = [row.getBoundingClientRect().height, words.getBoundingClientRect().height];
      return needed > height ? [`${words.textContent?.slice(0, 2)}: ${needed} in ${height}`] : [];
    }),
  );
}

/**
 * The lists of choices with a height of their own scroll once they are full. Their rows have to keep the lines of a long name then: in a grid of a limited height a row shrinks to its
 * minimum, the height of a tap, and its words are written over the next one. Only a browser lays them out, so it is measured here.
 */
test('a full list of choices keeps every line of a long name', async ({ page }) => {
  const world = await seedWorkspace();
  for (let index = 1; index <= 14; index += 1) {
    await world.asAgent.topicsAdd(world.productId, { name: named(index, 100) });
    await world.asAgent.tagsAdd(world.productId, { name: named(index, 50) });
  }
  const ticket = await world.openTicket({ body: 'No puedo entrar' });
  await signIn(page, world.agent);

  await test.step('the topics of a quick reply', async () => {
    await page.goto('/product/quick-replies');
    await page.getByRole('button', { name: message('config.quickReplies.add') }).click();
    expect(await cutRows(page.locator('.qr-editor__topic-list'))).toEqual([]);
  });

  await test.step('the topics of an article', async () => {
    await page.goto('/dojo/articles/new');
    await page.locator('[data-part="article-topics-open"]').click();
    expect(await cutRows(page.locator('.topics__list'))).toEqual([]);
  });

  await page.setViewportSize({ width: 390, height: 844 }); // a tag has up to 50 characters: two lines on a phone

  await test.step('the tags of a ticket', async () => {
    await page.goto(`/inbox/${ticket.id}`);
    await page.getByRole('button', { name: message('tags.ticket.edit') }).first().click();
    expect(await cutRows(page.locator('[data-part="tag-choices"]'))).toEqual([]);
  });

  await test.step('the tags of a company', async () => {
    await page.goto(`/companies/${world.company}?tab=tags`);
    await page.locator('[data-part="edit-company-tags"]').click();
    expect(await cutRows(page.locator('[data-part="company-tag-choices"]'))).toEqual([]);
  });
});
