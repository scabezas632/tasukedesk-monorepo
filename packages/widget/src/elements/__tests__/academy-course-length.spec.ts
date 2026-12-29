import { afterEach, describe, expect, it, vi } from 'vitest';
import '../academy.js';
import type { TasukeAcademy } from '../academy.js';
import { click, mount, part, parts, respond, shadow, stubApi, text } from './support.js';

const id = (last: string) => `0198f0c1-7b2e-7c3a-9d41-5a6e2f8b${last}`;
const [NEW, BEGUN, DONE, PATH, TOPIC] = [id('3a01'), id('3a02'), id('3a03'), id('4a01'), id('5a01')];
const ARTICLES = [id('1e01'), id('1e02'), id('1e03')];
const DAY = '2027-01-03T15:00:00.000Z';
const read = { completedAt: DAY, updated: false };
const FIELD = 'Para quien registra el día a día en terreno';

const article = (index: number, minutes: number, done = false) => ({ id: ARTICLES[index] as string, title: `Artículo ${index + 1}`, summary: 'Los pasos.', language: 'es', minutes, completion: done ? read : null });
const course = (courseId: string, title: string, overrides: object = {}) => ({
  id: courseId,
  title,
  description: `De qué trata ${title}.`,
  audience: null as string | null,
  language: 'es',
  articleCount: 3,
  minutes: 12,
  completedCount: 0,
  finishedAt: null as string | null,
  exam: null,
  givesCertificate: false,
  ...overrides,
});
const COURSES = [course(NEW, 'Primeros pasos en la obra', { audience: FIELD }), course(BEGUN, 'Presupuestos', { completedCount: 1, minutes: 80 }), course(DONE, 'Cierre de obra', { completedCount: 3, finishedAt: DAY })];
const whole = (summary: object, done = 0, overrides: object = {}) => ({ ...summary, certificateLook: null, articles: [article(0, 3, done > 0), article(1, 1, done > 1), article(2, 65, done > 2)], sections: [], ...overrides });
const path = (overrides: object = {}) => ({ id: PATH, title: 'Ser jefe de obra', description: 'Tres cursos en orden.', language: 'es', courseCount: 3, minutes: 104, completedCount: 0, finishedAt: null, givesCertificate: false, ...overrides });

/** ADR-0178 §3: what a customer wants to know before they start. */
describe('<tasuke-academy>: how long it takes and who it is for', () => {
  afterEach(() => {
    document.body.replaceChildren();
    vi.unstubAllGlobals();
  });

  const academy = async (overrides: Parameters<typeof stubApi>[0] = {}, home: object = {}, attributes: Record<string, string> = {}) => {
    document.body.replaceChildren();
    stubApi({
      'GET /v1/me/academy': respond.json({ name: 'Academia Obralia', courses: COURSES, current: null, sections: [{ id: TOPIC, label: 'Acceso', articleCount: 3 }], learningPaths: [path()], certificateCount: 0, companyProgress: false, ...home }),
      [`GET /v1/me/courses/${NEW}`]: respond.json(whole(COURSES[0] as object)),
      [`GET /v1/me/courses/${BEGUN}`]: respond.json(whole(COURSES[1] as object, 1)),
      [`GET /v1/me/learning-paths/${PATH}`]: respond.json({ ...path(), certificateLook: null, courses: COURSES }),
      [`GET /v1/me/academy/sections/${TOPIC}`]: respond.json({ id: TOPIC, label: 'Acceso', articles: [article(0, 3), article(1, 1, true), article(2, 65)], topics: [] }),
      [`GET /v1/me/articles/${ARTICLES[2] as string}`]: respond.json({ ...article(2, 65), languages: ['es'], text: 'Abre tu perfil.', number: 1, exam: null, givesCertificate: false, videos: [], section: null }),
      [`PUT /v1/me/articles/${ARTICLES[2] as string}/reading`]: () => new Response(null, { status: 204 }),
      ...overrides,
    });
    return mount<TasukeAcademy>('tasuke-academy', attributes);
  };
  const entry = (element: Element, name: string) => parts(element, 'menu-item').find((item) => text(item).startsWith(name));
  const listed = async (name: 'Cursos' | 'Rutas', ...given: Parameters<typeof academy>) => {
    const element = await academy(...given);
    await click(element, entry(element, name));
    return element;
  };
  const opened = async (courseId: string, ...given: Parameters<typeof academy>) => {
    const element = await listed('Cursos', ...given);
    await click(element, parts(element, 'course-button').find((row) => row.getAttribute('data-course') === courseId));
    return element;
  };

  it('is said of each course in the list: the length until they start it, and who it is for when it says so', async () => {
    const element = await listed('Cursos');
    expect(parts(element, 'course-button').map((row) => text(row.querySelector('.progress')))).toEqual(['3 artículos · unos 12 minutos', '1 de 3 artículos', expect.stringContaining('Completado el')]);
    expect(parts(element, 'course-button').map((row) => text(row.querySelector('.audience')))).toEqual([FIELD, '', '']);
  });

  it.each([
    [1, 'es', '3 artículos · 1 minuto'],
    [59, 'es', '3 artículos · unos 59 minutos'],
    [60, 'es', '3 artículos · cerca de 1 h'],
    [80, 'es', '3 artículos · cerca de 1 h 20 min'],
    [1, 'en', '3 articles · 1 minute In Spanish'],
    [12, 'en', '3 articles · about 12 minutes In Spanish'],
    [120, 'en', '3 articles · about 2 h In Spanish'],
  ])('is an estimate, and says so: %i minutes, in %s', async (minutes, lang, said) => {
    const element = await academy({}, { courses: [course(NEW, 'Uno', { minutes })] }, { lang });
    await click(element, entry(element, lang === 'es' ? 'Cursos' : 'Courses'));
    expect(text(part(element, 'course-button')?.querySelector('.progress'))).toBe(said);
  });

  it('counts the exam apart, which takes each person what it takes', async () => {
    const element = await listed('Cursos', {}, { courses: [course(NEW, 'Uno', { exam: { questionCount: 5, passMark: 80, passedAt: null } })] });
    expect(text(part(element, 'course-button')?.querySelector('.progress'))).toBe('3 artículos y un examen · unos 12 minutos');
  });

  it('is said in the page of the course, all of it and each article, also once it is started', async () => {
    const element = await opened(NEW);
    expect([text(part(element, 'course-audience')), text(part(element, 'course-length'))]).toEqual([FIELD, '3 artículos · unos 12 minutos']);
    expect(parts(element, 'article-length').map(text)).toEqual(['3 min', '1 min', '1 h 5 min']);
    expect(part(element, 'course-section-length')).toBeNull();
    const begun = await opened(BEGUN);
    expect([part(begun, 'course-audience'), text(part(begun, 'course-length'))]).toEqual([null, '3 artículos · cerca de 1 h 20 min']);
  });

  it('says who it is for in the language of the course', async () => {
    const element = await opened(NEW, { [`GET /v1/me/courses/${NEW}`]: respond.json(whole({ ...COURSES[0], language: 'en', audience: 'For site crews' })) });
    expect(part(element, 'course-audience')?.getAttribute('lang')).toBe('en');
  });

  it('is said of each section in the page of the course, and not beside an article', async () => {
    const sections = [
      { title: 'Lo básico', language: 'es', articleIds: ARTICLES.slice(0, 2), minutes: 4, completedCount: 0 },
      { title: 'Al cerrar', language: 'es', articleIds: ARTICLES.slice(2), minutes: 65, completedCount: 0 },
    ];
    const element = await opened(NEW, { [`GET /v1/me/courses/${NEW}`]: respond.json(whole(COURSES[0] as object, 0, { sections })) });
    expect(parts(element, 'course-section-length').map(text)).toEqual(['4 min', '1 h 5 min']);
    await click(element, parts(element, 'article-button').find((row) => row.getAttribute('data-article') === ARTICLES[2]));
    expect([part(element, 'course-card') === null, parts(element, 'course-section-length')]).toEqual([false, []]);
  });

  it('is said of a path and of each of its courses, and who the next one is for', async () => {
    const element = await listed('Rutas');
    expect(text(part(element, 'learning-path-button')?.querySelector('.progress'))).toBe('3 cursos · cerca de 1 h 44 min');
    await click(element, part(element, 'learning-path-button'));
    expect(text(part(element, 'learning-path-length'))).toBe('3 cursos · cerca de 1 h 44 min');
    expect(part(element, 'learning-path-progress')).toBeNull();
    expect([...(part(element, 'learning-path-courses')?.querySelectorAll('.progress') ?? [])].map(text)).toEqual(['3 artículos · unos 12 minutos', '1 de 3 artículos', expect.stringContaining('Completado el')]);
    expect([...(part(element, 'learning-path-courses')?.querySelectorAll('.audience') ?? [])].map(text)).toEqual([FIELD]);
  });

  it('is still said of a path that is started, beside how far they are', async () => {
    const begun = { ...path({ completedCount: 1 }), certificateLook: null, courses: COURSES };
    const element = await listed('Rutas', { [`GET /v1/me/learning-paths/${PATH}`]: respond.json(begun) });
    await click(element, part(element, 'learning-path-button'));
    expect([text(part(element, 'learning-path-length')), text(part(element, 'learning-path-progress'))]).toEqual(['3 cursos · cerca de 1 h 44 min', '1 de 3 cursos']);
  });

  it('is said of each article of a topic, and of the one that is open', async () => {
    const element = await academy();
    await click(element, part(element, 'topic-button'));
    expect(parts(element, 'article-length').map(text)).toEqual(['3 min', '1 min', '1 h 5 min']);
    await click(element, parts(element, 'article-button')[2]);
    expect(parts(element, 'article-length').map(text)).toEqual(['cerca de 1 h 5 min']);
    expect(shadow(element).querySelector('article [part~="article-length"]')).toBeNull();
  });

  it('is said in the cover, where that is what tells of the course', async () => {
    const element = await opened(NEW, {}, {}, { layout: 'cover' });
    const cover = part(element, 'cover');
    expect([text(cover?.querySelector('[part~="course-audience"]')), text(cover?.querySelector('[part~="course-length"]'))]).toEqual([FIELD, '3 artículos · unos 12 minutos']);
  });
});
