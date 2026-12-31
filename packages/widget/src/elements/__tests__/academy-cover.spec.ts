import { COURSE_DRAWINGS, automaticDrawing, pictureOfDrawing } from '@tasuke/sdk';
import { afterEach, describe, expect, it, vi } from 'vitest';
import '../academy.js';
import type { TasukeAcademy } from '../academy.js';
import { click, focused, mount, part, parts, respond, settle, shadow, stubApi, text } from './support.js';

const id = (last: string) => `0198f0c1-7b2e-7c3a-9d41-5a6e2f8b${last}`;
const [ACCESS, FIRST_STEPS, SAFETY] = [id('2a01'), id('3a01'), id('3a02')];
const DAY = '2027-01-03T15:00:00.000Z';
const look = { design: { header: 'band', frame: 'classic', medal: true, title: { es: 'Certificado', en: 'Certificate' } }, brand: { logo: null, header: '#1e3a8a', headerInk: '#ffffff', accent: '#1e3a8a', ink: '#111827', soft: '#585d68' } };
const articleId = (place: number) => id(`1e${String(place).padStart(2, '0')}`);
/** `count` articles, of which the first `done` are completed. */
const articles = (count: number, done: number) =>
  Array.from({ length: count }, (_, index) => ({ id: articleId(index + 1), title: `Artículo ${index + 1}`, summary: 'Los pasos.', language: 'es', minutes: 2, completion: index < done ? { completedAt: DAY, updated: false } : null }));
const walk = (count = 3, done = 1, overrides: object = {}) => ({
  id: FIRST_STEPS,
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
  sections: [],
  articles: articles(count, done),
  ...overrides,
});
const summaryOf = ({ articles: steps, ...course }: ReturnType<typeof walk>, overrides: object = {}) => ({ ...course, articleCount: steps.length, ...overrides });
const other = summaryOf(walk(4, 0), { id: SAFETY, title: 'Seguridad en la obra' });
const home = (current: ReturnType<typeof walk> | null, overrides: object = {}) => ({
  name: 'Academia Obralia',
  courses: current === null ? [] : [summaryOf(current), other],
  current,
  sections: [{ id: ACCESS, label: 'Acceso', articleCount: 7 }],
  learningPaths: [],
  certificateCount: 1,
  companyProgress: false,
  ...overrides,
});

/** The colours of the ground of each picture of a course under `root`, and what each course has by itself (ADR-0182 §2). */
const pictures = (root: Element | null | undefined) => [...(root?.querySelectorAll('.course-picture') ?? [])].map((picture) => picture.querySelector('rect')?.getAttribute('fill'));
const groundOf = (course: { readonly id: string }) => pictureOfDrawing(automaticDrawing(course.id)).ground;

/** ADR-0176 §3, ADR-0186: the academy as the page of a portal. The coloured part is over each page, and in the home it has the course to go on with. */
describe('<tasuke-academy layout="cover">', () => {
  afterEach(() => {
    document.body.replaceChildren();
    vi.unstubAllGlobals();
  });

  const academy = async (answer: object = home(walk()), attributes: Record<string, string> = { layout: 'cover' }, routes: Parameters<typeof stubApi>[0] = {}) => {
    document.body.replaceChildren();
    const { current } = answer as { current: ReturnType<typeof walk> | null };
    const steps = current?.articles ?? [];
    stubApi({
      'GET /v1/me/academy': respond.json(answer),
      [`GET /v1/me/academy/sections/${ACCESS}`]: respond.json({ id: ACCESS, label: 'Acceso', articles: articles(1, 0), topics: [] }),
      'GET /v1/me/certificates': respond.json({ items: [] }),
      ...(current !== null && { [`GET /v1/me/courses/${FIRST_STEPS}`]: respond.json(current) }),
      ...Object.fromEntries(
        steps.flatMap((article) => [
          [`GET /v1/me/articles/${article.id}`, respond.json({ ...article, text: 'Abre tu perfil.', number: 1, exam: null, givesCertificate: false, videos: [] })],
          [`PUT /v1/me/articles/${article.id}/reading`, () => new Response(null, { status: 204 })],
        ]),
      ),
      ...routes,
    });
    return mount<TasukeAcademy>('tasuke-academy', attributes);
  };
  const slots = (element: Element) => [...shadow(element).querySelectorAll('slot')].map(({ name }) => name);
  /** Each step of the course on its page, and which one is next. */
  const rows = (element: Element) => [...(part(element, 'course-articles')?.querySelectorAll('ol > li') ?? [])].map((row) => `${row.getAttribute('aria-current') === 'step' ? '• ' : ''}${text(row)}`);
  const crumbs = (element: Element) => [...(part(element, 'crumbs')?.querySelectorAll('li') ?? [])].map(text);
  const items = (element: Element) => parts(element, 'menu-item').map((item) => `${text(item)}${item.hasAttribute('aria-current') ? '*' : ''}`);
  const item = (element: Element, words: string) => parts(element, 'menu-item').find((button) => text(button).startsWith(words));

  it('is only for who asks for it: inside a product the academy stays as it was', async () => {
    const element = await academy(home(walk()), {});
    expect([part(element, 'cover'), slots(element)]).toEqual([null, []]);
    expect(part(element, 'next-step')).not.toBeNull();
    expect(items(element)).toEqual(['Inicio*', 'Cursos 2', 'Acceso 7', 'Mis certificados 1']);
  });

  it('has the course to go on with beside the question of the home: its picture, how far they are, in steps, and what comes next', async () => {
    const element = await academy();
    const cover = part(element, 'cover');
    expect([cover?.getAttribute('aria-label'), part(element, 'cover-head')?.contains(cover)]).toEqual(['Primeros pasos', true]);
    expect([text(part(element, 'cover-progress')), text(part(element, 'cover-next'))]).toEqual(['1 de 4 pasos', 'Sigue: Artículo 2']);
    const bar = cover?.querySelector('progress');
    expect([bar?.value, bar?.max, bar?.getAttribute('aria-hidden')]).toEqual([1, 4, 'true']);
    expect(pictures(cover)).toEqual([groundOf({ id: FIRST_STEPS })]);
    expect(part(element, 'next-step')).toBeNull(); // it would say the same twice
    const onwards = part(element, 'next-step-button');
    expect(text(onwards)).toBe('Seguir con el paso 2');
    await click(element, onwards);
    expect(element.articleId).toBe(articleId(2));
  });

  it('says what a course that was not begun has, and what is left of one with only its exam', async () => {
    const fresh = await academy(home(walk(3, 0)));
    expect([text(part(fresh, 'cover-progress')), part(fresh, 'cover')?.querySelector('progress'), text(part(fresh, 'next-step-button'))]).toEqual(['3 artículos y un examen · unos 6 minutos', null, 'Empezar el curso']);
    const ending = await academy(home(walk(3, 3)));
    expect([text(part(ending, 'cover-progress')), part(ending, 'cover-next'), text(part(ending, 'next-step-button'))]).toEqual(['3 de 4 pasos', null, 'Hacer el examen']);
  });

  it('leaves the brand, what is of the page and, without a course to go on with, the whole cover to the page', async () => {
    expect(slots(await academy())).toEqual(['brand', 'actions', 'links']);
    for (const nothingLeft of [home(null), home(null, { courses: [summaryOf(walk(3, 3), { finishedAt: DAY })] })]) {
      const element = await academy(nothingLeft);
      expect(slots(element)).toEqual(['brand', 'actions', 'cover', 'links']);
      expect(part(element, 'cover-course')).toBeNull();
    }
  });

  it('goes to the home from the brand, whatever is open, as «Inicio» does', async () => {
    const element = await academy();
    const brand = () => part(element, 'cover-home');
    expect(brand()).toBeNull(); // the page put none
    element.insertAdjacentHTML('beforeend', '<h1 slot="brand">Academia Obralia</h1>');
    await settle(element);
    expect([brand()?.localName, brand()?.getAttribute('aria-label')]).toEqual(['button', 'Academia Obralia, ir al inicio']);
    await click(element, part(element, 'next-step-button'));
    expect(element.articleId).toBeDefined();
    await click(element, brand());
    expect([element.articleId, element.place, items(element)[0]]).toEqual([undefined, {}, 'Inicio*']);
    await click(element, item(element, 'Cursos'));
    await click(element, brand());
    expect(element.place).toEqual({});
  });

  it('leads to its pages from any of them, also over an open article, without the topics that the home lists', async () => {
    const element = await academy();
    expect(items(element)).toEqual(['Inicio*', 'Cursos 2', 'Mi avance']);
    await click(element, part(element, 'next-step-button'));
    expect(items(element)).toEqual(['Inicio', 'Cursos 2*', 'Mi avance']); // a lesson is of its course
    await click(element, item(element, 'Cursos'));
    expect(element.articleId).toBeUndefined();
    expect(items(element)).toEqual(['Inicio', 'Cursos 2*', 'Mi avance']);
    expect(text(focused(element))).toBe('Cursos');
    await click(element, item(element, 'Inicio'));
    expect(items(element)[0]).toBe('Inicio*');
  });

  it('goes on with the course from the home, and leaves the cover for what is read (ADR-0186)', async () => {
    const element = await academy();
    await click(element, part(element, 'next-step-button'));
    expect(element.articleId).toBe(articleId(2));
    expect([part(element, 'cover'), part(element, 'next-step-button')]).toEqual([null, null]); // the foot of the article goes on
  });

  describe('on the page of a course', () => {
    const sections = [
      { title: 'Antes de empezar', language: 'es', articleIds: [articleId(1)], minutes: 2, completedCount: 1 },
      { title: 'Tu primer día', language: 'es', articleIds: [articleId(2), articleId(3)], minutes: 4, completedCount: 0 },
    ];
    const opened = async (course = walk()) => {
      const element = await academy(home(course));
      await click(element, part(element, 'cover-course'));
      return element;
    };
    const headings = (element: Element) => parts(element, 'content-section-button').map((one) => `${text(one)}${one.getAttribute('aria-expanded') === 'true' ? '*' : ''}`);

    it('says over it, once, what it is, how far they are and the one button that goes on, and starts from «Cursos»', async () => {
      const element = await opened();
      const cover = part(element, 'cover');
      expect([text(focused(element)), cover?.contains(focused(element))]).toEqual(['Primeros pasos', true]);
      expect([crumbs(element), items(element)[1]]).toEqual([['Cursos', 'Primeros pasos'], 'Cursos 2*']);
      expect([text(part(element, 'course-description')), text(part(element, 'course-length'))]).toEqual(['Lo que conviene saber el primer día.', '3 artículos y un examen · unos 6 minutos']);
      expect(parts(element, 'course-description')).toHaveLength(1);
      expect(pictures(cover)).toEqual([groundOf({ id: FIRST_STEPS })]);
      expect(text(part(element, 'cover-progress'))).toBe('1 de 4 pasos');
      expect(parts(element, 'course-continue').map(text)).toEqual(['Seguir con el paso 2']);
      await click(element, part(element, 'course-continue'));
      expect(element.articleId).toBe(articleId(2));
    });

    it('goes back to «Cursos» with its first crumb', async () => {
      const element = await opened();
      await click(element, part(element, 'back'));
      expect([text(focused(element)), items(element)[1]]).toEqual(['Cursos', 'Cursos 2*']);
    });

    it('lists every step under it, with what it is about, how long it takes and where they are, and opens any of them', async () => {
      const element = await opened();
      expect(text(part(element, 'course-articles')?.querySelector('h3'))).toBe('Contenido del curso');
      expect(rows(element)).toEqual(['Artículo 1 Los pasos. Lectura, 2 min Completado', '• 2 Artículo 2 Los pasos. Lectura, 2 min Sigues aquí', '3 Artículo 3 Los pasos. Lectura, 2 min', '4 Examen Se aprueba con 8 de 10 10 preguntas']);
      await click(element, parts(element, 'article-button')[2]);
      expect(element.articleId).toBe(articleId(3)); // the order guides, and never blocks
    });

    it.each<[string, readonly boolean[], object | null, string]>([
      ['readings, a video and the exam', [false, true, false], walk().exam, '2 lecturas, 1 video y un examen'],
      ['only videos', [true, true], null, '2 videos'],
      ['one of each', [false, true], null, '1 lectura y 1 video'],
    ])('says over them what there is: %s', async (_name, videos, exam, said) => {
      const course = walk(videos.length, 0, { exam });
      const element = await opened({ ...course, articles: course.articles.map((article, index) => ({ ...article, hasVideo: videos[index] })) });
      expect(text(part(element, 'course-kinds'))).toBe(said);
      expect(rows(element)[videos.indexOf(true)]).toContain('Video, 2 min');
    });

    it('never counts together the steps of a long one', async () => {
      expect(rows(await opened(walk(20, 9)))).toHaveLength(21);
    });

    it('goes on with the exam when it is all that is left', async () => {
      const element = await opened(walk(3, 3));
      expect([text(part(element, 'course-continue')), rows(element).at(-1)]).toEqual(['Hacer el examen', '• 4 Examen Se aprueba con 8 de 10 10 preguntas Sigues aquí']);
    });

    it('has its steps under their sections, each of which folds, and the exam at the end', async () => {
      const element = await opened(walk(3, 1, { sections }));
      expect(headings(element)).toEqual(['Antes de empezar 1 de 1 Artículos completados: 1 de 1*', 'Tu primer día 0 de 2 Artículos completados: 0 de 2*']);
      expect(rows(element)).toHaveLength(4);
      await click(element, parts(element, 'content-section-button')[1]);
      expect([headings(element)[1], rows(element)]).toEqual(['Tu primer día 0 de 2 Artículos completados: 0 de 2', ['Artículo 1 Los pasos. Lectura, 2 min Completado', '4 Examen Se aprueba con 8 de 10 10 preguntas']]);
      expect(headings(element)[0]).toContain('*');
    });

    it('shows beside them the certificate it gives, and nothing when it gives none', async () => {
      const giving = await opened(walk(3, 1, { certificateLook: look }));
      expect([text(part(giving, 'course-receives')?.querySelector('h3')), part(giving, 'certificate-sheet')]).toEqual(['Lo que recibes al terminar', expect.anything()]);
      expect(part(await opened(walk(3, 1, { givesCertificate: false })), 'course-receives')).toBeNull();
    });
  });

  /** Finished, its page says so and what to go on with; its steps are in the cover. */
  describe('on the page of a finished course', () => {
    const PATH = id('4a01');
    const finished = (overrides: object = {}) => walk(3, 3, { finishedAt: DAY, exam: { questionCount: 10, passMark: 80, passedAt: DAY }, certificateLook: look, ...overrides });
    const row = (element: Element, courseId: string) => shadow(element).querySelector<HTMLElement>(`[data-course="${courseId}"]`);
    const routesOf = (course: ReturnType<typeof walk>) => ({
      [`GET /v1/me/courses/${FIRST_STEPS}`]: respond.json(course),
      [`GET /v1/me/courses/${SAFETY}`]: respond.json({ ...walk(4, 0), id: SAFETY, title: 'Seguridad en la obra' }),
      [`GET /v1/me/articles/${articleId(1)}`]: respond.json({ ...course.articles[0], text: 'Abre tu perfil.', number: 1, exam: null, givesCertificate: false, videos: [] }),
      [`PUT /v1/me/articles/${articleId(1)}/reading`]: () => new Response(null, { status: 204 }),
    });
    const ending = async (course = finished(), courses: readonly object[] = [other]) => {
      const element = await academy(home(null, { courses: [summaryOf(course), ...courses] }), { layout: 'cover' }, routesOf(course));
      await click(element, item(element, 'Cursos'));
      await click(element, row(element, FIRST_STEPS));
      return element;
    };
    const inPath = async (courses: readonly object[], overrides: object = {}) => {
      const path = { id: PATH, title: 'Ser jefe de obra', description: 'Dos cursos en orden.', minutes: 6, language: 'es', courseCount: courses.length, completedCount: 1, finishedAt: null, givesCertificate: false, ...overrides };
      const element = await academy(home(null, { courses, learningPaths: [path] }), { layout: 'cover' }, { ...routesOf(finished()), [`GET /v1/me/learning-paths/${PATH}`]: respond.json({ ...path, certificateLook: null, courses }) });
      await click(element, item(element, 'Rutas'));
      await click(element, part(element, 'learning-path-button'));
      await click(element, row(element, FIRST_STEPS) ?? part(element, 'learning-path-course'));
      return element;
    };

    it('says that it is finished, with its certificate, and offers another course', async () => {
      const element = await ending();
      expect([...shadow(element).querySelectorAll('h2')].map(text)).toEqual(['Terminaste «Primeros pasos»']);
      expect(text(focused(element))).toBe('Terminaste «Primeros pasos»');
      const finish = part(element, 'course-finish');
      expect(text(finish)).toContain('Tu certificado está listo: lo encuentras cuando quieras en «Mi avance».');
      expect(finish?.querySelector('[part~="certificate-sheet"]')).not.toBeNull();
      expect(text(part(element, 'other-courses')?.querySelector('h3'))).toBe('Sigue con otro curso');
      expect(parts(element, 'course-button').map((button) => button.dataset['course'])).toEqual([SAFETY]);
      await click(element, row(element, SAFETY));
      expect(text(focused(element))).toBe('Seguridad en la obra');
    });

    it('has every step under it, and leads to any of them', async () => {
      const element = await ending();
      expect(part(element, 'course-finish')).toBe(part(element, 'cover'));
      expect(rows(element)).toEqual(['Artículo 1 Los pasos. Lectura, 2 min Completado', 'Artículo 2 Los pasos. Lectura, 2 min Completado', 'Artículo 3 Los pasos. Lectura, 2 min Completado', 'Examen Se aprueba con 8 de 10 10 preguntas Aprobado']);
      await click(element, parts(element, 'article-button')[0]);
      expect(element.articleId).toBe(articleId(1));
    });

    it('says nothing of a certificate that it does not give, nor of other courses when there are none left', async () => {
      const element = await ending(finished({ givesCertificate: false, certificateLook: null }), []);
      expect(text(shadow(element).querySelector('h2'))).toBe('Terminaste «Primeros pasos»');
      expect([part(element, 'see-certificate'), part(element, 'certificate-sheet'), part(element, 'other-courses')]).toEqual([null, null, null]);
      expect(text(part(element, 'course-finish'))).not.toContain('certificado');
    });

    it('goes on with the next course of the path it was opened from, instead of any other', async () => {
      const element = await inPath([summaryOf(finished()), other]);
      expect(text(part(element, 'course-finish'))).toContain('Parte de la ruta «Ser jefe de obra».');
      expect(part(element, 'other-courses')).toBeNull();
      expect([crumbs(element), items(element)[2]]).toEqual([['Rutas', 'Ser jefe de obra', 'Primeros pasos'], 'Rutas 1*']);
      expect(text(shadow(element).querySelector('.home-part h3'))).toBe('Siguiente curso');
      const next = part(element, 'next-course');
      expect(text(next)).toContain('Seguridad en la obra');
      await click(element, next);
      expect(text(focused(element))).toBe('Seguridad en la obra');
    });

    it('says that the path is finished too after its last course', async () => {
      const element = await inPath([summaryOf(finished())], { finishedAt: DAY });
      expect([text(part(element, 'course-done')), text(part(element, 'to-path'))]).toEqual(['Completaste la ruta «Ser jefe de obra».', 'Volver a la ruta']);
    });
  });

  it('tells the parts of a page apart: what it is and its search, what there is, and who sees what is opened', async () => {
    const element = await academy();
    const [head, main, foot] = ['cover-head', 'cover-main', 'cover-foot'].map((name) => part(element, name));
    expect([text(head?.querySelector('h2')), head?.querySelector('[part~="search"]') !== null]).toEqual(['¿Qué necesitas resolver?', true]);
    expect([...(main?.querySelectorAll('h3') ?? [])].map(text)).toEqual(['Respuestas por tema', 'Otros cursos']);
    expect([text(foot?.querySelector('[part~="note"]')), foot?.querySelector('slot')?.name]).toEqual(['El equipo de soporte puede ver qué artículos abres y si te sirvieron.', 'links']);
    for (const page of [part(element, 'cover-course'), item(element, 'Cursos')]) {
      await click(element, page);
      expect(parts(element, 'cover-foot')).toHaveLength(1);
    }
    expect(part(await academy(home(walk()), {}), 'cover-head')).toBeNull(); // inside a product nothing changes
  });

  it('names in the home the first articles of each topic, which open from there', async () => {
    const named = (last: string, title: string, hasVideo = false, language = 'es') => ({ id: id(last), title, language, hasVideo });
    const first = [named('1e01', 'Entrar'), named('1e02', 'Recuperar la clave', true), named('1e03', 'Sign in', false, 'en')];
    const sections = [
      { id: ACCESS, label: 'Acceso', articleCount: 7, first },
      { id: 'other', label: null, articleCount: 1, first: [named('1e04', 'Suelto')] },
    ];
    const reads = { ...articles(1, 0)[0], text: 'Pasos.', number: 1, exam: null, givesCertificate: false, videos: [], video: null };
    const element = await academy(home(walk(), { sections }), { layout: 'cover' }, { [`GET /v1/me/articles/${id('1e02')}`]: respond.json({ ...reads, id: id('1e02'), title: 'Recuperar la clave' }), [`PUT /v1/me/articles/${id('1e02')}/reading`]: () => new Response(null, { status: 204 }) });
    const cards = [...(part(element, 'topics')?.children ?? [])];
    expect(cards.map((card) => [text(card.querySelector('h4')), [...card.querySelectorAll('[part~="topic-article"]')].map(text), text(card.querySelector('[part~="topic-button"]'))])).toEqual([
      ['Acceso', ['Lectura: Entrar', 'Video: Recuperar la clave', 'Lectura: Sign in En inglés'], 'Ver los 7 artículos'],
      ['Otros artículos', ['Lectura: Suelto'], ''], // all it has is there
    ]);
    const pressed = parts(element, 'topic-article')[1];
    await click(element, pressed);
    await settle(element);
    expect(text(focused(element))).toBe('Recuperar la clave');
    element.articleId = undefined;
    await settle(element);
    expect(focused(element)).toBe(pressed);
  });

  it('says how many a topic has when an API before this one names none', async () => {
    const element = await academy();
    expect([parts(element, 'topic-article'), text(part(element, 'topic-button'))]).toEqual([[], '7 artículos']);
  });

  it('says of each article of a topic whether it is read or watched', async () => {
    const [one, two] = articles(2, 0);
    const element = await academy(home(walk()), { layout: 'cover' }, { [`GET /v1/me/academy/sections/${ACCESS}`]: respond.json({ id: ACCESS, label: 'Acceso', articles: [one, { ...two, hasVideo: true }], topics: [] }) });
    await click(element, part(element, 'topic-button'));
    await settle(element);
    expect(parts(element, 'article-length').map(text)).toEqual(['Lectura, 2 min', 'Video, 2 min']);
  });

  it('leads to all of the courses when the home does not show them all', async () => {
    const more = Array.from({ length: 4 }, (_, index) => ({ ...other, id: id(`3b0${index}`), title: `Otro ${index + 1}` }));
    const element = await academy(home(walk(), { courses: [summaryOf(walk()), ...more] }));
    const others = part(element, 'other-courses');
    expect([...(others?.querySelectorAll('.article-title') ?? [])].map(text)).toEqual(['Otro 1', 'Otro 2', 'Otro 3']);
    await click(element, part(element, 'all-courses'));
    expect(text(focused(element))).toBe('Cursos');
    expect(part(await academy(), 'all-courses')).toBeNull();
  });

  it('offers in the home the other courses that are not finished, and says who sees what is opened', async () => {
    const element = await academy();
    const others = part(element, 'other-courses');
    expect(text(others?.querySelector('h3'))).toBe('Otros cursos');
    expect([...(others?.querySelectorAll('button') ?? [])].map(text)).toEqual(['Seguridad en la obra Lo que conviene saber el primer día. 4 artículos y un examen · unos 6 minutos Con certificado']);
    expect(pictures(others)).toEqual([groundOf(other)]);
    expect(others?.querySelector('.course-picture')?.getAttribute('aria-hidden')).toBe('true');
    expect(parts(element, 'note').map(text)).toEqual(['El equipo de soporte puede ver qué artículos abres y si te sirvieron.']);
    await click(element, others?.querySelector('button'));
    await settle(element);
    expect(text(focused(element))).toBe('Seguridad en la obra');
  });

  describe('«Cursos»', () => {
    const summary = (last: string, title: string, overrides: object = {}) => summaryOf(walk(4, 0, { givesCertificate: false, exam: null }), { id: id(last), title, ...overrides });
    const courses = [
      summary('3b01', 'En marcha', { completedCount: 2, audience: 'Para jefes de obra.' }),
      summary('3b02', 'Nuevo', { givesCertificate: true, audience: 'Para todos.' }),
      summary('3b03', 'Budgets', { language: 'en' }),
      summary('3b04', 'Terminado', { completedCount: 4, finishedAt: DAY }),
    ];
    const seeCourses = async (answer: object = home(null, { courses })) => {
      const element = await academy(answer);
      await click(element, item(element, 'Cursos'));
      return element;
    };
    const groups = (element: Element) =>
      [...(part(element, 'courses')?.querySelectorAll('section') ?? [])].map((group) => [text(group.querySelector('h3')), ...[...group.querySelectorAll('button')].map(text)]);

    it('says first the ones they are in the middle of, then those to begin and those they finished, each in a card', async () => {
      expect(groups(await seeCourses())).toEqual([
        ['En marcha', 'En marcha Lo que conviene saber el primer día. Para jefes de obra. 2 de 4 pasos'],
        ['Por empezar', 'Nuevo Lo que conviene saber el primer día. Para todos. 4 artículos · unos 6 minutos Con certificado', 'Budgets Lo que conviene saber el primer día. 4 artículos · unos 6 minutos En inglés'],
        ['Cursos que completaste', 'Terminado Lo que conviene saber el primer día. Completado el 3 ene 2027'],
      ]);
    });

    it('draws how far they are in each of the first, which the words already say', async () => {
      const element = await seeCourses();
      const bars = [...(part(element, 'courses')?.querySelectorAll('progress') ?? [])];
      expect(bars.map((bar) => [bar.value, bar.max, bar.getAttribute('aria-hidden')])).toEqual([[2, 4, 'true']]);
    });

    it('has the picture of each course, the same wherever it is and whatever is done to it (ADR-0182 §2)', async () => {
      expect(pictures(part(await seeCourses(), 'courses'))).toEqual(courses.map(groundOf));
      const [renamed] = [summary('3b02', 'Otro nombre', { description: 'Otra cosa.', articleCount: 9 })];
      expect(pictures(part(await seeCourses(home(null, { courses: [renamed] })), 'courses'))).toEqual([groundOf(courses[1]!)]);
    });

    it('has the drawing that was chosen for a course in the place of its own (ADR-0182 §2)', async () => {
      const chosen = COURSE_DRAWINGS.map((drawing, at) => summary(`3c${String(at).padStart(2, '0')}`, `Curso ${at}`, { image: { kind: 'DRAWING', drawing } }));
      expect(pictures(part(await seeCourses(home(null, { courses: chosen })), 'courses'))).toEqual(COURSE_DRAWINGS.map((drawing) => pictureOfDrawing(drawing).ground));
    });

    it('has it in the colours that were chosen with it (ADR-0184)', async () => {
      const crane = { kind: 'DRAWING', drawing: 'CONSTRUCTION_CRANE' } as const;
      const chosen = [crane, { ...crane, variant: 'FIRST' }, { ...crane, variant: 'SECOND' }].map((image, at) => summary(`3c0${at}`, `Curso ${at}`, { image }));
      const [first, second] = (['FIRST', 'SECOND'] as const).map((variant) => pictureOfDrawing('CONSTRUCTION_CRANE', variant).ground);
      expect(first).not.toBe(second);
      expect(pictures(part(await seeCourses(home(null, { courses: chosen })), 'courses'))).toEqual([first, first, second]);
    });

    it('has no title over a group that has none', async () => {
      expect(groups(await seeCourses(home(null, { courses: courses.slice(1, 2) }))).map(([title]) => title)).toEqual(['Por empezar']);
    });

    it('opens the course that is pressed', async () => {
      const element = await academy(home(walk()));
      await click(element, item(element, 'Cursos'));
      await click(element, parts(element, 'course-button').find((button) => button.dataset['course'] === FIRST_STEPS));
      expect(text(focused(element))).toBe('Primeros pasos');
    });

    it('has its title over the search, whose field stays the same while they write', async () => {
      const element = await seeCourses();
      const order = () => [...(part(element, 'cover-head')?.children ?? [])].map((child) => child.getAttribute('part'));
      expect(order()).toEqual(['header', 'search']);
      const field = part(element, 'search-field');
      await click(element, item(element, 'Inicio'));
      expect([order(), part(element, 'search-field')]).toEqual([['header', 'search', 'cover'], field]);
    });
  });

  describe('the stops of a path', () => {
    const PATH = id('4a09');
    const stop = (last: string, title: string, overrides: object = {}) => summaryOf(walk(4, 0, { givesCertificate: false, exam: null }), { id: id(last), title, ...overrides });
    const stops = [stop('3c01', 'Configura tu empresa', { completedCount: 4, finishedAt: DAY }), stop('3c02', 'Primeros pasos', { completedCount: 2 }), stop('3c03', 'Presupuestos')];
    const path = (overrides: object = {}) => ({ id: PATH, title: 'De la obra a la factura', description: 'En orden.', minutes: 18, language: 'es', courseCount: 3, completedCount: 1, finishedAt: null as string | null, givesCertificate: true, certificateLook: null, courses: stops, ...overrides });
    const seePath = async (answer: object = path(), attributes?: Record<string, string>) => {
      const element = await academy(home(null, { courses: stops, learningPaths: [answer] }), attributes, { [`GET /v1/me/learning-paths/${PATH}`]: respond.json(answer) });
      await click(element, item(element, 'Rutas'));
      await click(element, part(element, 'learning-path-button'));
      return element;
    };
    const stages = (element: Element) => [...shadow(element).querySelectorAll('ol.walk > li')];

    it('says of each course what it is about, which ones are done and which one is next, up to the certificate', async () => {
      const element = await seePath();
      expect(stages(element).map((stage) => [stage.classList.contains('done'), stage.getAttribute('aria-current')])).toEqual([[true, null], [false, 'step'], [false, null], [false, null]]);
      expect(stages(element).map(text)).toEqual([
        'Configura tu empresa Lo que conviene saber el primer día. Completado el 3 ene 2027',
        '2 Lo que sigue Primeros pasos Lo que conviene saber el primer día. 2 de 4 pasos Seguir',
        '3 Presupuestos Lo que conviene saber el primer día. 4 artículos · unos 6 minutos',
        'Certificado de la ruta Al terminar los 3 cursos',
      ]);
      expect(stages(element).at(-1)?.querySelector('.card')?.classList.contains('path-end')).toBe(true);
    });

    it('says over them what the path is and how far they are, and starts from «Rutas»', async () => {
      const element = await seePath();
      const cover = part(element, 'cover');
      expect([text(focused(element)), cover?.contains(focused(element)), crumbs(element)]).toEqual(['De la obra a la factura', true, ['Rutas', 'De la obra a la factura']]);
      expect([text(part(element, 'learning-path-length')), text(part(element, 'cover-progress'))]).toEqual(['3 cursos · unos 18 minutos', '1 de 3 cursos']);
    });

    it('has the picture of each course, and none for the certificate (ADR-0182 §2)', async () => {
      const element = await seePath();
      expect(stages(element).map((stage) => pictures(stage))).toEqual([...stops.map((one) => [groundOf(one)]), []]);
    });

    it('ends in the way to its certificate once it is finished', async () => {
      const element = await seePath(path({ completedCount: 3, finishedAt: DAY, courses: stops.map((one) => ({ ...one, finishedAt: DAY })) }));
      expect([text(part(element, 'see-certificate')), stages(element).map((stage) => stage.classList.contains('done'))]).toEqual(['Certificado de la ruta Ver certificado', [true, true, true, true]]);
    });

    it('counts no courses when there is one', async () => {
      const element = await seePath(path({ courseCount: 1, completedCount: 0, courses: stops.slice(2) }));
      expect(text(stages(element).at(-1))).toBe('Certificado de la ruta Al terminar');
    });

    it('stays as it was inside a product', async () => {
      const element = await seePath(path(), {});
      expect(stages(element).map(text).slice(2)).toEqual(['3 Presupuestos 4 artículos · unos 6 minutos', 'Tu certificado Al terminar']);
      expect(shadow(element).querySelector('.course-picture')).toBeNull();
    });
  });
});
