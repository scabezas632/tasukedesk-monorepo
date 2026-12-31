import { afterEach, describe, expect, it, vi } from 'vitest';
import '../academy.js';
import type { TasukeAcademy } from '../academy.js';
import { click, focused, mount, part, parts, respond, settle, shadow, stubApi, text } from './support.js';

const id = (last: string) => `0198f0c1-7b2e-7c3a-9d41-5a6e2f8b${last}`;
const [COURSE, VIDEO, SPANISH] = [id('3a01'), id('1f01'), id('1f03')];
const DAY = '2027-01-03T15:00:00.000Z';
const articleId = (place: number) => id(`1e${String(place).padStart(2, '0')}`);
/** `count` articles, of which the first `done` are completed. */
const articles = (count: number, done: number) =>
  Array.from({ length: count }, (_, index) => ({ id: articleId(index + 1), title: `Artículo ${index + 1}`, summary: 'Los pasos.', language: 'es', minutes: 2, completion: index < done ? { completedAt: DAY, updated: false } : null }));
const courseOf = (count = 3, done = 1, overrides: object = {}) => ({
  id: COURSE,
  title: 'Primeros pasos',
  description: 'Lo que conviene saber el primer día.',
  audience: null,
  minutes: 6,
  language: 'es',
  completedCount: done,
  finishedAt: null as string | null,
  exam: { questionCount: 10, passMark: 80, passedAt: null as string | null } as object | null,
  givesCertificate: true,
  certificateLook: null,
  sections: [] as object[],
  articles: articles(count, done),
  ...overrides,
});
const section = (title: string, places: number[], completedCount: number) => ({ title, language: 'es', articleIds: places.map(articleId), minutes: 2 * places.length, completedCount });
const SECTIONS = [section('Antes de empezar', [1, 2], 2), section('Tu primer día', [3, 4], 1), section('Al cerrar', [5], 0)];
const sectioned = () => courseOf(5, 3, { sections: SECTIONS });
const CAPTIONS = [{ language: 'es', id: SPANISH }];

/** ADR-0186: a portal has no side column. The course is over the lesson, and its content beside the video, or beside the words where there is none. */
describe('a lesson of a course, in the portal', () => {
  afterEach(() => {
    document.body.replaceChildren();
    vi.unstubAllGlobals();
    localStorage.clear();
  });

  /** `video`: the subtitles of the video that every article has; without it they have none. */
  const lesson = async ({ course = courseOf(), video, screen, at = 2, attributes = { layout: 'cover' } }: { course?: ReturnType<typeof courseOf>; video?: unknown[]; screen?: object | null | undefined; at?: number; attributes?: Record<string, string> } = {}) => {
    const { articles: steps, ...summary } = course;
    stubApi({
      'GET /v1/me/academy': respond.json({ name: 'Academia Obralia', courses: [{ ...summary, articleCount: steps.length }], current: course, sections: [], learningPaths: [], certificateCount: 0, companyProgress: false }),
      [`GET /v1/me/courses/${COURSE}`]: respond.json(course),
      ...Object.fromEntries(
        steps.flatMap((article) => [
          [
            `GET /v1/me/articles/${article.id}`,
            respond.json({ ...article, text: 'Abre tu perfil.', screen, number: 1, exam: null, givesCertificate: false, videos: [], video: video === undefined ? null : { id: VIDEO, duration: 72, coverId: null, captions: video } }),
          ],
          [`GET /v1/me/articles/${article.id}/captions/${SPANISH}`, respond.json({ cues: [{ start: 0, end: 7000, text: 'Abre la obra.' }, { start: 8000, end: 20_000, text: 'Elige Subir.' }] })],
          [`PUT /v1/me/articles/${article.id}/reading`, () => new Response(null, { status: 204 })],
        ]),
      ),
    });
    const element = await mount<TasukeAcademy>('tasuke-academy', attributes);
    await settle(element);
    await click(element, part(element, attributes['layout'] === 'cover' ? 'cover-course' : 'next-step-button'));
    if (attributes['layout'] === 'cover') await click(element, part(element, 'course-continue') ?? parts(element, 'article-button')[0]);
    if (element.articleId !== articleId(at)) element.articleId = articleId(at);
    await settle(element);
    await settle(element);
    return element;
  };
  const content = (element: Element) => part(element, 'course-content');
  const stepsOf = (element: Element) => parts(element, 'content-step').map((step) => `${step.closest('[aria-current]') === null ? '' : '• '}${text(step)}`);
  const step = (element: Element, words: string) => parts(element, 'content-step').find((one) => text(one).includes(words));
  const tabs = (element: Element) => parts(element, 'video-tab').map((tab) => `${text(tab)}${tab.getAttribute('aria-selected') === 'true' ? '*' : ''}`);
  const tab = (element: Element, words: string) => parts(element, 'video-tab').find((one) => text(one) === words) as HTMLElement;
  const headings = (element: Element) => parts(element, 'content-section-button').map((one) => `${text(one)}${one.getAttribute('aria-expanded') === 'true' ? '*' : ''}`);
  const heading = (element: Element, words: string) => parts(element, 'content-section-button').find((one) => text(one).includes(words));

  describe('the screen it explains (ADR-0189)', () => {
    const SCREEN = { name: 'Documentos', url: 'https://app.example.test/documents?tab=1' };
    const link = (element: Element) => part(element, 'screen-link');

    it('is opened in another tab from the end of its words, which stay where they are', async () => {
      const element = await lesson({ screen: SCREEN });
      const card = part(element, 'screen');
      expect(card?.compareDocumentPosition(part(element, 'article-body') as Node)).toBe(Node.DOCUMENT_POSITION_PRECEDING);
      expect([text(card?.querySelector('h3')), text(card?.querySelector('p'))]).toEqual(['Hazlo ahora', 'Abre Documentos en otra pestaña y sigue los pasos ahí. Esta página queda abierta.']);
      expect(text(link(element))).toBe('Abrir Documentos (en otra pestaña)');
      expect(['href', 'target', 'rel'].map((name) => link(element)?.getAttribute(name))).toEqual([SCREEN.url, '_blank', 'noopener noreferrer']);
    });

    it('is there with a video too, and in an article read outside a course', async () => {
      const filmed = await lesson({ screen: SCREEN, video: CAPTIONS });
      expect(link(filmed)).not.toBeNull();
      document.body.replaceChildren();
      const alone = await lesson({ screen: SCREEN });
      await click(alone, parts(alone, 'menu-item').find((item) => text(item) === 'Inicio'));
      alone.articleId = articleId(2);
      await settle(alone);
      await settle(alone);
      expect([part(alone, 'course-strip'), text(link(alone))]).toEqual([null, 'Abrir Documentos (en otra pestaña)']);
    });

    it('is not named without one, before the article is read, nor inside a product', async () => {
      for (const screen of [null, undefined]) {
        expect(part(await lesson({ screen }), 'screen')).toBeNull();
        document.body.replaceChildren();
      }
      expect(part(await lesson({ screen: SCREEN, attributes: {} }), 'screen')).toBeNull();
    });
  });

  describe('over it', () => {
    it('has the name of the course, which leads to it, the step and how far the customer is, with the exam counted', async () => {
      const element = await lesson();
      const strip = part(element, 'course-strip');
      expect([text(part(element, 'back')), text(part(element, 'step-count'))]).toEqual(['Primeros pasos', 'Paso 2 de 4']);
      const bar = strip?.querySelector('progress');
      expect([bar?.value, bar?.max, bar?.getAttribute('aria-label')]).toEqual([1, 4, '1 de 4 pasos completados']);
      await click(element, part(element, 'back'));
      expect([element.articleId, text(shadow(element).querySelector('h2')), text(focused(element))]).toEqual([undefined, 'Primeros pasos', '2 Artículo 2 Los pasos. Lectura, 2 min Sigues aquí']); // where they were in it
    });

    it('is the only place that says the step, and there is no side column nor anything to fold it', async () => {
      const element = await lesson();
      expect([parts(element, 'step-count').length, part(element, 'cover'), part(element, 'widen'), part(element, 'course-card')]).toEqual([1, null, null, null]);
    });

    it('is not over an article outside a course, nor inside a product', async () => {
      const inside = await lesson({ attributes: {} });
      expect([part(inside, 'course-strip'), part(inside, 'course-content'), part(inside, 'course-card')]).toEqual([null, null, expect.anything()]);
    });
  });

  describe('beside its video', () => {
    it('has the content of the course first, and what the video says in a second tab', async () => {
      const element = await lesson({ video: CAPTIONS });
      expect(tabs(element)).toEqual(['Contenido del curso*', 'Lo que dice el video']);
      expect([content(element)?.closest('[part=article-video]'), part(element, 'article-video-script')]).toEqual([part(element, 'article-video'), null]);
      await click(element, tab(element, 'Lo que dice el video'));
      expect(tabs(element)).toEqual(['Contenido del curso', 'Lo que dice el video*']);
      expect([content(element), parts(element, 'article-video-line').map(text)]).toEqual([null, ['0:00 Abre la obra.', '0:08 Elige Subir.']]);
    });

    it('names its panel by the tab that is chosen, and the tabs are one stop of the keyboard, walked with the arrows', async () => {
      const element = await lesson({ video: CAPTIONS });
      const panel = () => shadow(element).querySelector('[role=tabpanel]');
      const key = async (name: string) => {
        focused(element)?.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, composed: true, cancelable: true }));
        await settle(element);
        return [text(focused(element)), text(shadow(element).getElementById(panel()?.getAttribute('aria-labelledby') ?? ''))];
      };
      expect(parts(element, 'video-tab').map(({ tabIndex }) => tabIndex)).toEqual([0, -1]);
      tab(element, 'Contenido del curso').focus();
      expect([await key('ArrowRight'), await key('ArrowRight'), await key('End'), await key('Home')]).toEqual([
        ['Lo que dice el video', 'Lo que dice el video'],
        ['Contenido del curso', 'Contenido del curso'],
        ['Lo que dice el video', 'Lo que dice el video'],
        ['Contenido del curso', 'Contenido del curso'],
      ]);
      expect(parts(element, 'video-tab').map((one) => one.getAttribute('aria-controls'))).toEqual([panel()?.id, panel()?.id]);
    });

    it('opens the next lesson with the content again', async () => {
      const element = await lesson({ video: CAPTIONS });
      await click(element, tab(element, 'Lo que dice el video'));
      element.articleId = articleId(3);
      await settle(element);
      await settle(element);
      expect([tabs(element)[0], stepsOf(element)[2]]).toEqual(['Contenido del curso*', '• 3 Artículo 3 Lectura, 2 min']);
    });

    it('has only the content, without tabs, where the video has no subtitles', async () => {
      const element = await lesson({ video: [] });
      expect([tabs(element), text(content(element)?.querySelector('h3')), stepsOf(element).length]).toEqual([[], 'Contenido del curso', 4]);
    });

    it('goes whole when the video takes its place', async () => {
      const element = await lesson({ video: [] });
      await click(element, part(element, 'article-video-play'));
      expect(shadow(element).querySelector('.video-stage > .video-side')?.contains(content(element))).toBe(true);
    });
  });

  describe('says what it is', () => {
    const about = (element: Element) => text(parts(element, 'article-length').find((one) => one.closest('[part=content-step]') === null));

    it('beside its title, and at its foot a video is watched and a text is read', async () => {
      const video = await lesson({ video: CAPTIONS });
      expect([about(video), text(part(video, 'complete'))]).toEqual(['Video, 2 min', 'Marcar como visto y seguir']);
      document.body.replaceChildren();
      const reading = await lesson();
      expect([about(reading), text(part(reading, 'complete'))]).toEqual(['Lectura, 2 min', 'Marcar como leído y seguir']);
    });

    it('only in a portal', async () => {
      const element = await lesson({ video: CAPTIONS, attributes: {} });
      expect([about(element), text(part(element, 'complete'))]).toEqual(['unos 2 minutos', 'Marcar como leído y seguir']);
    });
  });

  describe('beside its words, without a video', () => {
    it('has the content of the course, once', async () => {
      const element = await lesson();
      expect([parts(element, 'course-content').length, content(element)?.closest('.reading-aside')]).toEqual([1, expect.anything()]);
      expect(tabs(element)).toEqual([]);
    });
  });

  describe('the content of the course', () => {
    it('says each step, how long it takes, which ones are done and the one on screen, up to the certificate', async () => {
      const element = await lesson();
      expect(stepsOf(element)).toEqual(['Artículo 1 Completado Lectura, 2 min', '• 2 Artículo 2 Lectura, 2 min', '3 Artículo 3 Lectura, 2 min', '4 Examen 10 preguntas']);
      expect(text(part(element, 'content-certificate'))).toBe('Certificado Al terminar');
    });

    it('tells a video from a reading with its icon, whose word is only for who does not see it: beside the title there is no room for both', async () => {
      const course = courseOf();
      const element = await lesson({ course: { ...course, articles: course.articles.map((article, index) => ({ ...article, hasVideo: index === 1 })) }, video: CAPTIONS });
      const lengths = parts(element, 'content-step').map((one) => one.querySelector('.length'));
      expect(lengths.map((length) => text(length?.querySelector('.visually-hidden')))).toEqual(['Lectura,', 'Video,', 'Lectura,', '']);
      const [reading, video, , exam] = lengths.map((length) => length?.querySelector('svg')?.innerHTML);
      expect([reading, video, exam].includes(undefined)).toBe(false);
      expect(new Set([reading, video, exam]).size).toBe(3);
    });

    it('opens any other step, whatever is left before it', async () => {
      const element = await lesson();
      await click(element, step(element, 'Artículo 3'));
      expect([element.articleId, stepsOf(element)[2]]).toEqual([articleId(3), '• 3 Artículo 3 Lectura, 2 min']);
    });

    it('leads to the exam, which the course has at its end', async () => {
      const element = await lesson();
      await click(element, step(element, 'Examen'));
      await settle(element);
      expect(element.articleId).toBeUndefined();
      expect(part(element, 'course-content')).toBeNull();
    });

    it('never counts the steps of a long course together: its list moves on its own', async () => {
      const element = await lesson({ course: courseOf(20, 9), at: 10 });
      expect(stepsOf(element)).toHaveLength(21);
    });

    it('shows the steps under their sections, with how many of each are done', async () => {
      const element = await lesson({ course: sectioned(), at: 4 });
      expect(headings(element)).toEqual(['Antes de empezar 2 de 2 Artículos completados: 2 de 2*', 'Tu primer día 1 de 2 Artículos completados: 1 de 2*', 'Al cerrar 0 de 1 Artículos completados: 0 de 1*']);
      expect(stepsOf(element)).toEqual(['Artículo 1 Completado Lectura, 2 min', 'Artículo 2 Completado Lectura, 2 min', 'Artículo 3 Completado Lectura, 2 min', '• 4 Artículo 4 Lectura, 2 min', '5 Artículo 5 Lectura, 2 min', '6 Examen 10 preguntas']);
    });

    it('folds a section and opens it again, each on its own', async () => {
      const element = await lesson({ course: sectioned(), at: 4 });
      await click(element, heading(element, 'Antes de empezar'));
      expect([headings(element).filter((one) => one.endsWith('*')).length, step(element, 'Artículo 1')]).toEqual([2, undefined]);
      await click(element, heading(element, 'Antes de empezar'));
      expect(step(element, 'Artículo 1')).toBeDefined();
    });

    it('opens only the section of the step on screen in a long course, and that of the step they go to', async () => {
      const places = (from: number) => Array.from({ length: 6 }, (_, index) => from + index);
      const element = await lesson({ course: courseOf(12, 1, { sections: [section('Primera', places(1), 1), section('Segunda', places(7), 0)] }), at: 2 });
      expect(headings(element).map((one) => one.endsWith('*'))).toEqual([true, false]);
      await click(element, heading(element, 'Segunda'));
      expect(headings(element).map((one) => one.endsWith('*'))).toEqual([true, true]);
      await click(element, step(element, 'Artículo 8'));
      await settle(element);
      expect(headings(element).map((one) => one.endsWith('*'))).toEqual([false, true]);
    });
  });
});
