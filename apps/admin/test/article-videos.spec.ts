import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { deskPersonOf, dojoPersonOf } from './support/dojo';
import { message } from './support/messages';
import { picture } from './support/pictures';
import { agentClient, seedWorkspace, signIn } from './support/seed';

/** ADR-0179: the video of an article, from the agent's computer to its place under the title and the summary (ADR-0181), with the converter of a real browser and a store that checks every temporary address. */
const part = (page: Page, name: string) => page.locator(`[data-part="${name}"]`);
const press = (page: Page, key: string) => page.getByRole('button', { name: message(key), exact: true }).click();
const video = (file: 'wide' | 'upright') => readFileSync(fileURLToPath(new URL(`fixtures/${file}.mp4`, import.meta.url)));
const choose = (page: Page, name: string, file: 'wide' | 'upright' = 'wide') => part(page, 'article-video-input').setInputFiles({ name, mimeType: 'video/mp4', buffer: video(file) });
/** What the converter left on the private disk of the browser. */
const leftovers = (page: Page) =>
  page.evaluate(async () => {
    const names: string[] = [];
    for await (const name of (await (await navigator.storage.getDirectory()).getDirectoryHandle('article-videos', { create: true })).keys()) names.push(name);
    return names;
  });

/** The lightest version takes this long to end. */
const slow = (page: Page, seconds: number) =>
  page.addInitScript((wait) => {
    const lightest = new WeakSet<VideoEncoder>();
    window.VideoEncoder = class extends VideoEncoder {
      override configure(config: VideoEncoderConfig): void {
        if (config.height === 480) lightest.add(this);
        super.configure(config);
      }
      override async flush(): Promise<void> {
        if (lightest.has(this)) await new Promise((resolve) => setTimeout(resolve, wait));
        return super.flush();
      }
    };
  }, seconds * 1000);
/** What the page asks of the panel for videos: nothing is sent, not even its size, before all of it is converted. */
function callsOf(page: Page): string[] {
  const calls: string[] = [];
  page.on('request', (request) => void (request.url().includes('/videos') && calls.push(request.url())));
  return calls;
}

/** The topics of an article are chosen in a list that opens under its chips. */
const chooseTopic = async (page: Page, name: string): Promise<void> => {
  await page.locator('[data-part="article-topics-open"]').click();
  await page.getByRole('checkbox', { name, exact: true }).check();
  await page.locator('[data-part="article-topics-done"]').click();
};

async function anArticle(page: Page) {
  const world = await seedWorkspace();
  const editor = await dojoPersonOf(world, 'Bruno', 'EDITOR');
  await signIn(page, editor, /\/dojo$/);
  await page.goto('/dojo/articles/new');
  await page.getByLabel(message('dojo.article.title'), { exact: true }).fill('Enviar un archivo');
  await page.getByLabel(message('dojo.article.summary'), { exact: true }).fill('Dónde se elige y qué pasa después.');
  await chooseTopic(page, 'Facturación');
  await page.getByRole('textbox', { name: message('dojo.article.text'), exact: true }).click();
  await page.keyboard.type('Elige el archivo y presiona **Enviar**.');
  return { world, editor };
}

/** The video is in the article: its card offers to take it out. */
const arrived = (page: Page) => expect(part(page, 'article-video-remove')).toBeVisible({ timeout: 60_000 });

/** Plays the video of the article on screen, and says how large its picture is. */
async function played(page: Page): Promise<number[]> {
  await part(page, 'article-video-play').click();
  const player = part(page, 'article-video-player');
  await expect.poll(() => player.evaluate((element: HTMLVideoElement) => element.currentTime)).toBeGreaterThan(0);
  return player.evaluate((element: HTMLVideoElement) => [element.videoWidth, element.videoHeight]);
}

test('a video is converted in the browser, sent to the store and played by who reads the article @critical', async ({ page, browser }) => {
  test.setTimeout(120_000);
  const { world, editor } = await anArticle(page);
  await choose(page, 'como_enviar-un-archivo.mp4');
  await arrived(page);
  // The cover is a picture of the video, kept with the images of the product.
  await expect.poll(() => part(page, 'article-video-card').locator('img').evaluate((image: HTMLImageElement) => [image.naturalWidth, image.naturalHeight])).toEqual([1280, 720]);
  expect(await leftovers(page)).toEqual([]);
  await press(page, 'dojo.article.publish');
  await expect(part(page, 'article-status')).toHaveText(message('dojo.articles.status.PUBLISHED'));
  await picture(page, 'dojo-article-video-card');

  const api = await agentClient(editor.subject, editor.email);
  const { published } = await api.articlesRead(page.url().split('/').at(-1)!);
  expect(published!.content.video).toEqual({ id: expect.any(String), duration: 2, coverId: expect.any(String) });
  const { versions } = await api.articleVideosWatch(world.productId, published!.content.video!.id);
  expect(versions.map(({ quality, width, height }) => [quality, width, height])).toEqual([['720p', 1280, 720], ['480p', 854, 480]]);
  for (const { address, size, width, height } of versions) {
    const file = Buffer.from(await (await fetch(address.url)).arrayBuffer());
    expect(file.length).toBe(size);
    expect(file.includes('avc1')).toBe(true);
    expect(file.indexOf('moov')).toBeLessThan(file.indexOf('mdat')); // it plays before it is whole
    expect(await page.evaluate(async (src) => {
      const player = Object.assign(document.createElement('video'), { src, muted: true });
      await new Promise((resolve, reject) => Object.assign(player, { onloadeddata: resolve, onerror: () => reject(new Error(player.error?.message)) }));
      return [player.videoWidth, player.videoHeight, Math.round(player.duration)];
    }, address.url)).toEqual([width, height, 2]);
  }

  const reader = await (await browser.newContext({ locale: 'es-ES', timezoneId: 'UTC' })).newPage();
  await signIn(reader, await deskPersonOf(world, 'Lucía'));
  await reader.goto(new URL(page.url()).pathname);
  await expect(part(reader, 'article-video-play')).toBeVisible();
  await picture(reader, 'dojo-article-video-reader');
  expect(await played(reader)).toEqual([1280, 720]);
  await picture(reader, 'dojo-article-video-playing');
});

test('it is heard in the language of a translation with only the sound of it (ADR-0179 §6)', async ({ page }) => {
  test.setTimeout(120_000);
  const { world, editor } = await anArticle(page);
  await choose(page, 'enviar-un-archivo.mp4');
  await arrived(page);
  await press(page, 'dojo.article.publish');
  await expect(part(page, 'article-status')).toHaveText(message('dojo.articles.status.PUBLISHED'));
  await part(page, 'language-tabs').getByRole('tab').nth(1).click();
  await page.locator('[data-part="article-written"][data-language="en"] [data-part="article-title"] textarea').fill('Send a file');
  // One without sound is refused before anything travels.
  await part(page, 'audio-input').setInputFiles({ name: 'mudo.mp4', mimeType: 'video/mp4', buffer: video('upright') });
  await expect(part(page, 'audio-failure')).toHaveText(message('errors.AUDIO_UNREADABLE'));
  await part(page, 'audio-input').setInputFiles({ name: 'send-a-file.mp4', mimeType: 'video/mp4', buffer: video('wide') });
  await expect(part(page, 'audio-remove')).toBeVisible({ timeout: 60_000 });
  expect(await leftovers(page)).toEqual([]);
  await picture(page, 'dojo-article-video-audio');
  await press(page, 'dojo.article.save');
  await expect(part(page, 'article-save-state')).toHaveText(message('dojo.article.saved'));

  const api = await agentClient(editor.subject, editor.email);
  const { published, translations } = await api.articlesRead(page.url().split('/').at(-1)!);
  const [film, sound] = [published!.content.video!.id, translations[0]!.draft!.audio!];
  expect(sound).toEqual({ id: expect.any(String), videoId: film });
  const sizes = async (id: string) => (await api.articleVideosWatch(world.productId, id)).versions.map(({ quality, width, height }) => [quality, width, height]);
  expect(await sizes(sound.id)).toEqual(await sizes(film));

  const player = part(page, 'article-video-player');
  const watched = page.waitForRequest((request) => request.url().endsWith(`/videos/${sound.id}`));
  await part(page, 'article-video-play').click();
  await watched; // who reads in English hears it from the start
  await expect.poll(() => player.evaluate((element: HTMLVideoElement) => element.currentTime)).toBeGreaterThan(0);
  await part(page, 'article-video-settings').click();
  await expect(part(page, 'article-video-audio')).toContainText(message('dojo.articles.language.en'));
  await picture(page, 'dojo-article-video-settings');
});

test('its subtitles are reviewed over the video, and turned on and off with its bar (ADR-0179 §5, §6)', async ({ page }) => {
  test.setTimeout(120_000);
  await anArticle(page);
  await choose(page, 'enviar-un-archivo.mp4');
  await arrived(page);
  const file = 'WEBVTT\n\n00:00.000 --> 00:01.000\nElige el archivo.\n\n00:01.000 --> 00:02.000\nPresiona Enviar.\n';
  await part(page, 'captions-input').setInputFiles({ name: 'es.vtt', mimeType: 'text/vtt', buffer: Buffer.from(file) });
  const player = part(page, 'article-video-player');
  const at = () => player.evaluate((element: HTMLVideoElement) => element.currentTime);
  const lines = part(page, 'article-video-lines');
  await part(page, 'captions-review').click();

  await part(page, 'captions-at').nth(1).click(); // before the video was ever opened
  await expect.poll(at).toBeGreaterThanOrEqual(1);
  await expect(lines).toHaveText('Presiona Enviar.');
  await part(page, 'article-video-settings').click();
  await expect(part(page, 'article-video-menu').getByRole('menuitem')).toHaveCount(1); // how fast it goes
  await picture(page, 'dojo-article-captions-dialog');
  await page.keyboard.press('Escape');
  await expect(part(page, 'article-video-menu')).toHaveCount(0);
  await expect(part(page, 'captions-dialog')).toBeVisible();
  await part(page, 'captions-use').click();
  await expect(part(page, 'captions-dialog')).toHaveCount(0);

  await part(page, 'article-video-play').click();
  await expect.poll(at).toBeGreaterThan(0);
  await expect(lines).toHaveCount(0); // it is in the language of who reads it
  await part(page, 'article-video-subtitles-toggle').click();
  await expect(lines).toBeVisible();
  await picture(page, 'dojo-article-video-subtitles');
  await part(page, 'article-video-subtitles-toggle').click();
  await expect(lines).toHaveCount(0);
});

test('one filmed upright and without sound has the versions it can have', async ({ page }) => {
  test.setTimeout(120_000);
  await anArticle(page);
  await choose(page, 'de-pie.mp4', 'upright');
  await arrived(page);
  expect(await played(page)).toEqual([360, 640]);
  await part(page, 'article-video-settings').click();
  await expect(part(page, 'article-video-speed')).toBeVisible();
  await expect(part(page, 'article-video-quality')).toHaveCount(0); // it has one
});

test('one on its way is given up, and nothing of it stays in the browser nor in the store', async ({ page }) => {
  test.setTimeout(120_000);
  await slow(page, 3);
  await anArticle(page);
  const calls = callsOf(page);
  await choose(page, 'enviar-un-archivo.mp4');
  await expect(part(page, 'article-video-progress')).toContainText(/[6-9]\d/);
  await expect(part(page, 'article-publish')).toBeDisabled();
  expect(await leftovers(page)).toHaveLength(1);
  await press(page, 'dojo.article.video.cancel');
  await expect(part(page, 'article-video-choose')).toBeVisible();
  await expect(part(page, 'article-publish')).toBeEnabled();
  await expect.poll(() => leftovers(page)).toEqual([]);
  expect(calls).toEqual([]);
});

test('what a closed page left is deleted by the next video', async ({ page, context }) => {
  test.setTimeout(120_000);
  await slow(page, 60);
  await anArticle(page);
  await choose(page, 'uno.mp4');
  await expect(part(page, 'article-video-progress')).toContainText(/[6-9]\d/);
  await picture(page, 'dojo-article-video-converting');
  const other = await context.newPage();
  await other.goto('/dojo/articles/new');
  await choose(other, 'dos.mp4');
  await arrived(other);
  expect(await leftovers(other)).toHaveLength(1); // the one of the page still open
  await page.close();
  // The browser lets go of what a closed page held a moment later; until then the folder is still taken for one in use.
  await expect.poll(() => other.evaluate(async () => ((await navigator.locks.query()).held ?? []).filter(({ name }) => name?.startsWith('tasuke-article-video-')).length)).toBe(0);
  await choose(other, 'tres.mp4');
  await expect(part(other, 'article-video-progress')).toBeVisible();
  await arrived(other); // it took the place of the one before
  expect(await leftovers(other)).toEqual([]);
});

test('a browser that cannot convert it says so, and sends nothing', async ({ page }) => {
  test.setTimeout(120_000);
  await page.addInitScript(() => {
    VideoEncoder.isConfigSupported = (config) => Promise.resolve({ supported: false, config });
  });
  await anArticle(page);
  const calls = callsOf(page);
  await choose(page, 'enviar-un-archivo.mp4');
  await expect(part(page, 'article-video-card')).toContainText(message('errors.VIDEO_NOT_CONVERTIBLE'));
  await picture(page, 'dojo-article-video-refused');
  await press(page, 'dojo.article.video.dismiss');
  await expect(part(page, 'article-video-choose')).toBeVisible();
  expect([calls, await leftovers(page)]).toEqual([[], []]);
});
