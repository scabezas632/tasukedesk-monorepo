import type { ArticleVideo } from '@tasuke/sdk';
import { afterEach, describe, expect, it, vi } from 'vitest';
import '../academy.js';
import '../new-ticket.js';
import type { TasukeAcademy } from '../academy.js';
import { mount, respond, settle, shadow, stubApi, text } from './support.js';
import type { StubbedCall } from './support.js';

const id = (last: string) => `0198f0c1-7b2e-7c3a-9d41-5a6e2f8b${last}`;
const [ARTICLE, OTHER, VIDEO, SECOND] = [id('1e01'), id('1e02'), id('1f01'), id('1f02')];
const FILE = `/v1/me/articles/${ARTICLE}/videos/${VIDEO}`;
const [TITLE, LENGTH] = ['Cómo subir el libro de obra', 272];
const about = { summary: 'Los pasos para subirlo.', number: 4, completion: null, exam: null };
const article = (extra: Record<string, unknown> = {}) => ({
  id: ARTICLE,
  title: 'Subir el libro de obra',
  language: 'es',
  ...about,
  text: `Mira cómo se hace.\n\n![${TITLE}](video:${VIDEO})\n\n## Transcripción\n\nAbre la obra.`,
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

/** ADR-0170 §1: a video is loaded only when the customer asks for it, and the shared player (`@tasuke/sdk`) decides what plays. */
describe('the videos of an article', () => {
  afterEach(() => {
    document.body.replaceChildren();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  const reading = async (overrides: Parameters<typeof stubApi>[0] = {}, attributes: Record<string, string> = {}) => {
    const api = stubApi({
      'GET /v1/me/academy': respond.json({ name: null, courses: [], current: null, sections: [], learningPaths: [], certificateCount: 0, companyProgress: false }),
      [`GET /v1/me/articles/${ARTICLE}`]: respond.json(article()),
      [`GET /v1/me/articles/${OTHER}`]: respond.json({ ...article(), id: OTHER, title: 'Otro', text: 'Sin videos.', videos: [] }),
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

  it('are a button that says what each is about and how long it is, and nothing of them is asked for', async () => {
    const { api, element } = await reading();
    expect(button(element)?.tagName).toBe('BUTTON');
    expect(text(button(element))).toBe(`${TITLE} Reproducir video · 4:32`);
    expect(button(element)?.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
    expect([asked(api.calls), player(element)]).toEqual([[], null]);
    // Where the text says, between what is before it and what is after.
    expect([...(part(element, 'article-body')?.children ?? [])].map(({ tagName }) => tagName)).toEqual(['P', 'DIV', 'H4', 'P']);
  });

  it('play in place with the controls of the browser once pressed, and take the focus of the button', async () => {
    const { api, element } = await reading();
    await press(element, button(element));
    expect(asked(api.calls)).toEqual([FILE]);
    const shown = player(element);
    expect(button(element)).toBeNull();
    expect([shown?.src, shown?.paused, shown?.getAttribute('aria-label')]).toEqual(['https://store.example.test/720p?first', false, TITLE]);
    expect(['controls', 'playsinline'].map((name) => shown?.hasAttribute(name))).toEqual([true, true]);
    expect([shown?.getAttribute('width'), shown?.getAttribute('height')]).toEqual(['1280', '720']); // its place is kept while it loads
    expect(shadow(element).activeElement).toBe(shown);
    expect(text(part(element, 'article-video'))).toContain(TITLE);
  });

  it('are asked for once however often the button is pressed, which says that it is loading', async () => {
    const { answer, waiting } = held();
    const { api, element } = await reading({ [`GET ${FILE}`]: answer });
    await press(element, button(element));
    await press(element, button(element));
    expect([text(button(element)), button(element)?.getAttribute('aria-busy'), asked(api.calls).length]).toEqual([`${TITLE} Cargando…`, 'true', 1]);
    waiting[0]?.(respond.json(video()));
    await settle(element);
    expect(player(element)).not.toBeNull();
  });

  it('leave the focus where the customer took it while the video was loading', async () => {
    const { answer, waiting } = held();
    const { element } = await reading({ [`GET ${FILE}`]: answer });
    await press(element, button(element));
    const back = part(element, 'back');
    back?.focus();
    waiting[0]?.(respond.json(video()));
    await settle(element);
    expect(shadow(element).activeElement).toBe(back);
  });

  it('let the customer choose the quality, and say which one «Automática» plays', async () => {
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

  it('offer no quality to choose when there is only one', async () => {
    const { element } = await reading({ [`GET ${FILE}`]: respond.json(video('first', [version('480p', 640, 360)])) });
    await press(element, button(element));
    expect([player(element)?.src, quality(element)]).toEqual(['https://store.example.test/480p?first', null]);
  });

  it.each([
    ['no longer there', respond.problem(404, 'VIDEO_NOT_FOUND'), 'No pudimos cargar el video.'],
    ['of a customer whose session ended', respond.problem(401, 'CUSTOMER_AUTHENTICATION_FAILED'), 'No pudimos confirmar tu sesión. Vuelve a ingresar al sitio e inténtalo otra vez.'],
  ])('say why one could not be loaded, and are asked for again on the same button: %s', async (_, refusal, reason) => {
    const { api, element } = await reading({ [`GET ${FILE}`]: [refusal, refusal.clone(), respond.json(video())] });
    await press(element, button(element));
    const failed = part(element, 'article-video-error');
    expect([text(failed), failed?.getAttribute('role')]).toEqual([reason, 'alert']);
    expect(text(button(element))).toBe(`${TITLE} Reintentar`);
    expect(shadow(element).activeElement).toBe(button(element));
    while (player(element) === null && asked(api.calls).length < 4) await press(element, button(element));
    expect([player(element)?.paused, part(element, 'article-video-error')]).toEqual([false, null]);
  });

  it('say so when one stops working and another address does not help', async () => {
    const { api, element } = await reading();
    await press(element, button(element));
    for (let i = 0; i < 2; i += 1) {
      player(element)?.dispatchEvent(new Event('error'));
      await settle(element);
    }
    expect(asked(api.calls)).toHaveLength(2);
    expect([player(element), text(part(element, 'article-video-error'))]).toEqual([null, 'No pudimos cargar el video.']);
  });

  it('are let go when the customer leaves the article, and wait to be pressed again', async () => {
    const { element } = await reading();
    await press(element, button(element));
    const shown = player(element);
    element.articleId = OTHER;
    await settle(element);
    expect([shown?.hasAttribute('src'), shown?.paused]).toEqual([false, true]);
    element.articleId = ARTICLE;
    await settle(element);
    expect([player(element), text(button(element))]).toEqual([null, `${TITLE} Reproducir video · 4:32`]);
  });

  it('stop when the element leaves the page, and wait at the same second when it comes back', async () => {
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

  it('stop when what they are in is hidden, as the closed panel of the launcher, but for one that plays in its own window', async () => {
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

  it('play each on its own, also when the article shows one twice', async () => {
    const text_ = `![Primero](video:${VIDEO})\n\n![Otra vez](video:${VIDEO})\n\n![Segundo](video:${SECOND})`;
    const { api, element } = await reading({ [`GET /v1/me/articles/${ARTICLE}`]: respond.json(article({ text: text_, videos: [{ id: VIDEO, duration: LENGTH }] })) });
    const buttons = () => [...shadow(element).querySelectorAll<HTMLElement>('[part~="article-video-play"]')];
    // One whose length the API did not say is offered all the same.
    expect(buttons().map(text)).toEqual(['Primero Reproducir video · 4:32', 'Otra vez Reproducir video · 4:32', 'Segundo Reproducir video']);
    await press(element, buttons()[1] ?? null);
    expect(buttons().map(text)).toEqual(['Primero Reproducir video · 4:32', 'Segundo Reproducir video']);
    expect([player(element)?.getAttribute('aria-label'), asked(api.calls)]).toEqual(['Otra vez', [FILE]]);
  });

  it('speak the language of the page around the words of the article', async () => {
    const { element } = await reading({ [`GET /v1/me/articles/${ARTICLE}`]: respond.json(article({ language: 'es' })) }, { lang: 'en' });
    expect(text(button(element))).toBe(`${TITLE} Play video · 4:32`);
    expect([part(element, 'article')?.getAttribute('lang'), button(element)?.querySelector('[lang]')?.getAttribute('lang')]).toEqual(['es', 'en']);
    await press(element, button(element));
    expect([text(quality(element)?.closest('label')?.querySelector('span')), text(quality(element)?.options[0]), quality(element)?.closest('[lang]')?.getAttribute('lang')]).toEqual(['Quality', 'Automatic (720p)', 'en']);
  });

  it('are the same in the article offered while a request is written', async () => {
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
