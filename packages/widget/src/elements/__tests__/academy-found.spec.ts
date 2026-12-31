import { afterEach, describe, expect, it, vi } from 'vitest';
import '../academy.js';
import type { TasukeAcademy } from '../academy.js';
import { click, mount, part, parts, respond, settle, shadow, stubApi, text } from './support.js';

const id = (last: string) => `0198f0c1-7b2e-7c3a-9d41-5a6e2f8b${last}`;
const [TOPIC, MINE, OTHER, READ, WATCHED, LOOSE, VIDEO] = [id('2a01'), id('3a01'), id('3a02'), id('1e01'), id('1e02'), id('1e03'), id('1f01')];
const piece = (words: string, found = false) => ({ text: words, found });
const article = (one: string, title: string, overrides: object = {}) => ({ id: one, title, summary: 'Los pasos.', language: 'es', minutes: 2, hasVideo: false, completion: null, ...overrides });
const found = (one: object, overrides: object = {}) => ({ ...one, excerpt: [piece('Parte de un '), piece('presupuesto', true), piece(' anterior.')], moment: null, topic: null, step: null, ...overrides });
const course = (one: string, title: string, overrides: object = {}) => ({
  id: one,
  title,
  description: 'Desde la plantilla.',
  audience: null,
  image: null,
  minutes: 2,
  language: 'es',
  completedCount: 0,
  finishedAt: null,
  exam: null,
  givesCertificate: true,
  certificateLook: null,
  ...overrides,
});
const whole = (summary: ReturnType<typeof course>, articles: object[]) => ({ ...summary, sections: [], articles });
const [READING, WATCHING] = [article(READ, 'Crear un presupuesto'), article(WATCHED, 'Subir el libro de obra', { hasVideo: true })];
const [YOURS, BUDGETS] = [course(MINE, 'Primeros pasos', { completedCount: 1 }), course(OTHER, 'Presupuestos de principio a fin')];
const MARKED = { title: [piece('Presupuestos', true), piece(' de principio a fin')], description: [piece('Desde la '), piece('plantilla', true), piece('.')] };
const FOUND_COURSE = { ...BUDGETS, articleCount: 2, marked: MARKED };
const IN_COURSE = found(READING, { topic: 'Presupuestos', step: { courseId: OTHER, title: BUDGETS.title, number: 1 } });
const SAID = found(WATCHING, {
  excerpt: [piece('Los pasos.')],
  moment: { seconds: 64, excerpt: [piece('un plano, un '), piece('presupuesto', true), piece(' o una foto')] },
  topic: 'Aplicación móvil',
  step: { courseId: MINE, title: YOURS.title, number: 4 },
});

/** ADR-0187: what the search of the academy finds, courses and what the videos say included. */
describe('what a search of the academy finds', () => {
  afterEach(() => {
    document.body.replaceChildren();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  const search = async (answer: object, { attributes = { layout: 'cover' }, slotted = '', topics = true }: { readonly attributes?: Record<string, string>; readonly slotted?: string; readonly topics?: boolean } = {}) => {
    document.body.replaceChildren();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldAdvanceTime: true });
    const read = (one: typeof READING, video: object | null) => ({ ...one, text: 'Mira cómo se hace.', number: 1, languages: ['es'], exam: null, givesCertificate: false, videos: [], video, section: null });
    const api = stubApi({
      'GET /v1/me/academy': respond.json({
        name: 'Academia Obralia',
        courses: [{ ...YOURS, articleCount: 5 }, { ...BUDGETS, articleCount: 2 }],
        current: whole(YOURS, [article(LOOSE, 'Lo primero')]),
        sections: topics ? [{ id: TOPIC, label: 'Presupuestos', articleCount: 1, first: [READING] }] : [],
        learningPaths: [],
        certificateCount: 0,
        companyProgress: false,
      }),
      'POST /v1/me/article-search': respond.json(answer),
      [`GET /v1/me/academy/courses/${OTHER}`]: respond.json(whole(BUDGETS, [READING])),
      [`GET /v1/me/articles/${READ}`]: respond.json(read(READING, { id: VIDEO, duration: 72, coverId: null, captions: [] })),
      [`GET /v1/me/articles/${WATCHED}`]: respond.json(read(WATCHING, { id: VIDEO, duration: 72, coverId: null, captions: [] })),
      [`PUT /v1/me/articles/${READ}/reading`]: () => new Response(null, { status: 204 }),
      [`PUT /v1/me/articles/${WATCHED}/reading`]: () => new Response(null, { status: 204 }),
      [`GET /v1/me/articles/${WATCHED}/videos/${VIDEO}`]: respond.json({
        id: VIDEO,
        duration: 72,
        versions: [{ quality: '480p', width: 854, height: 480, size: 1_000_000, address: { method: 'GET', url: 'https://store.example.test/480p', headers: {}, expiresAt: '2027-01-01T00:00:00.000Z' } }],
      }),
    });
    const element = await mount<TasukeAcademy>('tasuke-academy', attributes);
    element.insertAdjacentHTML('beforeend', slotted);
    await settle(element);
    const input = shadow(element).querySelector<HTMLInputElement>('input[type="search"]');
    if (input === null) throw new Error('No search field');
    input.focus();
    input.value = 'presupuesto';
    input.dispatchEvent(new Event('input'));
    await vi.advanceTimersByTimeAsync(400);
    await settle(element);
    return { api, element, input };
  };
  const titles = (element: Element) => [...shadow(element).querySelectorAll('h2, h3')].map((heading) => `${heading.tagName} ${text(heading)}`);
  const marked = (root: Element | null | undefined) => [...(root?.querySelectorAll('mark, strong') ?? [])].map((one) => `${one.localName} ${text(one)}`);
  const videosAsked = (calls: ReadonlyArray<{ readonly path: string }>) => calls.filter(({ path }) => path.includes('/videos/')).length;

  it('in a portal are the courses and the articles, counted together', async () => {
    const { element } = await search({ courses: [FOUND_COURSE], items: [IN_COURSE, SAID] });
    expect(titles(element)).toEqual(['H2 3 resultados con «presupuesto»', 'H3 Curso', 'H3 Artículos']);
    expect([text(part(element, 'found')), part(element, 'about')]).toEqual(['3 resultados con «presupuesto»', null]);
    const card = part(element, 'found-courses')?.querySelector('[part~="course-button"]');
    expect(text(card)).toBe('Presupuestos de principio a fin Desde la plantilla. 2 artículos · unos 2 minutos Con certificado Ver el curso');
    expect(marked(card)).toEqual(['mark Presupuestos', 'strong plantilla']);
  });

  it('says of each article where it is, and of a video when it says it', async () => {
    const { element } = await search({ courses: [], items: [IN_COURSE, SAID, found(article(LOOSE, 'Lo primero'), { step: { courseId: OTHER, title: BUDGETS.title, number: 2 } }), found(article(id('1e04'), 'Suelto'))] });
    const rows = parts(element, 'article-button');
    expect(rows.map((row) => text(row))).toEqual([
      'Crear un presupuesto Parte de un presupuesto anterior. Tema: Presupuestos. Es el paso 1 de «Presupuestos de principio a fin». Lectura, 2 min',
      'Subir el libro de obra En 1:04 dice: «un plano, un presupuesto o una foto» Tema: Aplicación móvil. Es el paso 4 de tu curso. Video, desde 1:04',
      'Lo primero Parte de un presupuesto anterior. Es el paso 2 de «Presupuestos de principio a fin». Lectura, 2 min',
      'Suelto Parte de un presupuesto anterior. Lectura, 2 min',
    ]);
    expect(rows.map((row) => marked(row))).toEqual(Array.from({ length: 4 }, () => ['strong presupuesto']));
  });

  it('is not nothing when it is only a course, which opens and has the way back', async () => {
    const { element } = await search({ courses: [FOUND_COURSE], items: [] });
    expect(titles(element)).toEqual(['H2 1 resultado con «presupuesto»', 'H3 Curso']);
    const card = part(element, 'course-button');
    await click(element, card);
    await settle(element);
    expect(titles(element)[0]).toBe('H2 Presupuestos de principio a fin');
    element.shadowRoot?.querySelector<HTMLElement>('[part~="crumb"], [part~="back"]')?.click();
    await settle(element);
    expect((await search({ courses: [FOUND_COURSE, { ...FOUND_COURSE, id: id('3a03') }], items: [] })).element).toSatisfy((other: Element) => titles(other)[1] === 'H3 Cursos');
  });

  it('starts the video of an article at the moment it says it, once', async () => {
    const { api, element } = await search({ courses: [], items: [SAID] });
    await click(element, part(element, 'article-button'));
    await settle(element);
    const video = shadow(element).querySelector('video');
    video?.dispatchEvent(new Event('loadedmetadata'));
    await settle(element);
    expect([video?.currentTime, video?.paused, videosAsked(api.calls)]).toEqual([64, false, 1]);
    expect(text(shadow(element).activeElement)).toBe('Subir el libro de obra');
    element.articleId = undefined;
    await settle(element);
    element.articleId = WATCHED; // the page around opens it, who asks for no moment
    await settle(element);
    expect([shadow(element).querySelector('video'), videosAsked(api.calls)]).toEqual([null, 1]);
  });

  it('asks for no video of an article that says it in its words', async () => {
    const { api, element } = await search({ courses: [], items: [IN_COURSE] });
    await click(element, part(element, 'article-button'));
    await settle(element);
    expect([part(element, 'article-video-play') !== null, videosAsked(api.calls)]).toEqual([true, 0]);
  });

  it('leads on from its foot to the topics and to the ways out of the page around', async () => {
    const { element, input } = await search({ courses: [], items: [IN_COURSE] }, { slotted: '<a slot="elsewhere" href="https://www.example.com/ayuda">Ayuda</a>' });
    const more = part(element, 'found-more');
    expect([text(more), more?.querySelector('slot')?.assignedElements().map(text)]).toEqual(['¿No es lo que buscas? Ver los temas', ['Ayuda']]);
    await click(element, part(element, 'see-topics'));
    await settle(element);
    expect([input.value, text(shadow(element).activeElement)]).toEqual(['', 'Respuestas por tema']);
    expect(part((await search({ courses: [], items: [IN_COURSE] }, { topics: false })).element, 'found-more')).toBeNull();
  });

  it('inside a product are only the articles, as before, with the moment a video says it', async () => {
    const { api, element } = await search({ courses: [FOUND_COURSE], items: [IN_COURSE, SAID] }, { attributes: {} });
    expect(titles(element)).toEqual(['H2 2 artículos con «presupuesto»']);
    expect([part(element, 'found-courses'), part(element, 'found-more'), text(part(element, 'about'))]).toEqual([null, null, 'En toda la academia']);
    expect(parts(element, 'article-button').map((row) => text(row))).toEqual([
      'Crear un presupuesto Parte de un presupuesto anterior. 2 min',
      'Subir el libro de obra En 1:04 dice: «un plano, un presupuesto o una foto» 2 min',
    ]);
    await click(element, parts(element, 'article-button')[1]);
    await settle(element);
    expect(videosAsked(api.calls)).toBe(1);
  });

  it('shows what an API before this one answers', async () => {
    const { excerpt, ...before } = IN_COURSE;
    const { element } = await search({ items: [{ ...READING, excerpt }] });
    expect(before.topic).toBe('Presupuestos');
    expect([titles(element)[0], text(part(element, 'article-button'))]).toEqual(['H2 1 resultado con «presupuesto»', 'Crear un presupuesto Parte de un presupuesto anterior. Lectura, 2 min']);
  });
});
