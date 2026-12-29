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
  type Choice = 'quality' | 'subtitles' | 'audio' | 'speed';
  const gear = (element: Element) => part(element, 'article-video-settings');
  const menu = (element: Element) => part(element, 'article-video-menu');
  const items = (element: Element) => [...(menu(element)?.querySelectorAll<HTMLElement>('[role^="menuitem"]') ?? [])];
  /** What the gear offers, each with what is chosen; the menu is left closed. */
  const offers = async (element: TasukeAcademy) => {
    await press(element, gear(element));
    const said = items(element).map((item) => [...item.querySelectorAll('strong, span')].map(text));
    await press(element, gear(element));
    return said;
  };
  /** What there is to choose of one of them, and which one is chosen; the menu is left closed. */
  const choices = async (element: TasukeAcademy, name: Choice) => {
    await press(element, gear(element));
    await press(element, part(element, `article-video-${name}`));
    const said = items(element).slice(1).map((item) => `${item.getAttribute('aria-checked') === 'true' ? '• ' : ''}${text(item)}`);
    await press(element, gear(element));
    return said;
  };
  const choose = async (element: TasukeAcademy, name: Choice, option: string) => {
    await press(element, gear(element));
    await press(element, part(element, `article-video-${name}`));
    await press(element, items(element).find((item) => text(item) === option) ?? null);
  };
  const key = async (element: TasukeAcademy, target: Element | null | undefined, name: string) => {
    const event = new KeyboardEvent('keydown', { key: name, bubbles: true, composed: true, cancelable: true });
    target?.dispatchEvent(event);
    await settle(element);
    return event.defaultPrevented;
  };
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

  it('plays in place with its own controls once pressed, and takes the focus of the button', async () => {
    const { api, element } = await reading();
    await press(element, button(element));
    expect(asked(api.calls)).toEqual([FILE]);
    const shown = player(element);
    expect(button(element)).toBeNull();
    expect([shown?.src, shown?.paused, shown?.getAttribute('aria-label')]).toEqual(['https://store.example.test/720p?first', false, TITLE]);
    expect(['controls', 'playsinline'].map((name) => shown?.hasAttribute(name))).toEqual([false, true]);
    expect(part(element, 'article-video-controls')?.closest('.video-frame')).toBe(shown?.parentElement);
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

  it('lets the customer choose the quality in the gear, and says which one «Automática» plays', async () => {
    const { api, element } = await reading();
    await press(element, button(element));
    expect(await offers(element)).toEqual([['Calidad', 'Automática (720p)'], ['Velocidad', 'Normal']]);
    expect(await choices(element, 'quality')).toEqual(['• Automática (720p)', '900p', '720p', '480p']);
    const shown = player(element);
    await choose(element, 'quality', '480p');
    expect([player(element), player(element)?.src, menu(element)]).toEqual([shown, 'https://store.example.test/480p?first', null]);
    expect(await choices(element, 'quality')).toEqual(['Automática', '900p', '720p', '• 480p']);
    expect(asked(api.calls)).toHaveLength(1);
  });

  it('offers no quality to choose when there is only one', async () => {
    const { element } = await reading({ [`GET ${FILE}`]: respond.json(video('first', [version('480p', 640, 360)])) });
    await press(element, button(element));
    expect(player(element)?.src).toBe('https://store.example.test/480p?first');
    expect(await offers(element)).toEqual([['Velocidad', 'Normal']]);
  });

  describe('its controls (ADR-0179 §6)', () => {
    const line = (element: Element) => part(element, 'article-video-time') as HTMLInputElement | null;
    const label = (element: Element, name: string) => part(element, name)?.getAttribute('aria-label');
    const playing = async () => {
      const { element } = await reading();
      await press(element, button(element));
      const shown = player(element);
      if (shown === null) throw new Error('No video');
      shown.dispatchEvent(new Event('loadedmetadata'));
      return { element, shown };
    };

    it('say where it is and how long it is, and take it elsewhere', async () => {
      const { element, shown } = await playing();
      shown.currentTime = 65.4;
      shown.dispatchEvent(new Event('timeupdate'));
      await settle(element);
      expect([line(element)?.getAttribute('aria-label'), line(element)?.value, line(element)?.max, line(element)?.getAttribute('aria-valuetext')]).toEqual(['Avance', '65.4', '272', '1:05 de 4:32']);
      expect(text(part(element, 'article-video-clock'))).toBe('1:05 / 4:32');
      const time = line(element);
      if (time === null) throw new Error('No line');
      time.value = '100';
      time.dispatchEvent(new Event('input'));
      expect(shown.currentTime).toBe(100);
    });

    it('stop it and go on, and turn its sound off and on, each named by what it does', async () => {
      const { element, shown } = await playing();
      expect(label(element, 'article-video-toggle')).toBe('Pausar');
      await press(element, part(element, 'article-video-toggle'));
      expect([shown.paused, label(element, 'article-video-toggle')]).toEqual([true, 'Reproducir']);
      await press(element, part(element, 'article-video-toggle'));
      expect(shown.paused).toBe(false);
      await press(element, part(element, 'article-video-mute'));
      expect([shown.muted, label(element, 'article-video-mute')]).toEqual([true, 'Activar el sonido']);
      const volume = part(element, 'article-video-volume') as HTMLInputElement | null;
      if (volume === null) throw new Error('No volume');
      expect([volume.getAttribute('aria-label'), volume.value]).toEqual(['Volumen', '0']);
      volume.value = '0.3';
      volume.dispatchEvent(new Event('input'));
      await settle(element);
      expect([shown.muted, shown.volume, label(element, 'article-video-mute')]).toEqual([false, 0.3, 'Silenciar']);
    });

    it('answer to the keyboard, and leave alone what is not theirs', async () => {
      const { element, shown } = await playing();
      shown.currentTime = 50;
      expect([await key(element, shown, 'ArrowRight'), shown.currentTime]).toEqual([true, 55]);
      expect([await key(element, line(element), 'ArrowLeft'), shown.currentTime]).toEqual([true, 50]);
      expect([await key(element, shown, ' '), shown.paused]).toEqual([true, true]);
      expect([await key(element, gear(element), ' '), await key(element, shown, 'Tab'), shown.paused]).toEqual([false, false, true]);
    });

    it('have a speed to choose, written as numbers are', async () => {
      const { element, shown } = await playing();
      expect(await choices(element, 'speed')).toEqual(['0,5×', '0,75×', '• Normal', '1,25×', '1,5×', '2×']);
      await choose(element, 'speed', '1,5×');
      expect([shown.playbackRate, await offers(element)]).toEqual([1.5, [['Calidad', 'Automática (720p)'], ['Velocidad', '1,5×']]]);
    });

    it('have a menu that is walked with the arrows, and that gives the focus back to the gear', async () => {
      const { element } = await playing();
      const at = () => shadow(element).activeElement;
      expect(['aria-haspopup', 'aria-expanded', 'aria-label'].map((name) => gear(element)?.getAttribute(name))).toEqual(['menu', 'false', 'Ajustes']);
      await press(element, gear(element));
      expect([gear(element)?.getAttribute('aria-expanded'), menu(element)?.getAttribute('role'), menu(element)?.getAttribute('aria-label'), text(at())]).toEqual(['true', 'menu', 'Ajustes', 'Calidad Automática (720p)']);
      await key(element, at(), 'ArrowDown');
      expect(text(at())).toBe('Velocidad Normal');
      await key(element, at(), 'ArrowDown');
      expect(text(at())).toBe('Calidad Automática (720p)');
      await key(element, at(), 'End');
      await key(element, at(), 'ArrowRight');
      expect([menu(element)?.getAttribute('aria-label'), text(at()), at()?.getAttribute('role')]).toEqual(['Velocidad', 'Normal', 'menuitemradio']);
      await key(element, at(), 'Home');
      expect(text(at())).toBe('Volver Velocidad');
      await key(element, at(), 'ArrowLeft');
      expect(text(at())).toBe('Velocidad Normal');
      expect([await key(element, at(), 'Escape'), menu(element), at() === gear(element)]).toEqual([true, null, true]);
      await choose(element, 'quality', '480p');
      expect(at()).toBe(gear(element));
    });

    it('are left with Tab from the menu, which closes', async () => {
      const { element } = await playing();
      await press(element, gear(element));
      expect([await key(element, shadow(element).activeElement, 'Tab'), menu(element), shadow(element).activeElement === gear(element)]).toEqual([false, null, true]);
    });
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
    /** The button that turns them on and off, and whether they are on. */
    const toggle = (element: Element) => part(element, 'article-video-subtitles-toggle');
    const on = (element: Element) => toggle(element)?.getAttribute('aria-pressed') === 'true';
    const said = (element: Element) => [...shadow(element).querySelectorAll('.video-lines span')].map(text);
    const requested = (calls: readonly StubbedCall[]) => calls.filter(({ path }) => path.includes('/captions/')).map(({ path }) => path);
    const tracks = (element: Element) => [...(player(element)?.textTracks ?? [])].filter(({ mode }) => mode !== 'showing').map(({ label, language }) => [label, language]);

    it('offers them in the gear, off for who hears their language, and asks for the lines of one when it is chosen', async () => {
      const { api, element } = await reading(captioned([SPANISH, ENGLISH]));
      await press(element, button(element));
      expect(await offers(element)).toEqual([['Calidad', 'Automática (720p)'], ['Subtítulos', 'Desactivados'], ['Velocidad', 'Normal']]);
      expect(await choices(element, 'subtitles')).toEqual(['• Desactivados', 'Español', 'English']);
      expect([on(element), requested(api.calls)]).toEqual([false, []]);
      await choose(element, 'subtitles', 'English');
      // Drawn over the video, where its controls do not cover them: the browser shows none.
      expect([on(element), requested(api.calls), said(element)]).toEqual([true, [lines(ENGLISH)], ['Open <the> site.']]);
      expect(tracks(element)).toEqual([['Español', 'es'], ['English', 'en']]);
      expect(shadow(element).querySelector('.video-lines')?.getAttribute('lang')).toBe('en');
      await choose(element, 'subtitles', 'Desactivados');
      expect([on(element), said(element)]).toEqual([false, []]);
    });

    it('turns them on and off with one button, in the language of who reads', async () => {
      const { element } = await reading(captioned([SPANISH, ENGLISH]));
      await press(element, button(element));
      expect(toggle(element)?.getAttribute('aria-label')).toBe('Subtítulos');
      await press(element, toggle(element));
      expect([on(element), said(element)]).toEqual([true, ['Abre la obra.']]);
      await press(element, toggle(element));
      expect([on(element), said(element)]).toEqual([false, []]);
    });

    it('begins with them on for who reads another language than the one it is spoken in, also when they change it while it plays', async () => {
      const { api, element } = await reading(captioned([ENGLISH]));
      await press(element, button(element));
      expect([on(element), requested(api.calls)]).toEqual([false, []]);
      element.setAttribute('lang', 'en');
      await settle(element);
      expect([on(element), requested(api.calls), await choices(element, 'subtitles')]).toEqual([true, [lines(ENGLISH)], ['Off', '• English']]);
    });

    it('offers them when there is only one quality, and no button where there are none', async () => {
      const single = { [`GET ${FILE}`]: respond.json(video('first', [version('480p', 640, 360)])) };
      const { element } = await reading(captioned([ENGLISH], single));
      await press(element, button(element));
      expect([toggle(element) === null, await offers(element)]).toEqual([false, [['Subtítulos', 'Desactivados'], ['Velocidad', 'Normal']]]);
      element.remove();
      const { element: bare } = await reading(captioned([], single));
      await press(bare, button(bare));
      expect([player(bare) === null, toggle(bare), await offers(bare)]).toEqual([false, null, [['Velocidad', 'Normal']]]);
    });

    it('says that they did not load, and leaves them off', async () => {
      const { element } = await reading(captioned([ENGLISH], { [`GET ${lines(ENGLISH)}`]: respond.problem(404, 'ARTICLE_CAPTIONS_NOT_FOUND') }));
      await press(element, button(element));
      await press(element, toggle(element));
      const failed = part(element, 'article-video-subtitles-error');
      expect([text(failed), failed?.getAttribute('role'), on(element)]).toEqual(['No pudimos cargar los subtítulos.', 'alert', false]);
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

    it('offers each language by its name, and goes on in the one that is chosen', async () => {
      const { api, element } = await reading(spoken());
      await press(element, button(element));
      expect(await offers(element)).toEqual([['Calidad', 'Automática (720p)'], ['Audio', 'Español'], ['Velocidad', 'Normal']]);
      expect(await choices(element, 'audio')).toEqual(['• Español', 'English']);
      const shown = player(element);
      await choose(element, 'audio', 'English');
      expect([player(element), shown?.src, shown?.paused, await choices(element, 'audio')]).toEqual([shown, 'https://store.example.test/720p?english', false, ['Español', '• English']]);
      expect(asked(api.calls)).toEqual([FILE, SPOKEN]);
    });

    it('begins in the language of who reads it, and asks for that one alone', async () => {
      const { api, element } = await reading(spoken(), { lang: 'en' });
      await press(element, button(element));
      expect([asked(api.calls), await choices(element, 'audio')]).toEqual([[SPOKEN], ['Español', '• English']]);
    });

    it('says that it could not change it, and goes on as it was', async () => {
      const { element } = await reading(spoken({ [`GET ${SPOKEN}`]: respond.problem(404, 'ARTICLE_VIDEO_NOT_FOUND') }));
      await press(element, button(element));
      await choose(element, 'audio', 'English');
      const failed = part(element, 'article-video-audio-error');
      expect([text(failed), failed?.getAttribute('role'), await choices(element, 'audio'), player(element)?.src]).toEqual(['No pudimos cambiar el audio.', 'alert', ['• Español', 'English'], 'https://store.example.test/720p?first']);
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
    expect([await offers(element), gear(element)?.closest('[lang]')?.getAttribute('lang')]).toEqual([[['Quality', 'Automatic (720p)'], ['Speed', 'Normal']], 'en']);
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
