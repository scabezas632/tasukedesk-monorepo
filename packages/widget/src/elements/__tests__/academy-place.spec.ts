import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '../academy.js';
import type { TasukeAcademy } from '../academy.js';
import type { AcademyPlace } from '../academy-place.js';
import { click, focused, mount, never, part, parts, recordEvents, respond, settle, shadow, stubApi, text } from './support.js';

const id = (last: string) => `0198f0c1-7b2e-7c3a-9d41-5a6e2f8b${last}`;
const [TOPIC, COURSE, PATH, ONE, TWO, LOOSE] = [id('2a01'), id('3a01'), id('4a01'), id('1e01'), id('1e02'), id('1e03')];
const article = (one: string, title: string, completion: object | null = null) => ({ id: one, title, summary: 'Los pasos.', language: 'es', minutes: 2, hasVideo: false, completion });
const STEPS = [article(ONE, 'Entrar', { completedAt: '2027-01-03T15:00:00.000Z', updated: false }), article(TWO, 'Invitar')];
const COURSE_SUMMARY = {
  id: COURSE, title: 'Primeros pasos', description: 'Para empezar.', audience: null, image: null, minutes: 4, language: 'es', completedCount: 1, articleCount: 2, finishedAt: null, exam: null, givesCertificate: false, certificateLook: null,
};
const WHOLE = { ...COURSE_SUMMARY, sections: [], articles: STEPS };
const PATH_SUMMARY = { id: PATH, title: 'Ser jefe de obra', description: 'En orden.', minutes: 4, language: 'es', courseCount: 1, completedCount: 0, finishedAt: null, givesCertificate: false, courseIds: [COURSE] };
const SECTION = { id: TOPIC, label: 'Presupuestos', articles: [article(LOOSE, 'Crear un presupuesto')], topics: [] };
const reading = (one: ReturnType<typeof article>, section: object | null = null) => ({ ...one, text: 'Abre tu perfil.', number: 1, languages: ['es'], exam: null, givesCertificate: false, videos: [], video: null, section });

/** ADR-0188: the academy says where the customer is, and goes where the page says: each page of it can have an address. */
describe('the place of an academy', () => {
  beforeEach(() => {
    window.history.replaceState(null, '', '/');
  });
  afterEach(() => {
    document.body.replaceChildren();
    window.history.replaceState(null, '', '/');
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  const academy = async ({ at = '', layout = true, routes = {}, attributes = {} }: { readonly at?: string; readonly layout?: boolean; readonly routes?: Parameters<typeof stubApi>[0]; readonly attributes?: Record<string, string> } = {}) => {
    document.body.replaceChildren();
    window.history.replaceState(null, '', `/${at}`);
    const told = recordEvents('tasuke:place-changed');
    const api = stubApi({
      'GET /v1/me/academy': respond.json({ name: 'Academia Obralia', courses: [COURSE_SUMMARY], current: WHOLE, sections: [{ id: TOPIC, label: 'Presupuestos', articleCount: 1, first: [] }, { id: 'other', label: null, articleCount: 1, first: [] }], learningPaths: [PATH_SUMMARY], certificateCount: 1, companyProgress: true }),
      [`GET /v1/me/courses/${COURSE}`]: respond.json(WHOLE),
      [`GET /v1/me/learning-paths/${PATH}`]: respond.json({ ...PATH_SUMMARY, certificateLook: null, courses: [COURSE_SUMMARY] }),
      [`GET /v1/me/academy/sections/${TOPIC}`]: respond.json(SECTION),
      'GET /v1/me/academy/sections/other': respond.json({ ...SECTION, id: 'other', label: null }),
      'GET /v1/me/certificates': respond.json({ items: [] }),
      'GET /v1/me/company-progress/people': respond.json({ items: [], nextCursor: null }),
      'POST /v1/me/article-search': respond.json({ items: [{ ...article(LOOSE, 'Crear un presupuesto'), excerpt: [{ text: 'Los pasos.', found: false }], moment: null, topic: 'Presupuestos', step: null }], courses: [] }),
      ...Object.fromEntries(
        [reading(STEPS[0] as never), reading(STEPS[1] as never), reading(article(LOOSE, 'Crear un presupuesto'), { id: TOPIC, label: 'Presupuestos' })].flatMap((one) => [
          [`GET /v1/me/articles/${one.id}`, respond.json(one)],
          [`PUT /v1/me/articles/${one.id}/reading`, () => new Response(null, { status: 204 })],
        ]),
      ),
      ...routes,
    });
    const element = await mount<TasukeAcademy>('tasuke-academy', { ...(layout ? { layout: 'cover' } : {}), ...attributes });
    await settle(element);
    const places = () => told.map(({ detail }) => (detail as { place: AcademyPlace }).place);
    const asked = () => api.calls.map(({ method, path }) => `${method} ${path}`);
    return { api, element, places, asked };
  };
  const title = (element: Element) => text(shadow(element).querySelector('h2'));
  const menu = (element: Element, name: string) => parts(element, 'menu-item').find((item) => text(item).startsWith(name));
  const to = async (element: TasukeAcademy, place: AcademyPlace) => {
    element.place = place;
    await settle(element);
  };

  it.each([['in a portal', true], ['inside a product', false]])('says where the customer is at each step, %s', async (_, layout) => {
    const { element, places } = await academy({ layout });
    expect([element.place, places()]).toEqual([{}, []]);
    await click(element, menu(element, 'Cursos'));
    await click(element, part(element, 'course-button'));
    await click(element, shadow(element).querySelector<HTMLElement>(`[data-article="${TWO}"]`));
    expect(places()).toEqual([{ page: 'courses' }, { page: 'courses', course: COURSE }, { page: 'courses', course: COURSE, article: TWO }]);
    expect(element.place).toEqual({ page: 'courses', course: COURSE, article: TWO });
    await click(element, menu(element, 'Inicio') ?? parts(element, 'crumb')[0]);
    expect(places().at(-1)).toEqual({});
  });

  it('tells going on with a course once, at its next step', async () => {
    const { element, places } = await academy();
    await click(element, part(element, 'next-step-button'));
    expect(places()).toEqual([{ course: COURSE, article: TWO }]);
  });

  it('opens a course from the address, by the name the home has for it', async () => {
    const { element, places, asked } = await academy({ at: `?tab=2&tasuke-course=${COURSE}` });
    expect(title(element)).toBe('Primeros pasos');
    expect(asked()).toContain(`GET /v1/me/courses/${COURSE}`);
    expect(window.location.search).toBe(`?tab=2&tasuke-course=${COURSE}`); // the address is the page's: the element never writes it
    expect(places()).toEqual([{ course: COURSE }]);
    expect(document.activeElement).toBe(document.body); // nobody pressed anything: the focus stays where the page has it
  });

  it.each([true, false])('opens a lesson of a course of a path from the address, with its course around it (portal: %s)', async (layout) => {
    const { element, asked } = await academy({ layout, at: `?tasuke-path=${PATH}&tasuke-course=${COURSE}&tasuke-article=${TWO}` });
    expect(title(element)).toBe('Invitar');
    expect(text(part(element, layout ? 'course-strip' : 'step-count'))).toContain('Paso 2 de 2');
    expect(asked().filter((call) => call.includes('/sections/'))).toEqual([]);
    await click(element, part(element, 'back'));
    expect(element.place).toEqual({ path: PATH, course: COURSE });
  });

  it('waits for the course before it draws one of its lessons, and asks for no topic meanwhile', async () => {
    const { element, asked } = await academy({ at: `?tasuke-course=${COURSE}&tasuke-article=${LOOSE}`, routes: { [`GET /v1/me/courses/${COURSE}`]: never } });
    expect(part(element, 'article-body')).toBeNull();
    expect(asked().filter((call) => call.includes('/sections/'))).toEqual([]);
  });

  it('names a topic opened from the address as the home does, the one without a name too', async () => {
    expect(title((await academy({ at: `?tasuke-topic=${TOPIC}` })).element)).toBe('Presupuestos');
    expect(title((await academy({ at: '?tasuke-topic=other' })).element)).toBe('Otros artículos');
  });

  it.each([
    ['courses', 'Cursos'],
    ['paths', 'Rutas'],
    ['progress', 'Mi avance'],
    ['company', 'Avance de tu empresa'],
  ])('opens a page of the menu from the address: %s', async (page, name) => {
    const { element } = await academy({ at: `?tasuke-page=${page}` });
    expect(title(element)).toBe(name);
    expect(element.place).toEqual({ page });
  });

  it('opens a certificate from the address, over what gave it', async () => {
    const { element, asked } = await academy({ at: `?tasuke-course=${COURSE}&tasuke-certificate=${COURSE}` });
    expect(asked()).toContain(`PUT /v1/me/certificates/${COURSE}`);
    expect(element.place).toEqual({ course: COURSE, certificate: COURSE });
  });

  it.each(['?tasuke-course=../academy', '?tasuke-path=x', '?tasuke-page=admin', '?tasuke-topic=../../tickets', '?tasuke-certificate=1', '?tasuke-course='])('stays at home with what can be no address, and asks for nothing: «%s»', async (at) => {
    const { element, places, asked } = await academy({ at });
    expect(asked()).toEqual(['GET /v1/me/academy']);
    expect([element.place, places()]).toEqual([{}, []]);
  });

  it('says that a course is no longer there, and has a title for it', async () => {
    const { element } = await academy({ at: `?tasuke-course=${COURSE}`, routes: { [`GET /v1/me/courses/${COURSE}`]: respond.problem(404, 'COURSE_NOT_FOUND'), 'GET /v1/me/academy': never } });
    expect(title(element)).toBe('Curso');
    expect(text(part(element, 'error'))).toContain('Este curso ya no está disponible.');
  });

  it('goes back and forward with the page, and takes the focus it had to where they are', async () => {
    const { element } = await academy();
    await click(element, menu(element, 'Cursos'));
    await click(element, part(element, 'course-button'));
    await click(element, shadow(element).querySelector<HTMLElement>(`[data-article="${TWO}"]`));
    await to(element, { page: 'courses', course: COURSE });
    expect(title(element)).toBe('Primeros pasos');
    expect((focused(element) as HTMLElement | null)?.dataset['article']).toBe(TWO);
    await to(element, { page: 'courses' });
    expect(title(element)).toBe('Cursos');
    await to(element, {});
    expect(element.place).toEqual({});
    await to(element, { page: 'courses', course: COURSE, article: TWO });
    expect([title(element), focused(element)?.tagName]).toEqual(['Invitar', 'H2']);
  });

  it('keeps what they searched for under an article, and never tells the words', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldAdvanceTime: true });
    const { element, places } = await academy();
    const field = part(element, 'search-field') as HTMLInputElement;
    field.value = 'presupuesto';
    field.dispatchEvent(new Event('input', { bubbles: true }));
    await vi.advanceTimersByTimeAsync(400);
    await settle(element);
    expect(places()).toEqual([]);
    await click(element, part(element, 'article-button'));
    expect(places()).toEqual([{ article: LOOSE }]);
    await to(element, {});
    expect(text(part(element, 'results'))).toContain('Crear un presupuesto');
    await click(element, part(element, 'article-button'));
    await to(element, { page: 'courses' });
    expect([title(element), part(element, 'results')]).toEqual(['Cursos', null]);
    expect(JSON.stringify(places())).not.toContain('presupuesto');
  });

  it('goes nowhere when it is told where it already is', async () => {
    const { element, asked } = await academy({ at: `?tasuke-course=${COURSE}` });
    const before = asked().length;
    await to(element, { course: COURSE });
    expect(asked()).toHaveLength(before);
  });

  it('prefers `article-id` to the address, and still opens an article by itself', async () => {
    const { element } = await academy({ at: `?tasuke-course=${COURSE}`, attributes: { 'article-id': LOOSE } });
    expect([title(element), element.place]).toEqual(['Crear un presupuesto', { article: LOOSE }]);
  });

  it('prefers the article that the page names after adding it, before it can read anything, and the place it is told later', async () => {
    await academy({ at: `?tasuke-course=${COURSE}` }); // its answers
    document.body.replaceChildren();
    const element = document.createElement('tasuke-academy');
    document.body.append(element);
    Object.assign(element, { articleId: LOOSE });
    await settle(element);
    Object.assign(element, { apiUrl: 'https://desk.example.test', productKey: 'prod-1', getToken: () => 'customer-token' });
    await settle(element);
    expect([title(element), element.place]).toEqual(['Crear un presupuesto', { article: LOOSE }]);
    await to(element, { course: COURSE });
    expect(element.place).toEqual({ course: COURSE });
  });
});
