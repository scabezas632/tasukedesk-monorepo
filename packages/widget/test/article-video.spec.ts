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
const quality = (root: Locator) => root.getByRole('combobox', { name: copy('articles.quality') });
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
    // Drawn over the title, which is what comes first in the page.
    const title = academy.getByRole('heading', { name: UPLOAD.title });
    expect((await playButton(academy).boundingBox())?.y).toBeLessThan((await title.boundingBox())?.y ?? 0);
    expect(requests.filter((url) => /videos/.test(url))).toEqual([]);
    await playButton(academy).focus();
    await page.keyboard.press('Enter');
    const video = academy.locator('video');
    await expect(video).toBeFocused();
    await expect(video).toHaveAttribute('aria-label', UPLOAD.title);
    await playing(academy, '/demo/videos/');
    expect((await academy.locator('.video-frame').boundingBox())?.y).toBeLessThan((await title.boundingBox())?.y ?? 0);
    await page.keyboard.press('Space'); // the controls of the browser
    await expect.poll(async () => (await state(academy)).paused).toBe(true);
  });

  test('goes on with a lighter version at the same second when it freezes', async ({ page }) => {
    await fast(page);
    const asked = await serveVideo(page, { '1080p': 'hold=40000' });
    const academy = await openArticle(page);
    await playButton(academy).click();
    await playing(academy, '1080p');
    await expect(quality(academy).locator('option').first()).toHaveText(copy('articles.automaticNow', { quality: '1080p' }));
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
    await expect(quality(academy).locator('option').first()).toHaveText(copy('articles.automaticNow', { quality: '720p' }));
    expect(asked()).toBe(1);
  });

  test('plays the quality the customer chooses from the second it was at', async ({ page }) => {
    await fast(page);
    await serveVideo(page, {});
    const academy = await openArticle(page);
    await playButton(academy).click();
    await playing(academy, '1080p');
    await academy.locator('video').evaluate((video: HTMLVideoElement) => (video.currentTime = 6));
    await quality(academy).selectOption('480p');
    await playing(academy, '480p', 6);
    expect((await state(academy)).paused).toBe(false);
    // Stopped, it changes without starting to talk.
    await academy.locator('video').evaluate((video: HTMLVideoElement) => video.pause());
    const { at } = await state(academy);
    await quality(academy).selectOption('1080p');
    await expect.poll(async () => (await state(academy)).at).toBeGreaterThanOrEqual(at - 0.1);
    const { paused, address } = await state(academy);
    expect([paused, address.includes('1080p')]).toEqual([true, true]);
  });

  test('shows the subtitles the customer turns on, there or in the menu of the browser, also in another quality (ADR-0179 §6)', async ({ page }) => {
    await fast(page);
    await serveVideo(page, {});
    const academy = await openArticle(page);
    await playButton(academy).click();
    await playing(academy, '1080p');
    const subtitles = academy.getByRole('combobox', { name: copy('articles.subtitles') });
    const shown = () =>
      academy.locator('video').evaluate((video: HTMLVideoElement) => [...video.textTracks].filter(({ mode }) => mode === 'showing').map(({ language, activeCues }) => [language, (activeCues?.[0] as VTTCue | undefined)?.text]));
    await expect(subtitles).toHaveValue('');
    expect(await shown()).toEqual([]);
    await subtitles.selectOption({ label: 'English' });
    await expect.poll(shown).toEqual([['en', DEMO_CAPTIONS[1]?.cues[0]?.text]]);
    await quality(academy).selectOption('480p');
    await playing(academy, '480p');
    await expect.poll(shown).toEqual([['en', expect.any(String)]]);
    await academy.locator('video').evaluate((video: HTMLVideoElement) => {
      for (const track of video.textTracks) track.mode = track.language === 'es' ? 'showing' : 'disabled';
    });
    await expect(subtitles).toHaveValue('es');
    await expect.poll(shown).toEqual([['es', expect.any(String)]]);
  });

  test('goes on at the same second in the language the customer chooses to hear (ADR-0179 §6)', async ({ page }) => {
    await fast(page);
    const academy = await openArticle(page);
    await playButton(academy).click();
    await playing(academy, '1080p');
    await academy.locator('video').evaluate((video: HTMLVideoElement) => (video.currentTime = 6));
    const audio = academy.getByRole('combobox', { name: copy('articles.audio') });
    await expect(audio).toHaveValue('es');
    await audio.selectOption({ label: 'English' });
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
      await expect(quality(academy)).toBeVisible();
      expect(await fits()).toEqual([0, 0]);
      expect((await quality(academy).boundingBox())?.height).toBeGreaterThanOrEqual(44);
    });
  }
});
