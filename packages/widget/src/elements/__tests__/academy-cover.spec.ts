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

/** ADR-0176 §3: the academy as the page of a portal, whose coloured half shows where the customer is in their course. */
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
  const steps = (element: Element) => [...(part(element, 'cover-steps')?.querySelectorAll('li') ?? [])].map(text);
  const step = (element: Element, words: string) => [...(part(element, 'cover-steps')?.querySelectorAll('button') ?? [])].find((button) => text(button).includes(words));
  const current = (element: Element) => text(part(element, 'cover-steps')?.querySelector('[aria-current="step"]'));
  const items = (element: Element) => parts(element, 'menu-item').map((item) => `${text(item)}${item.hasAttribute('aria-current') ? '*' : ''}`);
  const item = (element: Element, words: string) => parts(element, 'menu-item').find((button) => text(button).startsWith(words));

  it('is only for who asks for it: inside a product the academy stays as it was', async () => {
    const element = await academy(home(walk()), {});
    expect([part(element, 'cover'), slots(element)]).toEqual([null, []]);
    expect(part(element, 'next-step')).not.toBeNull();
    expect(items(element)).toEqual(['Inicio*', 'Cursos 2', 'Acceso 7', 'Mis certificados 1']);
  });

  it('shows the course of the customer up to its certificate, and the one button that goes on with it', async () => {
    const element = await academy();
    const cover = part(element, 'cover');
    expect(cover?.getAttribute('aria-label')).toBe('Primeros pasos');
    expect(text(part(element, 'cover-progress'))).toBe('Tu curso · 1 de 3 artículos');
    expect(steps(element)).toEqual(['Artículo 1 Completado', '2 Artículo 2', '3 Artículo 3', '4 Examen', 'Certificado']);
    expect(current(element)).toBe('2 Artículo 2');
    expect(part(element, 'next-step')).toBeNull(); // it would say the same twice
    const onwards = part(element, 'next-step-button');
    expect(text(onwards)).toBe('Seguir con «Artículo 2»');
    await click(element, onwards);
    expect(element.articleId).toBe(articleId(2));
  });

  it('leaves the brand, what is of the page and, without a course to go on with, the whole cover to the page', async () => {
    expect(slots(await academy())).toEqual(['brand', 'actions', 'links']);
    for (const nothingLeft of [home(null), home(null, { courses: [summaryOf(walk(3, 3), { finishedAt: DAY })] })]) {
      const element = await academy(nothingLeft);
      expect(slots(element)).toEqual(['brand', 'actions', 'cover', 'links']);
      expect(part(element, 'cover-steps')).toBeNull();
    }
  });

  it('leads to its pages from any of them, also over an open article, without the topics that the home lists', async () => {
    const element = await academy();
    expect(items(element)).toEqual(['Inicio*', 'Cursos 2', 'Mis certificados 1']);
    await click(element, part(element, 'next-step-button'));
    expect(items(element)).toEqual(['Inicio', 'Cursos 2', 'Mis certificados 1']);
    await click(element, item(element, 'Cursos'));
    expect(element.articleId).toBeUndefined();
    expect(items(element)).toEqual(['Inicio', 'Cursos 2*', 'Mis certificados 1']);
    expect(text(focused(element))).toBe('Cursos');
    await click(element, item(element, 'Inicio'));
    expect(items(element)[0]).toBe('Inicio*');
  });

  it('keeps the course in sight while an article of it is read, and opens any other step', async () => {
    const element = await academy();
    await click(element, part(element, 'next-step-button'));
    expect(part(element, 'course-card')).toBeNull(); // the cover has it
    expect(part(element, 'next-step-button')).toBeNull(); // the foot of the article goes on
    expect(current(element)).toBe('2 Artículo 2');
    await click(element, step(element, 'Artículo 3'));
    expect(element.articleId).toBe(articleId(3));
    expect(current(element)).toBe('3 Artículo 3');
    expect(steps(element)[1]).toBe('2 Artículo 2');
  });

  it('counts together the steps of a long course that are far from the customer, and leads to all of them', async () => {
    const element = await academy(home(walk(20, 9)));
    expect(steps(element)).toEqual(['9 completados', '10 Artículo 10', '11 Artículo 11', '12 Artículo 12', '13 Artículo 13', '14 Artículo 14', '6 más', '21 Examen', 'Certificado']);
    await click(element, step(element, '6 más'));
    expect(text(focused(element))).toBe('Primeros pasos');
    expect(parts(element, 'article-button')).toHaveLength(19); // the next one is open, with its own button
  });

  it('never says that what was skipped is completed', async () => {
    const element = await academy(home(walk(20, 0)));
    await click(element, step(element, 'más'));
    await click(element, parts(element, 'article-button').find((row) => text(row.querySelector('.article-title')) === 'Artículo 15'));
    expect(current(element)).toBe('15 Artículo 15');
    expect(steps(element)[0]).toBe('14 más');
  });

  it('puts what the course is about in the cover while its page is open, once', async () => {
    const element = await academy();
    await click(element, part(element, 'cover-course'));
    const cover = part(element, 'cover');
    expect(text(focused(element))).toBe('Primeros pasos');
    expect(cover?.contains(focused(element))).toBe(true);
    expect(text(cover)).toContain('Lo que conviene saber el primer día.');
    expect(part(element, 'cover-steps')).toBeNull();
    expect(parts(element, 'course-description')).toHaveLength(1);
    expect(text(part(element, 'course-continue'))).toBe('Seguir');
  });

  it('folds the steps of the home behind a button, which says how many there are, and folds them again when they come back', async () => {
    const element = await academy();
    const [fold, list] = [() => part(element, 'steps-button') as HTMLElement, () => part(element, 'cover-steps') as HTMLElement];
    const state = () => [fold().getAttribute('aria-expanded'), list().classList.contains('folded')];
    expect([text(fold()), fold().getAttribute('aria-controls')]).toEqual(['Ver los 4 pasos', list().id]); // three articles and the exam: the certificate is no step to take
    expect(state()).toEqual(['false', true]);
    await click(element, fold());
    expect(state()).toEqual(['true', false]);
    await click(element, item(element, 'Cursos'));
    await click(element, item(element, 'Inicio'));
    expect(state()).toEqual(['false', true]);
  });

  it('has nothing to unfold beside an article, whose cover is only there with room for its steps, nor with a single step', async () => {
    const element = await academy();
    await click(element, step(element, 'Artículo 2'));
    expect([part(element, 'steps-button'), part(element, 'cover-steps')?.classList.contains('folded')]).toEqual([null, false]);
    const single = await academy(home(walk(1, 0, { exam: null })));
    expect([part(single, 'steps-button'), part(single, 'cover-steps')?.classList.contains('folded')]).toEqual([null, false]);
  });

  describe('beside an article of a course with sections', () => {
    const sections = [
      { title: 'Antes de empezar', language: 'es', articleIds: [articleId(1), articleId(2)], minutes: 4, completedCount: 2 },
      { title: 'Tu primer día', language: 'es', articleIds: [articleId(3), articleId(4)], minutes: 4, completedCount: 1 },
      { title: 'Al cerrar', language: 'es', articleIds: [articleId(5)], minutes: 2, completedCount: 0 },
    ];
    const course = walk(5, 3, { sections });
    const button = (element: Element, title: string) => parts(element, 'cover-section-button').find((candidate) => text(candidate).includes(title)) as HTMLElement;
    const open = (element: Element) => parts(element, 'cover-section-button').filter((candidate) => candidate.getAttribute('aria-expanded') === 'true').map(text);
    const at = async (words: string, answer = home(course)) => {
      const element = await academy(answer);
      await click(element, step(element, words));
      return element;
    };

    it('lists the sections, with how many of each are completed, and the steps of the one it is in', async () => {
      const element = await at('Artículo 4');
      expect(parts(element, 'cover-section-button').map(text)).toEqual([
        'Antes de empezar 2 de 2 Artículos completados: 2 de 2',
        'Tu primer día 1 de 2 Artículos completados: 1 de 2',
        'Al cerrar 0 de 1 Artículos completados: 0 de 1',
      ]);
      expect(open(element)).toEqual(['Tu primer día 1 de 2 Artículos completados: 1 de 2']);
      expect(steps(element)).toEqual(['Artículo 3 Completado', '4 Artículo 4']); // they keep their numbers in the course
      expect(current(element)).toBe('4 Artículo 4');
      expect(parts(element, 'cover-end').map(text)).toEqual(['6 Examen', 'Certificado Al terminar']);
      expect([part(element, 'cover')?.querySelector('progress')?.value, text(part(element, 'cover-progress'))]).toEqual([3, '3 de 5 artículos']);
    });

    it('opens one section at a time, and starts again with that of the step they go to', async () => {
      const element = await at('Artículo 4');
      await click(element, button(element, 'Al cerrar'));
      expect(open(element)).toEqual(['Al cerrar 0 de 1 Artículos completados: 0 de 1']);
      expect(steps(element)).toEqual(['5 Artículo 5']);
      await click(element, button(element, 'Al cerrar'));
      expect([open(element), part(element, 'cover-steps')]).toEqual([[], null]);
      await click(element, button(element, 'Antes de empezar'));
      await click(element, step(element, 'Artículo 1'));
      expect(text(shadow(element).querySelector('h2'))).toBe('Artículo 1');
      expect([open(element).length, steps(element)]).toEqual([1, ['1 Artículo 1', 'Artículo 2 Completado']]);
    });

    it('leaves the home and a course without sections with the steps near them', async () => {
      const element = await academy(home(course));
      expect([part(element, 'cover-section-button'), steps(element).length]).toEqual([null, 7]);
      const plain = await at('Artículo 2', home(walk()));
      expect([part(plain, 'cover-section-button'), current(plain)]).toEqual([null, '2 Artículo 2']);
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
      expect(text(finish)).toContain('Tu certificado está listo: lo encuentras cuando quieras en «Mis certificados».');
      expect(finish?.querySelector('[part~="certificate-sheet"]')).not.toBeNull();
      expect(text(part(element, 'other-courses')?.querySelector('h3'))).toBe('Sigue con otro curso');
      expect(parts(element, 'course-button').map((button) => button.dataset['course'])).toEqual([SAFETY]);
      await click(element, row(element, SAFETY));
      expect(text(focused(element))).toBe('Seguridad en la obra');
    });

    it('has every step in the cover, folded where the page is narrow, and leads to any of them', async () => {
      const element = await ending();
      expect(part(element, 'cover')?.getAttribute('aria-label')).toBe('Primeros pasos');
      expect(text(part(element, 'cover-progress'))).toBe('Completado el 3 ene 2027');
      expect(steps(element)).toEqual(['Artículo 1 Completado', 'Artículo 2 Completado', 'Artículo 3 Completado', 'Examen Completado', 'Certificado']);
      expect(current(element)).toBe('Certificado');
      expect(parts(element, 'article-button')).toEqual([]);
      const fold = part(element, 'steps-button') as HTMLElement;
      expect([text(fold), part(element, 'cover-steps')?.classList.contains('folded')]).toEqual(['Ver los 4 pasos', true]);
      await click(element, fold);
      expect(part(element, 'cover-steps')?.classList.contains('folded')).toBe(false);
      await click(element, step(element, 'Artículo 1'));
      expect(element.articleId).toBe(articleId(1));
    });

    it('never counts together the steps of a long one, which are nowhere else', async () => {
      expect(steps(await ending(walk(20, 20, { finishedAt: DAY, exam: null })))).toHaveLength(21);
    });

    it('keeps the sections of a course that has them, folded with the rest', async () => {
      const sections = [
        { title: 'Antes de empezar', language: 'es', articleIds: [articleId(1), articleId(2)], minutes: 4, completedCount: 2 },
        { title: 'Al cerrar', language: 'es', articleIds: [articleId(3)], minutes: 2, completedCount: 1 },
      ];
      const element = await ending(finished({ sections }));
      expect(parts(element, 'cover-section-button').map((button) => [text(button.querySelector('.cover-section-title')), button.getAttribute('aria-expanded')])).toEqual([['Antes de empezar', 'false'], ['Al cerrar', 'false']]);
      const list = () => shadow(element).getElementById(part(element, 'steps-button')?.getAttribute('aria-controls') ?? '');
      expect(list()?.classList.contains('folded')).toBe(true);
      await click(element, part(element, 'steps-button'));
      expect(list()?.classList.contains('folded')).toBe(false);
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
    expect([...(main?.querySelectorAll('h3') ?? [])].map(text)).toEqual(['Busca por tema', 'Otros cursos']);
    expect([text(foot?.querySelector('[part~="note"]')), foot?.querySelector('slot')?.name]).toEqual(['El equipo de soporte puede ver qué artículos abres y si te sirvieron.', 'links']);
    for (const page of [part(element, 'cover-course'), item(element, 'Cursos')]) {
      await click(element, page);
      expect(parts(element, 'cover-foot')).toHaveLength(1);
    }
    expect(part(await academy(home(walk()), {}), 'cover-head')).toBeNull(); // inside a product nothing changes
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
        ['En curso', 'En marcha Lo que conviene saber el primer día. Para jefes de obra. 2 de 4 artículos'],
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
      expect([order(), part(element, 'search-field')]).toEqual([['header', 'search'], field]);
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
        '2 Lo que sigue Primeros pasos Lo que conviene saber el primer día. 2 de 4 artículos Seguir',
        '3 Presupuestos Lo que conviene saber el primer día. 4 artículos · unos 6 minutos',
        'Certificado de la ruta Al terminar los 3 cursos',
      ]);
      expect(stages(element).at(-1)?.querySelector('.card')?.classList.contains('path-end')).toBe(true);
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
