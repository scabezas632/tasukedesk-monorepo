import type { ArticleVideo } from '@tasuke/sdk';
import { DEMO_ARTICLES, DEMO_CAPTIONS, DEMO_VIDEO } from '../dev/demo-articles.ts';
import { serveArticles } from './support/articles.ts';
import { copy, expect, test } from './support/fixtures.ts';
import type { Locator, Page } from '@playwright/test';

const UPLOAD = DEMO_ARTICLES.find(({ video }) => video !== null);
if (UPLOAD === undefined) throw new Error('No demo article has a video');
const QUALITIES = { '1080p': [1920, 1080, 5], '720p': [1280, 720, 2.5], '480p': [854, 480, 1.2] } as const;

/** How the store answers for each quality (`dev/dev-server.ts`); one list for each time the video is asked for, the last one from then on. Returns how many times it was. */
async function serveVideo(page: Page, ...answers: Array<Partial<Record<keyof typeof QUALITIES, string>>>): Promise<() => number> {
  let asked = 0;
  await page.route('**/v1/me/articles/*/videos/*', (route) => {
    const queries = answers[Math.min(asked, answers.length - 1)] ?? {};
    asked += 1;
    const { origin } = new URL(route.request().url());
    const versions = (Object.keys(QUALITIES) as Array<keyof typeof QUALITIES>).map((quality) => {
      const [width, height, megabits] = QUALITIES[quality];
      const address = { method: 'GET' as const, url: `${origin}/demo/videos/${quality}.webm?${queries[quality] ?? ''}`, headers: {}, expiresAt: '2099-01-01T00:00:00.000Z' };
      return { quality, width, height, size: (megabits * 1_000_000 * DEMO_VIDEO.duration) / 8, address };
    });
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ...DEMO_VIDEO, versions } satisfies ArticleVideo) });
  });
  return () => asked;
}

/** What the browser says of the connection: enough for 1080p, whatever the machine of the test measures. */
const fast = (page: Page) => page.addInitScript(() => Object.defineProperty(navigator, 'connection', { value: { downlink: 10 }, configurable: true }));

async function openArticle(page: Page): Promise<Locator> {
  const academy = page.locator('tasuke-academy');
  await page.goto(`/harness/academy.html?customer=viewer&article-id=${UPLOAD?.id}`);
  await expect(playButton(academy)).toBeVisible();
  return academy;
}
const playButton = (root: Locator) => root.locator('[part~="article-video-play"]');
const gear = (root: Locator) => root.getByRole('button', { name: copy('articles.settings') });
const bar = (root: Locator) => root.locator('[part~="article-video-controls"]');
type Choice = 'articles.quality' | 'articles.subtitles' | 'articles.audio' | 'articles.speed';
/** The list of the gear, open; its first item goes back. */
async function open(root: Locator, name: Choice): Promise<Locator> {
  await gear(root).click();
  await root.getByRole('menuitem', { name: copy(name) }).click();
  return root.getByRole('menu', { name: copy(name) });
}
async function choose(root: Locator, name: Choice, option: string): Promise<void> {
  await (await open(root, name)).getByRole('menuitemradio', { name: option, exact: true }).click();
  await expect(root.getByRole('menu')).toHaveCount(0);
}
/** What the gear says that is chosen; it is left closed. */
async function chosen(root: Locator, name: Choice): Promise<string> {
  await gear(root).click();
  const value = await root.getByRole('menuitem', { name: copy(name) }).locator('span').last().innerText();
  await gear(root).click();
  return value;
}
/** What is written over the picture. */
const lines = (root: Locator) => root.locator('.video-lines span').allInnerTexts();
const state = (root: Locator) => root.locator('video').evaluate((video: HTMLVideoElement) => ({ at: video.currentTime, paused: video.paused, address: video.src }));
const playing = async (root: Locator, version: string, from = 0) => {
  await expect.poll(async () => (await state(root)).address).toContain(version);
  await expect.poll(async () => (await state(root)).at).toBeGreaterThan(from);
};

/** ADR-0170 §1, ADR-0179 §2. */
test.describe('the video of an article', () => {
  test('is asked for only when it is pressed, and plays where it is, with the keyboard alone @critical', async ({ page }) => {
    const requests: string[] = [];
    page.on('request', (request) => requests.push(request.url()));
    const academy = await openArticle(page);
    await expect(playButton(academy)).toHaveAccessibleName(`${copy('attachments.play')} 0:12`);
    await expect(playButton(academy).locator('img')).toBeVisible();
    // Under the title and the summary, where it is read (ADR-0181).
    const title = academy.getByRole('heading', { name: UPLOAD.title });
    expect((await playButton(academy).boundingBox())?.y).toBeGreaterThan((await title.boundingBox())?.y ?? Infinity);
    expect(requests.filter((url) => /videos/.test(url))).toEqual([]);
    await playButton(academy).focus();
    await page.keyboard.press('Enter');
    const video = academy.locator('video');
    await expect(video).toBeFocused();
    await expect(video).toHaveAttribute('aria-label', UPLOAD.title);
    await playing(academy, '/demo/videos/');
    expect((await academy.locator('.video-frame').boundingBox())?.y).toBeGreaterThan((await title.boundingBox())?.y ?? Infinity);
    await page.keyboard.press('Space');
    await expect.poll(async () => (await state(academy)).paused).toBe(true);
    // Everything else with the keyboard too: the line of the time, the buttons and the menu of the gear, that Escape closes.
    await page.keyboard.press('Tab');
    const time = academy.getByRole('slider', { name: copy('articles.progress') });
    await expect(time).toBeFocused();
    const { at } = await state(academy);
    await page.keyboard.press('ArrowRight');
    await expect.poll(async () => (await state(academy)).at).toBeCloseTo(at + 5, 1);
    await expect(time).toHaveAttribute('aria-valuetext', /^0:0\d de 0:12$/);
    await gear(academy).focus();
    await page.keyboard.press('Enter');
    await expect(academy.getByRole('menuitem').first()).toBeFocused();
    await page.keyboard.press('End');
    await page.keyboard.press('Enter');
    await expect(academy.getByRole('menuitemradio', { name: copy('articles.normalSpeed') })).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await expect(gear(academy)).toBeFocused();
    expect(await academy.locator('video').evaluate((video: HTMLVideoElement) => video.playbackRate)).toBe(1.25);
    await page.keyboard.press('Enter');
    await page.keyboard.press('Escape');
    await expect(academy.getByRole('menu')).toHaveCount(0);
    await expect(gear(academy)).toBeFocused();
  });

  test('hides its controls while it plays, and shows them to the mouse, the keyboard and the finger (ADR-0179 §6)', async ({ page }) => {
    const academy = await openArticle(page);
    await playButton(academy).click();
    await playing(academy, '/demo/videos/');
    await expect(bar(academy)).toHaveCSS('opacity', '1');
    const frame = await academy.locator('.video-frame').boundingBox();
    if (frame === null) throw new Error('No picture');
    await page.mouse.move(frame.x + 40, frame.y + frame.height + 60);
    await expect(bar(academy)).toHaveCSS('opacity', '0');
    await page.mouse.move(frame.x + 40, frame.y + 40);
    await expect(bar(academy)).toHaveCSS('opacity', '1');
    await expect(bar(academy)).toHaveCSS('opacity', '0', { timeout: 5000 }); // nobody moves it any more
    await page.keyboard.press('Tab'); // from the picture to the line of the time
    await expect(bar(academy)).toHaveCSS('opacity', '1');
    // A press on the picture stops it, and then they stay.
    await page.mouse.click(frame.x + 40, frame.y + 40);
    expect((await state(academy)).paused).toBe(true);
    await page.mouse.move(0, 0);
    await page.waitForTimeout(3200);
    await expect(bar(academy)).toHaveCSS('opacity', '1');
  });

  test('takes the whole screen with its gear and its subtitles, and comes back (ADR-0179 §6)', async ({ page }) => {
    await fast(page);
    await serveVideo(page, {});
    const academy = await openArticle(page);
    await playButton(academy).click();
    await playing(academy, '1080p');
    await academy.getByRole('button', { name: copy('articles.fullScreen'), exact: true }).click();
    const leave = academy.getByRole('button', { name: copy('articles.leaveFullScreen') });
    await expect(leave).toBeVisible();
    const viewport = page.viewportSize();
    const picture = await academy.locator('.video-frame').boundingBox();
    expect([picture?.width, picture?.height]).toEqual([viewport?.width, viewport?.height]);
    await page.mouse.move(600, 300);
    await academy.getByRole('button', { name: copy('articles.subtitles') }).click();
    await expect.poll(() => lines(academy)).toHaveLength(1);
    await choose(academy, 'articles.quality', '480p');
    await playing(academy, '480p');
    await page.mouse.move(620, 320);
    await leave.click();
    await expect(academy.getByRole('button', { name: copy('articles.fullScreen'), exact: true })).toBeVisible();
    expect((await academy.locator('.video-frame').boundingBox())?.width).toBeLessThan(viewport?.width ?? 0);
  });

  test('goes on with a lighter version at the same second when it freezes', async ({ page }) => {
    await fast(page);
    const asked = await serveVideo(page, { '1080p': 'hold=40000' });
    const academy = await openArticle(page);
    await playButton(academy).click();
    await playing(academy, '1080p');
    expect(await chosen(academy, 'articles.quality')).toBe(copy('articles.automaticNow', { quality: '1080p' }));
    let frozenAt = 0;
    await expect
      .poll(async () => {
        const { at, address } = await state(academy);
        if (address.includes('1080p')) frozenAt = at;
        return address;
      }, { timeout: 20_000, intervals: [200] })
      .toContain('720p');
    expect(frozenAt).toBeGreaterThan(1);
    await playing(academy, '720p', frozenAt); // it goes on from there, never from the start
    expect(await chosen(academy, 'articles.quality')).toBe(copy('articles.automaticNow', { quality: '720p' }));
    expect(asked()).toBe(1);
  });

  test('plays the quality the customer chooses from the second it was at', async ({ page }) => {
    await fast(page);
    await serveVideo(page, {});
    const academy = await openArticle(page);
    await playButton(academy).click();
    await playing(academy, '1080p');
    await academy.locator('video').evaluate((video: HTMLVideoElement) => (video.currentTime = 6));
    await choose(academy, 'articles.quality', '480p');
    await playing(academy, '480p', 6);
    expect((await state(academy)).paused).toBe(false);
    // Stopped, it changes without starting to talk.
    await academy.locator('video').evaluate((video: HTMLVideoElement) => video.pause());
    const { at } = await state(academy);
    await choose(academy, 'articles.quality', '1080p');
    await expect.poll(async () => (await state(academy)).at).toBeGreaterThanOrEqual(at - 0.1);
    const { paused, address } = await state(academy);
    expect([paused, address.includes('1080p')]).toEqual([true, true]);
  });

  test('shows the subtitles the customer turns on, over its controls, also in another quality (ADR-0179 §6)', async ({ page }) => {
    await fast(page);
    await serveVideo(page, {});
    const academy = await openArticle(page);
    await playButton(academy).click();
    await playing(academy, '1080p');
    const toggle = academy.getByRole('button', { name: copy('articles.subtitles') });
    const modes = () => academy.locator('video').evaluate((video: HTMLVideoElement) => [...video.textTracks].map(({ language, mode }) => `${language} ${mode}`));
    await expect(toggle).toHaveAttribute('aria-pressed', 'false');
    expect([await lines(academy), await modes()]).toEqual([[], ['es disabled', 'en disabled']]);
    await choose(academy, 'articles.subtitles', 'English');
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');
    await expect.poll(() => lines(academy)).toEqual([DEMO_CAPTIONS[1]?.cues[0]?.text]);
    expect(await modes()).toEqual(['es disabled', 'en hidden']); // the browser draws none
    const [line, controls] = [await academy.locator('.video-lines').boundingBox(), await academy.getByRole('slider', { name: copy('articles.progress') }).boundingBox()];
    if (line === null || controls === null) throw new Error('Nothing over the picture');
    expect(line.y + line.height).toBeLessThanOrEqual(controls.y + controls.height / 2);
    await choose(academy, 'articles.quality', '480p');
    await playing(academy, '480p');
    await expect.poll(() => lines(academy)).toHaveLength(1);
    await toggle.click();
    await expect.poll(() => lines(academy)).toEqual([]);
  });

  test('a finger shows the controls and hides them, and only their button stops it (ADR-0179 §6)', async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, locale: 'es-ES' });
    const page = await context.newPage();
    const academy = await openArticle(page);
    await playButton(academy).tap();
    await playing(academy, '/demo/videos/');
    await expect(academy.getByRole('slider', { name: copy('articles.volume') })).toBeHidden();
    const picture = { position: { x: 60, y: 40 } };
    await academy.locator('video').tap(picture);
    await expect(bar(academy)).toHaveCSS('opacity', '0');
    await academy.locator('video').tap(picture);
    await expect(bar(academy)).toHaveCSS('opacity', '1');
    expect((await state(academy)).paused).toBe(false);
    await academy.getByRole('button', { name: copy('articles.pauseVideo'), exact: true }).tap();
    expect((await state(academy)).paused).toBe(true);
    await context.close();
  });

  test('goes on at the same second in the language the customer chooses to hear (ADR-0179 §6)', async ({ page }) => {
    await fast(page);
    const academy = await openArticle(page);
    await playButton(academy).click();
    await playing(academy, '1080p');
    await academy.locator('video').evaluate((video: HTMLVideoElement) => (video.currentTime = 6));
    expect(await chosen(academy, 'articles.audio')).toBe('Español');
    await choose(academy, 'articles.audio', 'English');
    await playing(academy, '1080p.webm?audio=en', 6);
    expect((await state(academy)).paused).toBe(false);
  });

  test('asks for another address when the one it has expired, and says so when that does not help', async ({ page }) => {
    await fast(page);
    const asked = await serveVideo(page, { '1080p': 'expired' }, {}, { '1080p': 'expired' });
    const academy = await openArticle(page);
    await playButton(academy).click();
    await playing(academy, '1080p');
    expect(asked()).toBe(2);

    await page.reload();
    await playButton(academy).click();
    await expect(academy.getByRole('alert')).toHaveText(copy('articles.videoFailed'));
    await expect(playButton(academy)).toContainText(copy('common.retry'));
    expect(asked()).toBe(4);
  });

  test('stops when the panel of the launcher closes', async ({ page, host }) => {
    await serveArticles(page);
    await page.route('**/v1/me/articles/*', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ...UPLOAD, minutes: 1, completion: null, number: 1, videos: [DEMO_VIDEO] }) }));
    await serveVideo(page, {});
    await host.open();
    await host.launcher.getByRole('button', { name: copy('launcher.open') }).click();
    await host.panel.getByRole('button', { name: copy('myTickets.newTicket') }).click();
    await host.panel.getByLabel(copy('newTicket.topic')).selectOption({ label: 'Aplicación móvil' });
    await host.panel.locator('[part~="articles-toggle"]').click();
    await host.panel.locator('[part~="article-button"]').first().click();
    await playButton(host.panel).click();
    await playing(host.panel, '/demo/videos/');
    await host.panel.getByRole('button', { name: copy('common.close') }).click();
    await expect.poll(async () => (await state(host.launcher)).paused).toBe(true);
  });

  for (const [name, width, text] of [['a phone', 390, '100%'], ['320 px', 320, '100%'], ['200% text', 390, '200%']] as const) {
    test(`fits in ${name}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 844 });
      const academy = await openArticle(page);
      await page.addStyleTag({ content: `html { font-size: ${text}; }` });
      const fits = () =>
        page.evaluate(() => {
          const { clientWidth, scrollWidth } = document.documentElement;
          const inside = [...(document.querySelector('tasuke-academy')?.shadowRoot?.querySelectorAll('.article-video, .article-video *') ?? [])];
          return [scrollWidth - clientWidth, inside.filter((element) => element.getClientRects().length > 0 && element.getBoundingClientRect().right > clientWidth + 0.5).length];
        });
      expect(await fits()).toEqual([0, 0]);
      expect((await playButton(academy).boundingBox())?.height).toBeGreaterThanOrEqual(44);
      await playButton(academy).click();
      await expect(gear(academy)).toBeVisible();
      expect(await fits()).toEqual([0, 0]);
      const sizes = () =>
        academy.locator('.article-video').evaluate((video) =>
          [...video.querySelectorAll('button')]
            .map((one) => one.getBoundingClientRect())
            .filter(({ width, height }) => width < 44 || height < 44).length,
        );
      expect(await sizes()).toBe(0);
      // Nothing of the bar is over anything else of it, and the whole menu is seen without scrolling in it.
      const keys = await academy.locator('.video-row > :is(button, .video-clock)').evaluateAll((all) => all.map((one) => one.getBoundingClientRect()).map(({ left, right }) => [left, right] as const));
      const frame = await academy.locator('.video-frame').boundingBox();
      expect(keys.at(-1)?.[1]).toBeLessThanOrEqual((frame?.x ?? 0) + (frame?.width ?? 0));
      expect(keys.filter(([left], index) => index > 0 && left < (keys[index - 1]?.[1] ?? 0) - 0.5)).toEqual([]);
      await open(academy, 'articles.speed');
      expect([await fits(), await sizes()]).toEqual([[0, 0], 0]);
      expect(await academy.getByRole('menu').evaluate((menu) => menu.scrollHeight - menu.clientHeight)).toBe(0);
    });
  }
});
