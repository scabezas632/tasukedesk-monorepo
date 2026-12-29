import type { ArticleVideo } from '@tasuke/sdk';
import { afterEach, describe, expect, it, vi } from 'vitest';
import '../academy.js';
import '../new-ticket.js';
import type { TasukeAcademy } from '../academy.js';
import { mount, respond, settle, shadow, stubApi, text } from './support.js';
import type { StubbedCall } from './support.js';

const id = (last: string) => `0198f0c1-7b2e-7c3a-9d41-5a6e2f8b${last}`;
const [ARTICLE, OTHER, VIDEO, COVER] = [id('1e01'), id('1e02'), id('1f01'), id('1f02')];
const FILE = `/v1/me/articles/${ARTICLE}/videos/${VIDEO}`;
const [TITLE, SUMMARY, LENGTH] = ['Subir el libro de obra', 'Los pasos para subirlo.', 272];
const about = { summary: SUMMARY, number: 4, completion: null, exam: null };
const article = (extra: Record<string, unknown> = {}) => ({
  id: ARTICLE,
  title: TITLE,
  language: 'es',
  ...about,
  text: 'Mira cómo se hace.\n\n## Transcripción\n\nAbre la obra.',
  video: { id: VIDEO, duration: LENGTH, coverId: null },
  videos: [{ id: VIDEO, duration: LENGTH }],
  ...extra,
});
const version = (quality: '1080p' | '720p' | '480p', width: number, height: number, given = 'first') => ({
  quality,
  width,
  height,
  size: 1_000_000,
  address: { method: 'GET' as const, url: `https://store.example.test/${quality}?${given}`, headers: {}, expiresAt: '2027-01-01T00:00:00.000Z' },
});
const video = (given = 'first', versions = [version('1080p', 1600, 900, given), version('720p', 1280, 720, given), version('480p', 854, 480, given)]): ArticleVideo => ({ id: VIDEO, duration: LENGTH, versions });

/** ADR-0179 §2: the one video of an article, over its words. It is loaded only when the customer asks for it, and the shared player (`@tasuke/sdk`) decides what plays. */
describe('the video of an article', () => {
  afterEach(() => {
    document.body.replaceChildren();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  const reading = async (overrides: Parameters<typeof stubApi>[0] = {}, attributes: Record<string, string> = {}) => {
    const api = stubApi({
      'GET /v1/me/academy': respond.json({ name: null, courses: [], current: null, sections: [], learningPaths: [], certificateCount: 0, companyProgress: false }),
      [`GET /v1/me/articles/${ARTICLE}`]: respond.json(article()),
      [`GET /v1/me/articles/${OTHER}`]: respond.json({ ...article(), id: OTHER, title: 'Otro', text: 'Sin video.', video: null, videos: [] }),
      [`PUT /v1/me/articles/${ARTICLE}/reading`]: () => new Response(null, { status: 204 }),
      [`PUT /v1/me/articles/${OTHER}/reading`]: () => new Response(null, { status: 204 }),
      [`GET ${FILE}`]: respond.json(video()),
      ...overrides,
    });
    const element = await mount<TasukeAcademy>('tasuke-academy', { 'article-id': ARTICLE, ...attributes });
    return { api, element };
  };
  const part = (element: Element, name: string) => shadow(element).querySelector<HTMLElement>(`[part~="${name}"]`);
  const button = (element: Element) => part(element, 'article-video-play');
  const player = (element: Element) => shadow(element).querySelector('video');
  const quality = (element: Element) => shadow(element).querySelector<HTMLSelectElement>('[part~="article-video-quality"]');
  const asked = (calls: readonly StubbedCall[]) => calls.filter(({ path }) => path.includes('/videos/')).map(({ path }) => path);
  const press = async (element: TasukeAcademy, target: HTMLElement | null) => {
    if (target === null) throw new Error('Nothing to press');
    target.focus();
    target.click();
    await settle(element);
  };
  const held = () => {
    const waiting: Array<(response: Response) => void> = [];
    return { answer: () => new Promise<Response>((resolve) => waiting.push(resolve)) as unknown as Response, waiting };
  };

  it('is a button that says how long it is, and nothing of it is asked for', async () => {
    const { api, element } = await reading();
    expect(button(element)?.tagName).toBe('BUTTON');
    expect(text(button(element))).toBe('Reproducir video 4:32');
    expect(button(element)?.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
    expect([asked(api.calls), player(element), button(element)?.querySelector('img')]).toEqual([[], null, null]);
  });

  it('is told of right after the title, which takes the focus, and before the summary and the words; it is drawn over them all', async () => {
    const { element } = await reading();
    const shown = part(element, 'article-video');
    expect([...(part(element, 'article')?.children ?? [])].map((child) => child.getAttribute('part') ?? child.id)).toEqual(['article-title', 'article-video', 'article-summary', 'article-body']);
    expect(text(part(element, 'article-summary'))).toBe(SUMMARY);
    if (shown === null) throw new Error('No video');
    expect(getComputedStyle(shown).order).toBe('-1');
  });

  it('shows its cover, and goes on without one that does not come', async () => {
    const covered = article({ video: { id: VIDEO, duration: LENGTH, coverId: COVER } });
    const { api, element } = await reading({
      [`GET /v1/me/articles/${ARTICLE}`]: respond.json(covered),
      [`GET /v1/me/articles/${ARTICLE}/images/${COVER}`]: () => new Response(new Blob(['webp'], { type: 'image/webp' })),
    });
    const cover = button(element)?.querySelector('img');
    expect([cover?.src.startsWith('blob:'), cover?.alt]).toEqual([true, '']);
    expect(asked(api.calls)).toEqual([]);
    await press(element, button(element));
    expect(player(element)?.getAttribute('poster')).toBe(cover?.src);
    document.body.replaceChildren();
    const without = await reading({ [`GET /v1/me/articles/${ARTICLE}`]: respond.json(covered), [`GET /v1/me/articles/${ARTICLE}/images/${COVER}`]: respond.problem(404, 'ARTICLE_IMAGE_NOT_FOUND') });
    expect([text(button(without.element)), button(without.element)?.querySelector('img')]).toEqual(['Reproducir video 4:32', null]);
  });

  it('is not there in an article that has none, nor in what an API of before answers', async () => {
    for (const answer of [article({ video: null, videos: [] }), article({ video: undefined, videos: [] })]) {
      const { element } = await reading({ [`GET /v1/me/articles/${ARTICLE}`]: respond.json(answer) });
      expect([part(element, 'article-video'), text(part(element, 'article-title') ?? shadow(element).querySelector('#article-title'))]).toEqual([null, TITLE]);
      document.body.replaceChildren();
    }
  });

  it('plays in place with the controls of the browser once pressed, and takes the focus of the button', async () => {
    const { api, element } = await reading();
    await press(element, button(element));
    expect(asked(api.calls)).toEqual([FILE]);
    const shown = player(element);
    expect(button(element)).toBeNull();
    expect([shown?.src, shown?.paused, shown?.getAttribute('aria-label')]).toEqual(['https://store.example.test/720p?first', false, TITLE]);
    expect(['controls', 'playsinline'].map((name) => shown?.hasAttribute(name))).toEqual([true, true]);
    expect(shown?.parentElement?.className).toBe('video-frame'); // its place is the one the button had
    expect(shadow(element).activeElement).toBe(shown);
  });

  it('is asked for once however often the button is pressed, which says that it is loading', async () => {
    const { answer, waiting } = held();
    const { api, element } = await reading({ [`GET ${FILE}`]: answer });
    await press(element, button(element));
    await press(element, button(element));
    expect([text(button(element)), button(element)?.getAttribute('aria-busy'), asked(api.calls).length]).toEqual(['Cargando…', 'true', 1]);
    waiting[0]?.(respond.json(video()));
    await settle(element);
    expect(player(element)).not.toBeNull();
  });

  it('leaves the focus where the customer took it while the video was loading', async () => {
    const { answer, waiting } = held();
    const { element } = await reading({ [`GET ${FILE}`]: answer });
    await press(element, button(element));
    const back = part(element, 'back');
    back?.focus();
    waiting[0]?.(respond.json(video()));
    await settle(element);
    expect(shadow(element).activeElement).toBe(back);
  });

  it('lets the customer choose the quality, and says which one «Automática» plays', async () => {
    const { api, element } = await reading();
    await press(element, button(element));
    const options = () => [...(quality(element)?.options ?? [])].map((option) => [option.value, text(option)]);
    expect(options()).toEqual([['AUTO', 'Automática (720p)'], ['1080p', '900p'], ['720p', '720p'], ['480p', '480p']]);
    expect(quality(element)?.value).toBe('AUTO');
    expect(text(quality(element)?.closest('label')?.querySelector('span'))).toBe('Calidad');
    const [select, shown] = [quality(element), player(element)];
    if (select === null) throw new Error('No quality to choose');
    select.value = '480p';
    select.dispatchEvent(new Event('change'));
    await settle(element);
    expect([player(element), player(element)?.src]).toEqual([shown, 'https://store.example.test/480p?first']);
    expect([quality(element)?.value, options()[0]]).toEqual(['480p', ['AUTO', 'Automática']]);
    expect(asked(api.calls)).toHaveLength(1);
  });

  it('offers no quality to choose when there is only one', async () => {
    const { element } = await reading({ [`GET ${FILE}`]: respond.json(video('first', [version('480p', 640, 360)])) });
    await press(element, button(element));
    expect([player(element)?.src, quality(element)]).toEqual(['https://store.example.test/480p?first', null]);
  });

  describe('with subtitles (ADR-0179 §6)', () => {
    const [SPANISH, ENGLISH] = [{ language: 'es', id: id('1f03') }, { language: 'en', id: id('1f04') }];
    const lines = (one: { id: string }) => `/v1/me/articles/${ARTICLE}/captions/${one.id}`;
    const captioned = (captions: unknown[], extra: Parameters<typeof stubApi>[0] = {}): Parameters<typeof stubApi>[0] => ({
      [`GET /v1/me/articles/${ARTICLE}`]: ({ path }: { path: string }) =>
        respond.json(article({ languages: ['es', 'en'], video: { id: VIDEO, duration: LENGTH, coverId: null, captions }, ...(path.includes('language=en') ? { language: 'en', title: 'Upload the site log' } : {}) })),
      [`GET ${lines(SPANISH)}`]: respond.json({ cues: [{ start: 0, end: 2000, text: 'Abre la obra.' }] }),
      [`GET ${lines(ENGLISH)}`]: respond.json({ cues: [{ start: 0, end: 2000, text: 'Open <the> site.' }] }),
      ...extra,
    });
    const subtitles = (element: Element) => shadow(element).querySelector<HTMLSelectElement>('[part~="article-video-subtitles"]');
    const requested = (calls: readonly StubbedCall[]) => calls.filter(({ path }) => path.includes('/captions/')).map(({ path }) => path);
    const tracks = (element: Element) => [...(player(element)?.textTracks ?? [])].map(({ label, language, mode, cues }) => [label, language, mode, mode === 'disabled' ? 0 : (cues?.length ?? 0)]);
    const pick = async (element: TasukeAcademy, value: string) => {
      const select = subtitles(element);
      if (select === null) throw new Error('No subtitles to choose');
      select.value = value;
      select.dispatchEvent(new Event('change'));
      await settle(element);
    };

    it('offers them beside the quality, off for who hears their language, and asks for the lines of one when it is chosen', async () => {
      const { api, element } = await reading(captioned([SPANISH, ENGLISH]));
      await press(element, button(element));
      expect([...(subtitles(element)?.options ?? [])].map((option) => [option.value, text(option), option.getAttribute('lang')])).toEqual([['', 'Desactivados', null], ['es', 'Español', 'es'], ['en', 'English', 'en']]);
      expect([subtitles(element)?.value, text(subtitles(element)?.closest('label')?.querySelector('span')), requested(api.calls)]).toEqual(['', 'Subtítulos', []]);
      await pick(element, 'es');
      expect([subtitles(element)?.value, requested(api.calls), tracks(element)]).toEqual(['es', [lines(SPANISH)], [['Español', 'es', 'showing', 1], ['English', 'en', 'disabled', 0]]]);
      await pick(element, '');
      expect([subtitles(element)?.value, tracks(element).map(([, , mode]) => mode)]).toEqual(['', ['disabled', 'disabled']]);
    });

    it('begins with them on for who reads another language than the one it is spoken in, also when they change it while it plays', async () => {
      const { api, element } = await reading(captioned([ENGLISH]));
      await press(element, button(element));
      expect([subtitles(element)?.value, requested(api.calls)]).toEqual(['', []]);
      element.setAttribute('lang', 'en');
      await settle(element);
      expect([subtitles(element)?.value, requested(api.calls), text(subtitles(element)?.options[0])]).toEqual(['en', [lines(ENGLISH)], 'Off']);
    });

    it('offers them when there is only one quality, and nothing where there are neither', async () => {
      const single = { [`GET ${FILE}`]: respond.json(video('first', [version('480p', 640, 360)])) };
      const { element } = await reading(captioned([ENGLISH], single));
      await press(element, button(element));
      expect([subtitles(element) === null, quality(element)]).toEqual([false, null]);
      element.remove();
      const { element: bare } = await reading(captioned([], single));
      await press(bare, button(bare));
      expect([player(bare) === null, shadow(bare).querySelector('.video-foot')]).toEqual([false, null]);
    });

    it('says that they did not load, and leaves them off', async () => {
      const { element } = await reading(captioned([ENGLISH], { [`GET ${lines(ENGLISH)}`]: respond.problem(404, 'ARTICLE_CAPTIONS_NOT_FOUND') }));
      await press(element, button(element));
      await pick(element, 'en');
      const failed = part(element, 'article-video-subtitles-error');
      expect([text(failed), failed?.getAttribute('role'), subtitles(element)?.value]).toEqual(['No pudimos cargar los subtítulos.', 'alert', '']);
    });
  });

  describe('heard in another language (ADR-0179 §6)', () => {
    const AUDIO = { language: 'en', id: id('1f05') };
    const SPOKEN = `/v1/me/articles/${ARTICLE}/videos/${AUDIO.id}`;
    const spoken = (extra: Parameters<typeof stubApi>[0] = {}): Parameters<typeof stubApi>[0] => ({
      [`GET /v1/me/articles/${ARTICLE}`]: ({ path }: { path: string }) =>
        respond.json(article({ languages: ['es', 'en'], video: { id: VIDEO, duration: LENGTH, coverId: null, captions: [], audios: [AUDIO] }, ...(path.includes('language=en') ? { language: 'en', title: 'Upload the site log' } : {}) })),
      [`GET ${SPOKEN}`]: respond.json({ ...video('english'), id: AUDIO.id }),
      ...extra,
    });
    const audio = (element: Element) => shadow(element).querySelector<HTMLSelectElement>('[part~="article-video-audio"]');
    const hear = async (element: TasukeAcademy, language: string) => {
      const select = audio(element);
      if (select === null) throw new Error('No sound to choose');
      select.value = language;
      select.dispatchEvent(new Event('change'));
      await settle(element);
    };

    it('offers each language by its name before the rest, and goes on in the one that is chosen', async () => {
      const { api, element } = await reading(spoken());
      await press(element, button(element));
      expect([...(audio(element)?.options ?? [])].map((option) => [option.value, text(option), option.getAttribute('lang')])).toEqual([['es', 'Español', 'es'], ['en', 'English', 'en']]);
      expect([audio(element)?.value, [...shadow(element).querySelectorAll('.video-choice > span')].map(text)]).toEqual(['es', ['Audio', 'Calidad']]);
      const shown = player(element);
      await hear(element, 'en');
      expect([player(element), shown?.src, shown?.paused, audio(element)?.value]).toEqual([shown, 'https://store.example.test/720p?english', false, 'en']);
      expect(asked(api.calls)).toEqual([FILE, SPOKEN]);
    });

    it('begins in the language of who reads it, and asks for that one alone', async () => {
      const { api, element } = await reading(spoken(), { lang: 'en' });
      await press(element, button(element));
      expect([asked(api.calls), audio(element)?.value, text(audio(element)?.closest('label')?.querySelector('span'))]).toEqual([[SPOKEN], 'en', 'Audio']);
    });

    it('says that it could not change it, and goes on as it was', async () => {
      const { element } = await reading(spoken({ [`GET ${SPOKEN}`]: respond.problem(404, 'ARTICLE_VIDEO_NOT_FOUND') }));
      await press(element, button(element));
      await hear(element, 'en');
      const failed = part(element, 'article-video-audio-error');
      expect([text(failed), failed?.getAttribute('role'), audio(element)?.value, player(element)?.src]).toEqual(['No pudimos cambiar el audio.', 'alert', 'es', 'https://store.example.test/720p?first']);
    });
  });

  it.each([
    ['no longer there', respond.problem(404, 'VIDEO_NOT_FOUND'), 'No pudimos cargar el video.'],
    ['of a customer whose session ended', respond.problem(401, 'CUSTOMER_AUTHENTICATION_FAILED'), 'No pudimos confirmar tu sesión. Vuelve a ingresar al sitio e inténtalo otra vez.'],
  ])('says why it could not be loaded, and is asked for again on the same button: %s', async (_, refusal, reason) => {
    const { api, element } = await reading({ [`GET ${FILE}`]: [refusal, refusal.clone(), respond.json(video())] });
    await press(element, button(element));
    const failed = part(element, 'article-video-error');
    expect([text(failed), failed?.getAttribute('role')]).toEqual([reason, 'alert']);
    expect(text(button(element))).toBe('Reintentar');
    expect(shadow(element).activeElement).toBe(button(element));
    while (player(element) === null && asked(api.calls).length < 4) await press(element, button(element));
    expect([player(element)?.paused, part(element, 'article-video-error')]).toEqual([false, null]);
  });

  it('says so when it stops working and another address does not help', async () => {
    const { api, element } = await reading();
    await press(element, button(element));
    for (let i = 0; i < 2; i += 1) {
      player(element)?.dispatchEvent(new Event('error'));
      await settle(element);
    }
    expect(asked(api.calls)).toHaveLength(2);
    expect([player(element), text(part(element, 'article-video-error'))]).toEqual([null, 'No pudimos cargar el video.']);
  });

  it('is let go when the customer leaves the article, and waits to be pressed again', async () => {
    const { element } = await reading();
    await press(element, button(element));
    const shown = player(element);
    element.articleId = OTHER;
    await settle(element);
    expect([shown?.hasAttribute('src'), shown?.paused]).toEqual([false, true]);
    element.articleId = ARTICLE;
    await settle(element);
    expect([player(element), text(button(element))]).toEqual([null, 'Reproducir video 4:32']);
  });

  it('stops when the element leaves the page, and waits at the same second when it comes back', async () => {
    const { element } = await reading();
    await press(element, button(element));
    const shown = player(element);
    if (shown === null) throw new Error('No video');
    shown.dispatchEvent(new Event('loadedmetadata'));
    shown.currentTime = 40;
    shown.dispatchEvent(new Event('timeupdate'));
    element.remove();
    expect([shown.hasAttribute('src'), shown.paused]).toEqual([false, true]);
    document.body.append(element);
    await settle(element);
    shown.currentTime = 0;
    player(element)?.dispatchEvent(new Event('loadedmetadata'));
    expect([player(element)?.src, player(element)?.currentTime, player(element)?.paused]).toEqual(['https://store.example.test/720p?first', 40, true]);
  });

  it('stops when what it is in is hidden, as the closed panel of the launcher, unless it plays in its own window', async () => {
    const observed: Array<{ target: Element; resized: (width: number) => void }> = [];
    vi.stubGlobal(
      'ResizeObserver',
      class {
        private readonly notify: ResizeObserverCallback;
        constructor(notify: ResizeObserverCallback) {
          this.notify = notify;
        }
        observe(target: Element): void {
          observed.push({ target, resized: (width) => this.notify([{ target, contentRect: { width } } as ResizeObserverEntry], this) });
        }
        unobserve(): void {}
        disconnect(): void {}
      },
    );
    const { element } = await reading();
    await press(element, button(element));
    const shown = player(element);
    const watched = observed.find(({ target }) => target === shown);
    watched?.resized(600);
    expect(shown?.paused).toBe(false);
    Object.defineProperty(shadow(element), 'pictureInPictureElement', { configurable: true, value: shown });
    watched?.resized(0);
    expect(shown?.paused).toBe(false);
    Object.defineProperty(shadow(element), 'pictureInPictureElement', { configurable: true, value: null });
    watched?.resized(0);
    expect(shown?.paused).toBe(true);
  });

  it('goes on playing when the customer reads the article in another language: it is the same one', async () => {
    const english = { title: 'Upload the site log', summary: 'The steps to upload it.', text: 'Open the site.', language: 'en' };
    const { api, element } = await reading({ [`GET /v1/me/articles/${ARTICLE}`]: ({ path }) => respond.json(article({ languages: ['es', 'en'], ...(path.includes('language=en') ? english : {}) })) });
    await press(element, button(element));
    const shown = player(element);
    element.setAttribute('lang', 'en');
    await settle(element);
    expect(text(part(element, 'article-body'))).toBe('Open the site.');
    expect([player(element), shown?.paused, shown?.getAttribute('aria-label'), asked(api.calls).length]).toEqual([shown, false, 'Upload the site log', 1]);
  });

  it('speaks the language of the page around the words of the article', async () => {
    const { element } = await reading({ [`GET /v1/me/articles/${ARTICLE}`]: respond.json(article({ language: 'es' })) }, { lang: 'en' });
    expect(text(button(element))).toBe('Play video 4:32');
    expect([part(element, 'article')?.getAttribute('lang'), button(element)?.getAttribute('lang')]).toEqual(['es', 'en']);
    await press(element, button(element));
    expect([text(quality(element)?.closest('label')?.querySelector('span')), text(quality(element)?.options[0]), quality(element)?.closest('[lang]')?.getAttribute('lang')]).toEqual(['Quality', 'Automatic (720p)', 'en']);
  });

  it('is the same in the article offered while a request is written', async () => {
    const api = stubApi({
      'GET /v1/me/topics': respond.json({ items: [{ id: id('2a01'), name: 'Obra', parentTopicId: null, depth: 1 }] }),
      'GET /v1/me/form': respond.json({ fields: [], topics: [], suggestsArticles: true }),
      'POST /v1/me/article-suggestions': respond.json({ items: [{ id: ARTICLE, title: 'Subir el libro de obra', summary: 'Los pasos.', language: 'es' }] }),
      'POST /v1/me/article-suggestions/shown': () => new Response(null, { status: 204 }),
      [`GET /v1/me/articles/${ARTICLE}`]: respond.json(article()),
      [`PUT /v1/me/articles/${ARTICLE}/reading`]: () => new Response(null, { status: 204 }),
      [`GET ${FILE}`]: respond.json(video()),
    });
    const element = await mount<HTMLElement & { updateComplete: Promise<boolean> }>('tasuke-new-ticket');
    const topic = shadow(element).querySelector<HTMLSelectElement>('#topic-1');
    if (topic === null) throw new Error('No topic to choose');
    topic.value = id('2a01');
    topic.dispatchEvent(new Event('change'));
    await settle(element);
    part(element, 'articles-toggle')?.click();
    await settle(element);
    part(element, 'article-button')?.click();
    await settle(element);
    expect(asked(api.calls)).toEqual([]);
    button(element)?.click();
    await settle(element);
    expect([asked(api.calls), player(element)?.src]).toEqual([[FILE], 'https://store.example.test/720p?first']);
  });
});
