import { afterEach, describe, expect, it, vi } from 'vitest';
import '../academy.js';
import type { TasukeAcademy } from '../academy.js';
import { click, mount, part, parts, respond, settle, shadow, stubApi, text } from './support.js';

const id = (last: string) => `0198f0c1-7b2e-7c3a-9d41-5a6e2f8b${last}`;
const [ARTICLE, VIDEO, SPANISH, ENGLISH] = [id('1e01'), id('1f01'), id('1f03'), id('1f04')];
const CAPTIONS = [
  { language: 'es', id: SPANISH },
  { language: 'en', id: ENGLISH },
];
const lines = (one: string) => `GET /v1/me/articles/${ARTICLE}/captions/${one}`;
const FILE = `GET /v1/me/articles/${ARTICLE}/videos/${VIDEO}`;
const article = (captions: unknown[], language = 'es') => ({
  id: ARTICLE,
  title: language === 'es' ? 'Subir el libro de obra' : 'Upload the site log',
  summary: 'Los pasos.',
  language,
  languages: ['es', 'en'],
  number: 4,
  minutes: 1,
  completion: null,
  exam: null,
  text: 'Mira cómo se hace.',
  video: { id: VIDEO, duration: 72, coverId: null, captions },
  videos: [],
});

/** ADR-0181: in the portal, all that the video says is beside it, and its lines take the video to their moment. */
describe('what the video of an article says, in the portal', () => {
  afterEach(() => {
    document.body.replaceChildren();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    localStorage.clear();
  });

  const reading = async (captions: unknown[] = CAPTIONS, attributes: Record<string, string> = { layout: 'cover' }, routes: Parameters<typeof stubApi>[0] = {}) => {
    const api = stubApi({
      'GET /v1/me/academy': respond.json({ name: 'Academia Obralia', courses: [], current: null, sections: [], learningPaths: [], certificateCount: 0, companyProgress: false }),
      [`GET /v1/me/articles/${ARTICLE}`]: respond.json(article(captions)),
      [`GET /v1/me/articles/${ARTICLE}?language=en`]: respond.json(article(captions, 'en')),
      [`PUT /v1/me/articles/${ARTICLE}/reading`]: () => new Response(null, { status: 204 }),
      [lines(SPANISH)]: respond.json({ cues: [{ start: 0, end: 7000, text: 'Vamos a subir\nel libro de obra.' }, { start: 8000, end: 20_000, text: 'Abre la obra.' }, { start: 65_000, end: 70_000, text: 'Elige <Subir>.' }] }),
      [lines(ENGLISH)]: respond.json({ cues: [{ start: 0, end: 7000, text: 'Let’s upload the site log.' }] }),
      [FILE]: respond.json({ id: VIDEO, duration: 72, versions: [{ quality: '480p', width: 854, height: 480, size: 1_000_000, address: { method: 'GET', url: 'https://store.example.test/480p', headers: {}, expiresAt: '2027-01-01T00:00:00.000Z' } }] }),
      ...routes,
    });
    const element = await mount<TasukeAcademy>('tasuke-academy', { 'article-id': ARTICLE, ...attributes });
    await settle(element);
    return { api, element };
  };
  const script = (element: Element) => part(element, 'article-video-script');
  const said = (element: Element) => parts(element, 'article-video-line').map((line) => `${line.getAttribute('aria-current') === 'true' ? '• ' : ''}${text(line)}`);
  const line = (element: Element, words: string) => parts(element, 'article-video-line').find((one) => text(one).includes(words)) as HTMLElement;
  const player = (element: Element) => shadow(element).querySelector('video');
  const moves = async (element: TasukeAcademy, seconds: number) => {
    const video = player(element);
    if (video === null) throw new Error('No video');
    video.currentTime = seconds;
    video.dispatchEvent(new Event('timeupdate'));
    await settle(element);
  };

  it('is written beside it with the moment of each line, before the video is asked for', async () => {
    const { api, element } = await reading();
    expect([script(element)?.closest('[part=article-video]'), text(script(element)?.querySelector('h3'))]).toEqual([part(element, 'article-video'), 'Lo que dice el video']);
    expect(said(element)).toEqual(['0:00 Vamos a subir el libro de obra.', '0:08 Abre la obra.', '1:05 Elige <Subir>.']);
    expect(script(element)?.querySelector('ol')?.getAttribute('lang')).toBe('es');
    expect(api.calls.filter(({ path }) => path.includes('/videos/'))).toEqual([]);
  });

  it('is not there without subtitles, nor when they do not arrive, nor inside a product, which asks for none', async () => {
    const without = await reading([]);
    expect([script(without.element), part(without.element, 'article-video-play')]).toEqual([null, expect.anything()]);
    document.body.replaceChildren();
    const failed = await reading(CAPTIONS, { layout: 'cover' }, { [lines(SPANISH)]: respond.problem(503, 'UNAVAILABLE') });
    expect([script(failed.element), part(failed.element, 'article-video-subtitles-error')]).toEqual([null, null]);
    document.body.replaceChildren();
    const inside = await reading(CAPTIONS, {});
    expect([script(inside.element), inside.api.calls.filter(({ path }) => path.includes('/captions/'))]).toEqual([null, []]);
  });

  it('takes the video to the line that is pressed, which begins it, and marks the one that is said', async () => {
    const { element } = await reading();
    const pressed = line(element, 'Abre la obra');
    pressed.focus();
    await click(element, pressed);
    const video = player(element);
    video?.dispatchEvent(new Event('loadedmetadata'));
    await settle(element);
    expect([video?.currentTime, video?.paused, shadow(element).activeElement]).toEqual([8, false, line(element, 'Abre la obra')]); // whoever follows the lines stays in them
    expect(said(element)).toEqual(['0:00 Vamos a subir el libro de obra.', '• 0:08 Abre la obra.', '1:05 Elige <Subir>.']);
    await moves(element, 66);
    expect(said(element).at(-1)).toBe('• 1:05 Elige <Subir>.');
    video?.pause();
    await click(element, line(element, 'Vamos a subir'));
    expect([player(element), video?.currentTime, video?.paused]).toEqual([video, 0, false]);
  });

  it('is one stop of the keyboard, walked with the arrows', async () => {
    const { element } = await reading();
    const stops = () => parts(element, 'article-video-line').map((one) => one.tabIndex);
    const key = async (name: string) => {
      const event = new KeyboardEvent('keydown', { key: name, bubbles: true, composed: true, cancelable: true });
      shadow(element).activeElement?.dispatchEvent(event);
      await settle(element);
      return [event.defaultPrevented, text(shadow(element).activeElement).slice(0, 4)];
    };
    expect(stops()).toEqual([0, -1, -1]);
    line(element, 'Vamos a subir').focus();
    expect([await key('ArrowDown'), await key('End'), await key('ArrowDown'), await key('ArrowUp'), await key('Home'), await key('a')]).toEqual([[true, '0:08'], [true, '1:05'], [true, '1:05'], [true, '0:08'], [true, '0:00'], [false, '0:00']]);
    await click(element, line(element, 'Elige'));
    player(element)?.dispatchEvent(new Event('loadedmetadata'));
    await settle(element);
    expect(stops()).toEqual([-1, -1, 0]); // the one that is said
  });

  it('follows the language the article is read in', async () => {
    const { element } = await reading();
    element.setAttribute('lang', 'en');
    await settle(element);
    await settle(element);
    expect([text(script(element)?.querySelector('h3')), said(element), script(element)?.querySelector('ol')?.getAttribute('lang')]).toEqual(['What the video says', ['0:00 Let’s upload the site log.'], 'en']);
  });

  it('may have the whole page, without the course beside it, while something is read', async () => {
    const { element } = await reading();
    const wide = () => part(element, 'widen');
    const cover = () => shadow(element).querySelector('.cover')?.classList.contains('wide');
    expect([text(wide()), cover()]).toEqual(['Ampliar', false]);
    await click(element, wide());
    expect([text(wide()), cover()]).toEqual(['Reducir', true]);
    element.articleId = undefined;
    await settle(element);
    expect([wide(), cover()]).toEqual([null, false]); // every other page has its cover
    element.articleId = ARTICLE;
    await settle(element);
    expect([text(wide()), cover()]).toEqual(['Reducir', true]);
    await click(element, wide());
    expect(cover()).toBe(false);
  });

  describe('with the video in its place', () => {
    const expand = (element: Element) => part(element, 'article-video-expand');
    const named = (element: Element) => expand(element)?.getAttribute('aria-label');
    const isAlone = (element: Element) => shadow(element).querySelector('.video-stage')?.classList.contains('expanded');
    const playing = async (...how: Parameters<typeof reading>) => {
      const { element } = await reading(...how);
      await click(element, part(element, 'article-video-play'));
      player(element)?.dispatchEvent(new Event('loadedmetadata'));
      await settle(element);
      return element;
    };

    it('goes with a button of the bar, which brings it back', async () => {
      const element = await playing();
      const button = expand(element);
      expect([button?.closest('[part=article-video-controls]'), named(element), button?.title, isAlone(element)]).toEqual([part(element, 'article-video-controls'), 'Expandir video', 'Expandir video', false]);
      button?.focus();
      await click(element, button);
      expect([named(element), isAlone(element), shadow(element).activeElement]).toEqual(['Reducir video', true, button]);
      expect(shadow(element).querySelector('.cover')?.classList.contains('wide')).toBe(false); // the course stays where it is
      await click(element, button);
      expect([named(element), isAlone(element)]).toEqual(['Expandir video', false]);
    });

    it('stays so in the next one the browser opens, before it is played', async () => {
      const element = await playing();
      await click(element, expand(element));
      document.body.replaceChildren();
      const next = await reading();
      expect(isAlone(next.element)).toBe(true);
      document.body.replaceChildren();
      const back = await playing();
      await click(back, expand(back));
      document.body.replaceChildren();
      expect(isAlone((await reading()).element)).toBe(false);
    });

    it('works all the same where the browser keeps nothing', async () => {
      vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
        throw new Error('QuotaExceededError');
      });
      vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
        throw new Error('SecurityError');
      });
      const element = await playing();
      await click(element, expand(element));
      expect(isAlone(element)).toBe(true);
    });

    it('has no such button without subtitles, nor inside a product: nothing is beside the video', async () => {
      const without = await playing([]);
      expect([expand(without), part(without, 'article-video-settings')]).toEqual([null, expect.anything()]);
      document.body.replaceChildren();
      const inside = await playing(CAPTIONS, {});
      expect([expand(inside), part(inside, 'article-video-settings')]).toEqual([null, expect.anything()]);
    });

    it('shows the line that is said when it comes back, wherever the list was left', async () => {
      const element = await playing();
      const list = script(element)?.querySelector('ol') as HTMLElement;
      vi.spyOn(list, 'clientHeight', 'get').mockImplementation(() => (isAlone(element) ? 0 : 100));
      parts(element, 'article-video-line').forEach((one, place) => {
        vi.spyOn(one.parentElement as HTMLElement, 'offsetTop', 'get').mockImplementation(() => (isAlone(element) ? 0 : place * 200));
        vi.spyOn(one.parentElement as HTMLElement, 'offsetHeight', 'get').mockImplementation(() => (isAlone(element) ? 0 : 40));
      });
      await moves(element, 1);
      await click(element, expand(element));
      await moves(element, 66);
      expect(list.scrollTop).toBe(0);
      await click(element, expand(element));
      await settle(element);
      expect(list.scrollTop).toBe(400 - 100 / 4);
      await moves(element, 9);
      expect(list.scrollTop).toBe(200 - 100 / 4); // and goes on following
    });
  });

  it('has no such button inside a product', async () => {
    const { element } = await reading(CAPTIONS, {});
    expect(part(element, 'widen')).toBeNull();
  });
});
