import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { deskPersonOf, dojoPersonOf } from './support/dojo';
import { message } from './support/messages';
import { picture } from './support/pictures';
import { png } from './support/png';
import { seedWorkspace, signIn } from './support/seed';

/** ADR-0170 §1, §9: an article from its first draft to the customers, and two people in it. With `E2E_SCREENSHOTS=1` it also writes pictures for design review (git-ignored). */
const part = (page: Page, name: string) => page.locator(`[data-part="${name}"]`);
const title = (page: Page) => page.getByLabel(message('dojo.article.title'), { exact: true });
const summary = (page: Page) => page.getByLabel(message('dojo.article.summary'), { exact: true });
const text = (page: Page) => page.getByRole('textbox', { name: message('dojo.article.text'), exact: true });
const press = (page: Page, key: string) => page.getByRole('button', { name: message(key), exact: true }).click();
const saveState = (page: Page) => part(page, 'article-save-state');
/** The topics of an article are chosen in a list that opens under its chips. */
const chooseTopic = async (page: Page, name: string): Promise<void> => {
  await page.locator('[data-part="article-topics-open"]').click();
  await page.getByRole('checkbox', { name, exact: true }).check();
  await page.locator('[data-part="article-topics-done"]').click();
};
/** Where the title, the line under it and each of `words` are on the sheet of an article, how many lines they take and the size of their letters. */
const measuresOf = (page: Page, view: 'written' | 'read', words: readonly string[]) =>
  part(page, `article-${view}`).evaluate(
    (root, { fields, body, words }) => {
      const sheet = (root.querySelector('.rich__sheet') ?? root).getBoundingClientRect();
      const measures: Record<string, readonly number[]> = { sheet: [Math.round(sheet.top), Math.round(sheet.width)] };
      for (const [name, selector] of Object.entries(fields)) {
        const field = root.querySelector(selector)!;
        const [{ top, left, height }, style] = [field.getBoundingClientRect(), getComputedStyle(field)];
        const edge = (side: 'Top' | 'Bottom' | 'Left') => parseFloat(style[`border${side}Width`]) + parseFloat(style[`padding${side}`]);
        measures[name] = [top - sheet.top + edge('Top'), left - sheet.left + edge('Left'), height - edge('Top') - edge('Bottom'), parseFloat(style.fontSize)].map(Math.round);
      }
      const written = document.createTreeWalker(root.querySelector(body)!, NodeFilter.SHOW_TEXT);
      for (let node = written.nextNode(); node !== null; node = written.nextNode()) {
        const word = node.textContent!.trim();
        if (!words.includes(word)) continue;
        const range = document.createRange();
        range.selectNodeContents(node);
        const lines = range.getClientRects();
        measures[word] = [lines[0]!.top - sheet.top, lines[0]!.left - sheet.left, new Set([...lines].map((line) => Math.round(line.top))).size, parseFloat(getComputedStyle(node.parentElement!).fontSize)].map(Math.round);
      }
      return measures;
    },
    {
      fields: view === 'written' ? { title: '[data-part="article-title"] textarea', summary: '[data-part="article-summary"] textarea' } : { title: '.paper__title', summary: '[data-part="article-summary"]' },
      body: view === 'written' ? '.rich__field' : '[data-part="article-body"]',
      words,
    },
  );
const openTab = (page: Page, name: 'details' | 'exam' | 'activity') => page.getByRole('tab', { name: message(`dojo.article.tabs.${name}`), exact: true }).click();

test('an author writes an article and an editor publishes it; its changes wait until they are published @critical', async ({ page, browser }) => {
  test.setTimeout(120_000);
  const world = await seedWorkspace();
  await signIn(page, await dojoPersonOf(world, 'Marta', 'AUTHOR'), /\/dojo$/);
  await expect(page.getByText(message('dojo.articles.empty.title'))).toBeVisible();
  await picture(page, 'dojo-articles-empty');

  await press(page, 'dojo.articles.add');
  await title(page).fill('Cambiar la clave de acceso');
  await text(page).click();
  await page.keyboard.type('# Desde tu perfil\nEntra a tu perfil y elige **Seguridad**.');
  await press(page, 'dojo.article.save');
  await expect(page).toHaveURL(/\/dojo\/articles\/[0-9a-f-]{36}$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Cambiar la clave de acceso' })).toBeVisible();
  await expect(part(page, 'article-publish')).toHaveCount(0);
  const address = page.url();

  const editorPage = await (await browser.newContext({ locale: 'es-ES', timezoneId: 'UTC' })).newPage();
  await signIn(editorPage, await dojoPersonOf(world, 'Bruno', 'EDITOR'), /\/dojo$/);
  await editorPage.getByRole('link', { name: 'Cambiar la clave de acceso' }).click();
  await expect(part(editorPage, 'article-editing')).toContainText(`Marta ${world.prefix}`);
  await press(editorPage, 'dojo.article.publish');
  await expect(part(editorPage, 'article-summary')).toContainText(message('dojo.article.reasons.REQUIRED'));
  await picture(editorPage, 'dojo-article-errors');
  await editorPage.getByLabel(message('dojo.article.summary'), { exact: true }).fill('Los pasos para elegir otra clave cuando olvidaste la tuya.');
  await chooseTopic(editorPage, 'Acceso › Problema de Login');
  await press(editorPage, 'dojo.article.publish');
  await expect(part(editorPage, 'article-status')).toHaveText(message('dojo.articles.status.PUBLISHED'));
  await picture(editorPage, 'dojo-article-published');
  await openTab(editorPage, 'activity');
  await expect(part(editorPage, 'article-version')).toHaveCount(1);
  await picture(editorPage, 'dojo-article-activity');

  // The author still has the text from before: saving it does not write over what was published.
  await title(page).fill('Mi otro título');
  await expect(saveState(page)).toHaveText(message('dojo.article.unsaved'));
  // On a phone, from the details, the text and what is said over it are out of sight: the author is taken there.
  await page.setViewportSize({ width: 390, height: 844 });
  await part(page, 'article-view-details').click();
  await press(page, 'dojo.article.save');
  await expect(part(page, 'article-conflict')).toBeFocused();
  await expect(part(page, 'article-conflict').getByText(message('dojo.article.conflict.title'))).toBeInViewport();
  await page.setViewportSize({ width: 1280, height: 720 });
  await expect(title(page)).toHaveValue('Mi otro título');
  await picture(page, 'dojo-article-conflict');
  await press(page, 'dojo.article.conflict.keepMine');
  await expect(saveState(page)).toHaveText(message('dojo.article.saved'));
  await expect(part(page, 'article-pending')).toBeVisible();

  // Leaving with something unsaved asks first.
  await title(page).fill('Un tercer título');
  await page.getByRole('link', { name: message('dojo.articles.title') }).first().click();
  await press(page, 'config.unsavedChanges.stay');
  await expect(page).toHaveURL(address);
  await page.getByRole('link', { name: message('dojo.articles.title') }).first().click();
  await press(page, 'config.unsavedChanges.leave');
  await expect(page).toHaveURL(/\/dojo$/);
  await expect(part(page, 'article')).toContainText('Mi otro título');
  await expect(part(page, 'article-pending')).toBeVisible();
  await picture(page, 'dojo-articles');
});

test('whoever has only Desk reads what is published, never a draft @critical', async ({ page, browser }) => {
  test.setTimeout(120_000);
  const world = await seedWorkspace();
  await signIn(page, await dojoPersonOf(world, 'Bruno', 'EDITOR'), /\/dojo$/);
  for (const [name, publish] of [['Leer una factura', true], ['Borrador secreto', false]] as const) {
    await page.goto('/dojo/articles/new');
    await title(page).fill(name);
    await page.getByLabel(message('dojo.article.summary'), { exact: true }).fill('Qué dice cada parte.');
    await text(page).click();
    await page.keyboard.type('Cada línea es un cobro.');
    await chooseTopic(page, 'Facturación');
    await press(page, publish ? 'dojo.article.publish' : 'dojo.article.save');
    await expect(page).toHaveURL(/\/dojo\/articles\/[0-9a-f-]{36}$/);
  }

  const reader = await (await browser.newContext({ locale: 'es-ES', timezoneId: 'UTC' })).newPage();
  await signIn(reader, await deskPersonOf(world, 'Lucía'));
  await reader.goto('/dojo');
  await expect(part(reader, 'article-title')).toHaveText(['Leer una factura']);
  await expect(part(reader, 'article-add')).toHaveCount(0);
  await reader.getByRole('link', { name: 'Leer una factura' }).click();
  await expect(part(reader, 'article-body')).toContainText('Cada línea es un cobro.');
  await expect(part(reader, 'article-editor')).toHaveCount(0);
  await picture(reader, 'dojo-article-reader');
});

test('an article with a table, a callout and an image reads as it was written @critical', async ({ page, browser }) => {
  test.setTimeout(120_000);
  const world = await seedWorkspace();
  await signIn(page, await dojoPersonOf(world, 'Bruno', 'EDITOR'), /\/dojo$/);
  await page.goto('/dojo/articles/new');
  await title(page).fill('Qué trae cada plan');
  await page.getByLabel(message('dojo.article.summary'), { exact: true }).fill('Los planes, uno al lado del otro.');
  await chooseTopic(page, 'Facturación');
  await text(page).click();

  await page.keyboard.type('Puedes cambiar de plan cuando quieras.');
  await page.keyboard.press('Enter');
  await press(page, 'dojo.article.table.insert');
  for (const cell of ['Plan', 'Usuarios', 'Soporte', 'Básico', '3', 'Por correo', 'Equipo', '25', 'Por correo y chat']) {
    await page.keyboard.type(cell);
    if (cell !== 'Por correo y chat') await page.keyboard.press('Tab');
  }
  await press(page, 'dojo.article.table.change');
  await picture(page, 'dojo-article-table-menu');
  await page.keyboard.press('Escape');
  await text(page).getByText('Por correo y chat').click();
  await page.keyboard.press('End');
  await page.keyboard.press('Enter'); // out of the table from its last row
  await page.keyboard.type('El cambio rige desde el próximo cobro.');
  await page.locator('[data-tool="callout"]').click();
  await page.locator('[data-tool="callout-warning"]').click();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter'); // out of the callout from its empty line
  await page.locator('[data-part="rich-image-input"]').setInputFiles({ name: 'IMG_2034.png', mimeType: 'image/png', buffer: png(900, 420, [196, 214, 236]) });
  await page.locator('[data-part="image-alt-text"]').fill('La pantalla de planes con el botón «Cambiar»');
  await picture(page, 'dojo-article-image-words');
  await page.locator('[data-part="image-alt-text"]').press('Enter');
  await press(page, 'dojo.article.publish');
  await expect(part(page, 'article-status')).toHaveText(message('dojo.articles.status.PUBLISHED'));
  await picture(page, 'dojo-article-blocks-editor');

  // What was saved opens again as it was written.
  await page.reload();
  await expect(text(page).locator('table tr')).toHaveCount(3);
  await expect(text(page).locator('[data-callout="WARNING"]')).toContainText('El cambio rige desde el próximo cobro.');

  const reader = await (await browser.newContext({ locale: 'es-ES', timezoneId: 'UTC' })).newPage();
  await signIn(reader, await deskPersonOf(world, 'Lucía'));
  await reader.goto(new URL(page.url()).pathname);
  await expect(part(reader, 'article-table').getByRole('columnheader')).toHaveText(['Plan', 'Usuarios', 'Soporte']);
  await expect(part(reader, 'article-callout')).toContainText(message('dojo.article.callout.WARNING'));
  await expect(part(reader, 'article-callout').locator('img')).toHaveCount(0);
  const image = reader.getByRole('img', { name: 'La pantalla de planes con el botón «Cambiar»' });
  await expect.poll(() => image.evaluate((element: HTMLImageElement) => element.naturalWidth)).toBe(900);
  await picture(reader, 'dojo-article-blocks-reader');
});

test('an article measures the same while it is written and while it is read', async ({ page }) => {
  test.setTimeout(120_000);
  const world = await seedWorkspace();
  await signIn(page, await dojoPersonOf(world, 'Bruno', 'EDITOR'), /\/dojo$/);
  await page.goto('/dojo/articles/new');
  await title(page).fill('Cambiar la clave de acceso cuando la olvidaste o alguien más la conoce');
  await summary(page).fill('Los pasos para elegir otra clave desde el correo que te llega, sin perder nada de lo que ya tenías en tu cuenta.');
  const words = [
    'Antes de empezar', 'Ten a mano el correo con el que entras. Si ya no lo usas, pide el cambio a quien administra tu empresa, que puede hacerlo por ti.',
    'Abre el enlace', 'Escribe la clave nueva', 'El enlace dura una hora.', 'Plan', 'Largo de la clave', 'Básico', '12 letras o más',
  ];
  await text(page).click();
  await page.keyboard.type(`# ${words[0]!}\n${words[1]!}\n- ${words[2]!}\n${words[3]!}\n\n${words[4]!}`);
  await page.locator('[data-tool="callout"]').click();
  await page.locator('[data-tool="callout-tip"]').click();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await press(page, 'dojo.article.table.insert');
  for (const cell of words.slice(5)) {
    await page.keyboard.type(cell);
    await page.keyboard.press('Tab');
    if (cell === 'Largo de la clave') await page.keyboard.press('Tab');
  }
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await page.evaluate(() => scrollTo(0, 0));
    await part(page, 'article-view-write').click();
    const written = await measuresOf(page, 'written', words);
    expect(Object.keys(written)).toEqual(['sheet', 'title', 'summary', ...words]);
    await part(page, 'article-view-read').click();
    const read = await measuresOf(page, 'read', words);
    expect(Object.keys(read)).toEqual(Object.keys(written));
    // On a phone no room is kept for the tools: the sheet goes up to their place.
    if (width === 390) read['sheet'] = written['sheet']!;
    // The card of the video is only there to write (ADR-0179 §4), between the summary and the text (ADR-0181): the text goes up as one by what it takes, and nothing over it moves.
    const card = written[words[0]!]![0]! - read[words[0]!]![0]!;
    expect(card).toBeGreaterThan(0);
    for (const word of words) read[word] = [read[word]![0]! + card, ...read[word]!.slice(1)];
    const moved = Object.entries(written).filter(([name, was]) => was.some((value, at) => Math.abs(value - (read[name]?.[at] ?? Infinity)) > 1));
    expect(moved.map(([name, was]) => ({ name, written: was, read: read[name] })), `at ${String(width)} px`).toEqual([]);
  }
  await picture(page, 'dojo-article-read');
  await part(page, 'article-view-write').click();
  await picture(page, 'dojo-article-written');
});

test('the tools of a long text stay in sight, and what takes the focus is never behind them', async ({ page }) => {
  test.setTimeout(120_000);
  const world = await seedWorkspace();
  await signIn(page, await dojoPersonOf(world, 'Bruno', 'EDITOR'), /\/dojo$/);
  await page.goto('/dojo/articles/new');
  await title(page).fill('Un artículo largo');
  await summary(page).fill('Con muchos pasos.');
  await text(page).click();
  for (let step = 1; step <= 30; step += 1) {
    await page.keyboard.type(`Paso ${String(step)}.`);
    await page.keyboard.press('Enter');
  }
  const bold = page.locator('[data-part="rich-dock"] [data-tool="bold"]');
  for (const [width, height] of [[1440, 800], [1100, 700], [900, 700], [390, 844]] as const) {
    await page.setViewportSize({ width, height });
    await page.evaluate(() => scrollTo(0, 500));
    const inSight = () =>
      bold.evaluate((tool) => {
        const box = tool.getBoundingClientRect();
        return tool.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
      });
    await expect.poll(inSight, `at ${String(width)} px`).toBe(true);
    await text(page).evaluate((field: HTMLElement) => field.focus({ preventScroll: true }));
    const clear = () => page.evaluate(() => document.activeElement!.getBoundingClientRect().top - document.querySelector('[data-part="rich-dock"]')!.getBoundingClientRect().bottom);
    // Back from the text: the button of the video, which is over it (ADR-0181), and then the summary.
    for (const before of [part(page, 'article-video-choose'), summary(page)]) {
      await page.keyboard.press('Shift+Tab');
      await expect(before).toBeFocused();
      await expect.poll(clear, `at ${String(width)} px`).toBeGreaterThanOrEqual(0);
    }
  }
});

test('an article is reviewed in time by who is in charge @critical', async ({ page, browser }) => {
  test.setTimeout(120_000);
  const world = await seedWorkspace();
  const author = await dojoPersonOf(world, 'Marta', 'AUTHOR');
  await signIn(page, await dojoPersonOf(world, 'Bruno', 'EDITOR'), /\/dojo$/);
  await page.goto('/dojo/articles/new');
  await title(page).fill('Descargar una factura');
  await page.getByLabel(message('dojo.article.summary'), { exact: true }).fill('Dónde está cada factura y cómo guardarla.');
  await text(page).click();
  await page.keyboard.type('Abre **Facturación** y elige el mes.');
  await chooseTopic(page, 'Facturación');
  await press(page, 'dojo.article.publish');
  await expect(part(page, 'article-status')).toHaveText(message('dojo.articles.status.PUBLISHED'));
  await expect(part(page, 'article-owner')).toContainText(`Bruno ${world.prefix}`);
  await expect(part(page, 'article-validity').locator('.notice')).toHaveCount(0);

  // The editor leaves it to the author, for tomorrow.
  const address = new URL(page.url()).pathname;
  const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  await press(page, 'dojo.article.validity.change');
  await page.getByLabel(message('dojo.article.validity.dialog.owner'), { exact: true }).selectOption({ label: author.name });
  await page.getByLabel(message('dojo.article.validity.dialog.date'), { exact: true }).fill(tomorrow);
  await picture(page, 'dojo-article-validity-dialog');
  await press(page, 'dojo.article.validity.dialog.submit');
  await expect(part(page, 'article-owner')).toContainText(author.name);
  await expect(part(page, 'article-validity').locator('.notice')).toHaveCount(1);
  await picture(page, 'dojo-article-validity-due');

  const authorPage = await (await browser.newContext({ locale: 'es-ES', timezoneId: 'America/Santiago' })).newPage();
  await signIn(authorPage, author, /\/dojo$/);
  await expect(part(authorPage, 'todos')).toContainText(message('dojo.articles.todo.review.tomorrow'));
  await picture(authorPage, 'dojo-articles-to-review');
  await part(authorPage, 'todos').getByRole('link', { name: message('dojo.articles.todo.review.action') }).click();
  await expect(authorPage).toHaveURL(new RegExp(`${address}$`));
  await expect(part(authorPage, 'article-review-change')).toHaveCount(0);
  await part(authorPage, 'article-renew').click();
  await expect(part(authorPage, 'article-validity').locator('.notice')).toHaveCount(0);
  await authorPage.goto('/dojo');
  await expect(part(authorPage, 'article')).toContainText('Descargar una factura');
  await expect(part(authorPage, 'todos')).toHaveCount(0);
});

test('the list opens with what there is to do, shows each topic, the empty ones too, and finds an article once @critical', async ({ page, browser }) => {
  test.setTimeout(150_000);
  const world = await seedWorkspace();
  const mobile = (await world.asAgent.topicsAdd(world.productId, { name: 'Aplicación móvil' })).id;
  const book = (await world.asAgent.topicsAdd(world.productId, { name: 'Libro de obra' })).id;
  const signatures = (await world.asAgent.topicsAdd(world.productId, { name: 'Firmas', parentTopicId: book })).id;
  for (const topicId of [book, book, book, signatures, signatures, world.topics.access]) await world.openTicket({ body: 'No sé cómo hacerlo', topicId });
  await signIn(page, world.agent);
  await page.goto('/dojo');
  await expect(part(page, 'asked-topic')).toHaveCount(3);
  await expect(page.getByText(message('dojo.articles.empty.asked'))).toBeVisible();
  await picture(page, 'dojo-articles-empty-asked');

  const writer = await (await browser.newContext({ locale: 'es-ES', timezoneId: 'UTC' })).newPage();
  await signIn(writer, await dojoPersonOf(world, 'Marta', 'EDITOR'), /\/dojo$/);
  await expect(writer.getByText(message('dojo.articles.empty.title'))).toBeVisible();
  await expect(part(writer, 'asked-topic')).toHaveCount(0);
  await picture(writer, 'dojo-articles-empty-no-desk');

  const write = async (name: string, topicIds: string[], publish = true) => {
    const { id, version } = await world.asAgent.articlesCreate({ productId: world.productId, title: name, summary: 'Los pasos, uno por uno.', text: 'Abre tu perfil.', topicIds, language: 'es' });
    return { id, version: publish ? (await world.asAgent.articlesPublish(id, { expectedVersion: version })).version : version };
  };
  await write('Recuperar el acceso a la aplicación', [world.topics.access, world.topics.login, mobile]);
  const due = await write('Usuario no encontrado al ingresar', [world.topics.login]);
  const offline = await write('Trabajar sin conexión en la obra', [mobile]);
  await world.asAgent.articlesSaveDraft(offline.id, { expectedVersion: offline.version, title: 'Trabajar sin conexión en la obra', summary: 'Los pasos.', text: 'Otro texto.', topicIds: [mobile], language: 'es' });
  await write('Instalar la aplicación en tu teléfono', [mobile]);
  await write('Crear un presupuesto desde una plantilla', [world.topics.billing], false);
  await write('Exportar un presupuesto a Excel sin perder los decimales', [world.topics.billing]);
  const old = await write('Una versión antigua', [mobile]);
  await world.asAgent.articlesArchive(old.id, { expectedVersion: old.version });
  const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  await world.asAgent.articlesChangeReview(due.id, { expectedVersion: due.version, ownerId: world.agent.id, reviewOn: tomorrow });

  await page.reload();
  await expect(part(page, 'todo')).toHaveCount(3);
  await expect(part(page, 'article-group')).toHaveCount(4);
  await expect(part(page, 'article-group').last()).toContainText('5 tickets de este tema en los últimos 30 días.');
  await picture(page, 'dojo-articles-list');
  const nav = page.getByRole('navigation', { name: message('dojo.articles.topicsNav') });
  await nav.getByRole('button', { name: new RegExp(message('dojo.articles.views.archived')) }).click();
  await expect(part(page, 'article-title')).toHaveText(['Una versión antigua']);
  await nav.getByRole('treeitem', { name: new RegExp(message('dojo.articles.all')) }).click();

  await expect(page.getByRole('link', { name: 'Recuperar el acceso a la aplicación' })).toHaveCount(2); // in the group of each of its root topics
  const search = page.getByLabel(message('dojo.articles.search'), { exact: true });
  await search.fill('recuperar');
  await expect(part(page, 'group-name')).toHaveText([message('dojo.articles.results')]);
  await expect(part(page, 'article-title')).toHaveText(['Recuperar el acceso a la aplicación']);
  await expect(part(page, 'article-subtopic')).toHaveText(['Acceso › Problema de Login', 'Aplicación móvil']);
  await search.fill('');

  // A name of one long word takes the lines it needs: the tree does not scroll sideways.
  await world.asAgent.topicsRename(mobile, { name: 'Aplicación_móvil_de_marcaciones_sin_conexión' });
  await page.reload();
  const tree = nav.getByRole('tree');
  await expect(tree).toContainText('Aplicación_móvil_de_marcaciones_sin_conexión');
  expect(await tree.evaluate((list) => list.scrollWidth - list.clientWidth)).toBe(0);

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(nav).toHaveCount(0);
  const head = page.getByRole('button', { name: new RegExp(message('dojo.articles.views.archived')) });
  await expect(head).toHaveAttribute('aria-expanded', 'false');
  await head.click();
  await expect(page.getByRole('link', { name: 'Una versión antigua' })).toBeVisible();
  await page.setViewportSize({ width: 1280, height: 720 });

  await part(page, 'article-group').last().getByRole('link', { name: message('dojo.articles.writeFirst') }).click();
  await expect(part(page, 'article-topic-chip')).toHaveText('Libro de obra');
  await page.getByRole('link', { name: message('dojo.articles.title') }).first().click();
  await expect(page).toHaveURL(/\/dojo$/); // nothing to lose: it asked nothing
});

test('an editor writes an article in two languages, and the translation left behind is kept as it is @critical', async ({ page }) => {
  test.setTimeout(120_000);
  const world = await seedWorkspace();
  await signIn(page, await dojoPersonOf(world, 'Bruno', 'EDITOR'), /\/dojo$/);
  await page.goto('/dojo/articles/new');
  await title(page).fill('Descargar una factura');
  await summary(page).fill('Dónde está cada factura.');
  await text(page).click();
  await page.keyboard.type('Entra a Facturación.');
  await chooseTopic(page, 'Facturación');
  await press(page, 'dojo.article.publish');
  await expect(part(page, 'article-status')).toHaveText(message('dojo.articles.status.PUBLISHED'));

  // Once there is a second language the bar names the one on screen, and says how it is.
  const inBar = async (language: 'es' | 'en', state: 'PUBLISHED' | 'DRAFT' | 'missing') => {
    const name = { language: message(`dojo.languages.name.${language}`) };
    await expect(part(page, 'article-status')).toHaveText(message(`dojo.article.languageStatus.${state}`, name));
    await expect(part(page, 'article-publish')).toHaveText(message('dojo.article.publishIn', name));
  };
  const publish = () => part(page, 'article-publish').click();
  const tab = (name: string) => part(page, 'language-tabs').getByRole('tab', { name });
  const english = page.locator('[data-part="article-written"][data-language="en"]');
  await tab('English').click();
  await inBar('en', 'missing');
  await press(page, 'dojo.article.translation.copyOriginal');
  await english.getByLabel(message('dojo.article.title'), { exact: true }).fill('Download an invoice');
  await press(page, 'dojo.article.save');
  await inBar('en', 'DRAFT');
  await picture(page, 'dojo-article-language-draft');
  // On a phone the three actions of the foot stay on one line, though «Publicar» says the language too.
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    const places = await Promise.all(['article-more', 'article-save', 'article-publish'].map((name) => part(page, name).boundingBox()));
    expect(new Set(places.map((place) => Math.round((place?.y ?? 0) + (place?.height ?? 0) / 2))).size, `${String(width)} px`).toBe(1);
    await expect(page.getByRole('button', { name: message('dojo.article.save'), exact: true })).toBeVisible();
  }
  await page.setViewportSize({ width: 1280, height: 720 });
  await publish();
  await expect(part(page, 'article-save-state')).toContainText('Sin cambios desde');
  await inBar('en', 'PUBLISHED');

  await tab('Español').click();
  const spanish = page.locator('[data-part="article-written"][data-language="es"]');
  await spanish.getByLabel(message('dojo.article.summary'), { exact: true }).fill('Dónde está cada factura y cómo bajarla.');
  await publish();
  await inBar('es', 'PUBLISHED');
  await expect(part(page, 'language-tabs')).toContainText(message('dojo.languages.outdated'));
  await tab('English').click();
  await expect(part(page, 'article-outdated')).toBeVisible();
  await picture(page, 'dojo-article-outdated');
  await press(page, 'dojo.languages.confirm');
  await expect(part(page, 'article-outdated')).toHaveCount(0);

  await page.getByRole('link', { name: message('dojo.articles.title') }).first().click();
  await expect(part(page, 'article').filter({ hasText: 'Descargar una factura' }).locator('[data-part="article-language"]')).toContainText('Español · Inglés');
});
