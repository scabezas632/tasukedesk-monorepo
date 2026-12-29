import { afterEach, describe, expect, it, vi } from 'vitest';
import '../academy.js';
import type { TasukeAcademy } from '../academy.js';
import { click, focused, mount, part, parts, respond, shadow, stubApi, text } from './support.js';

const id = (last: string) => `0198f0c1-7b2e-7c3a-9d41-5a6e2f8b${last}`;
const [KEY, INVITE, EXPORT, ACCESS, FIRST_STEPS] = [id('1e01'), id('1e02'), id('1e03'), id('2a01'), id('3a01')];
/** Noon in Santiago, so it is the same day wherever the tests run. */
const DAY = '2027-01-03T15:00:00.000Z';
const read = { completedAt: DAY, updated: false };
const offered = (articleId: string, title: string, completion: object | null = null, language = 'es') => ({ id: articleId, title, summary: 'Los pasos para lograrlo.', language, minutes: 2, completion });
const [due, passed] = [{ questionCount: 2, passMark: 80, passedAt: null as string | null }, { questionCount: 2, passMark: 80, passedAt: DAY as string | null }];
const three = (done = 0) => [offered(EXPORT, 'Exportar a Excel', done > 0 ? read : null), offered(KEY, 'Cambiar la clave', done > 1 ? read : null), offered(INVITE, 'Invite someone', done > 2 ? read : null, 'en')];
const walk = (articles: ReadonlyArray<{ readonly completion: object | null }> = three(1), overrides: object = {}) => ({
  id: FIRST_STEPS,
  title: 'Primeros pasos',
  description: 'Lo que conviene saber el primer día.',
  audience: null,
  minutes: 6,
  completedCount: articles.filter(({ completion }) => completion !== null).length,
  finishedAt: null as string | null,
  exam: null as object | null,
  givesCertificate: false,
  certificateLook: null,
  sections: [],
  articles,
  ...overrides,
});
/** How the home lists it. */
const summaryOf = ({ articles, ...course }: ReturnType<typeof walk>, overrides: object = {}) => ({ ...course, articleCount: articles.length, ...overrides });
const finished = (at: number, title = `Curso ${at}`) => summaryOf(walk(three(3), { id: id(`3b0${at}`), title, finishedAt: DAY }));
const home = (overrides: object = {}) => ({
  name: 'Academia Obralia',
  courses: [],
  current: null,
  sections: [
    { id: ACCESS, label: 'Acceso', articleCount: 7 },
    { id: 'other', label: null, articleCount: 1 },
  ],
  learningPaths: [],
  certificateCount: 0,
  companyProgress: false,
  ...overrides,
});
/** With `course` as the one the customer goes on with. */
const going = (course: ReturnType<typeof walk>, ...others: object[]) => home({ courses: [summaryOf(course), ...others], current: course });

/** ADR-0170 §5 and §8: what the academy says first, where to go on from and what there is. */
describe('<tasuke-academy>: its home', () => {
  afterEach(() => {
    document.body.replaceChildren();
    vi.unstubAllGlobals();
  });

  const academy = async (answer: object, overrides: Parameters<typeof stubApi>[0] = {}, attributes: Record<string, string> = {}) => {
    document.body.replaceChildren();
    const api = stubApi({
      'GET /v1/me/academy': respond.json(answer),
      [`GET /v1/me/academy/sections/${ACCESS}`]: respond.json({ id: ACCESS, label: 'Acceso', articles: [offered(KEY, 'Cambiar la clave')], topics: [] }),
      [`GET /v1/me/courses/${FIRST_STEPS}`]: respond.json(walk()),
      ...Object.fromEntries([KEY, INVITE, EXPORT].flatMap((articleId) => [
        [`GET /v1/me/articles/${articleId}`, respond.json({ ...offered(articleId, 'El artículo'), text: 'Abre tu perfil.', number: 1, exam: null, givesCertificate: false, videos: [] })],
        [`PUT /v1/me/articles/${articleId}/reading`, () => new Response(null, { status: 204 })],
      ])),
      ...overrides,
    });
    const element = await mount<TasukeAcademy>('tasuke-academy', attributes);
    return { api, element };
  };
  const headings = (element: Element) => [...shadow(element).querySelectorAll('h1, h2, h3, h4, h5, h6')].map((heading) => `${heading.tagName} ${text(heading)}`);
  const steps = (element: Element) => parts(element, 'step').map((step) => `${step.getAttribute('aria-current') === 'step' ? '→ ' : ''}${text(step)}`);

  it('asks what the customer needs, and shows the topics with how many articles each has', async () => {
    const { api, element } = await academy(home());
    expect(api.calls.map(({ path }) => path)).toEqual(['/v1/me/academy']);
    expect(headings(element)).toEqual(['H2 ¿Qué necesitas resolver?', 'H3 Temas']);
    expect(parts(element, 'topic-button').map(text)).toEqual(['Acceso 7 artículos', 'Otros artículos 1 artículo']);
    expect(part(element, 'article-button')).toBeNull(); // its articles are inside
    await click(element, part(element, 'topic-button'));
    expect(headings(element)).toEqual(['H2 Acceso']);
    expect(focused(element)).toBe(shadow(element).querySelector('h2'));
  });

  it('says under its title who sees what is opened, for whoever has the menu folded (§10)', async () => {
    const { element } = await academy(home());
    const notes = parts(element, 'note');
    expect(notes.map(text)).toEqual(Array.from({ length: 2 }, () => 'El equipo de soporte puede ver qué artículos abres y si te sirvieron.'));
    // One or the other shows, by the width of the academy.
    expect(notes.filter((note) => note.closest('[part~="menu"]') !== null)).toHaveLength(1);
    expect(notes.filter((note) => note.closest('[part~="header"]') !== null)).toHaveLength(1);
  });

  it('speaks English when the page does', async () => {
    const { element } = await academy(going(walk(three(1), { exam: due, givesCertificate: true }), finished(1)), {}, { lang: 'en' });
    expect(headings(element)).toEqual(['H2 What do you need to solve?', 'H3 Cambiar la clave', 'H3 Topics', 'H3 Courses you completed']);
    expect(text(part(element, 'next-step'))).toContain('Continue with Primeros pasos');
    expect(text(part(element, 'next-step-button'))).toBe('Continue');
    expect(steps(element)).toEqual(['Exportar a Excel Completed', '→ 2 Cambiar la clave', '3 Invite someone', '4 Exam', 'Certificate']);
    expect(text(part(element, 'course-button'))).toBe('Curso 1 On Jan 3, 2027');
  });

  describe('the next step', () => {
    it('is named, says of which course it is and leads to it', async () => {
      const { api, element } = await academy(going(walk()));
      const card = part(element, 'next-step');
      expect(headings(element)).toEqual(['H2 ¿Qué necesitas resolver?', 'H3 Cambiar la clave', 'H3 Temas']);
      expect(text(card)).toContain('Sigue con Primeros pasos Cambiar la clave Los pasos para lograrlo. Seguir');
      expect(shadow(element).getElementById(card?.getAttribute('aria-labelledby') ?? '')).toBe(card?.querySelector('h3'));
      await click(element, part(element, 'next-step-button'));
      expect(api.calls.map(({ path }) => path)).toContain(`/v1/me/articles/${KEY}`);
      expect(focused(element)).toBe(shadow(element).querySelector('#article-title'));
      expect(text(part(element, 'back'))).toBe('Primeros pasos');
      expect(text(part(element, 'complete'))).toBe('Marcar como leído y seguir');
    });

    it('goes back through its course, and then to the button that was pressed', async () => {
      const { api, element } = await academy(going(walk()));
      await click(element, part(element, 'next-step-button'));
      await click(element, part(element, 'back'));
      expect(headings(element)).toEqual(['H2 Primeros pasos', 'H3 Cambiar la clave']); // the next step, open
      expect(focused(element)).toBe(shadow(element).querySelector(`[data-article="${KEY}"]`));
      expect(api.calls.map(({ path }) => path)).not.toContain(`/v1/me/courses/${FIRST_STEPS}`); // the home had brought it whole
      expect(text(part(element, 'back'))).toBe('Academia');
      await click(element, part(element, 'back'));
      expect(focused(element)).toBe(part(element, 'next-step-button'));
    });

    it('starts the first course when the customer is in the middle of none', async () => {
      const { element } = await academy(going(walk(three(0))));
      expect(text(part(element, 'next-step'))).toContain('Empieza con Primeros pasos Exportar a Excel');
      expect(text(part(element, 'next-step-button'))).toBe('Iniciar');
    });

    it('is written in the language of its article', async () => {
      const { element } = await academy(going(walk(three(2))));
      expect(part(element, 'next-step')?.querySelector('h3')?.getAttribute('lang')).toBe('en');
    });

    it('is the exam of the course once only that is left', async () => {
      const exam = { id: FIRST_STEPS, kind: 'COURSE', title: 'Primeros pasos', number: 1, questionCount: 2, needed: 2, passedAt: null, attempt: 1, attemptsPerDay: 3, attemptsLeft: 3, nextAttemptAt: null, hasCertificate: false, last: null, questions: [{ id: id('4a01'), kind: 'TRUE_FALSE', text: 'Se puede compartir.', options: [] }] };
      const { element } = await academy(going(walk(three(3), { exam: due })), { [`GET /v1/me/exams/${FIRST_STEPS}`]: respond.json(exam) });
      expect(text(part(element, 'next-step'))).toContain('Sigue con Primeros pasos Examen del curso 2 preguntas. Se aprueba con el 80 % de respuestas correctas. Hacer el examen');
      await click(element, part(element, 'next-step-button'));
      expect(headings(element)[0]).toBe('H2 Examen: Primeros pasos');
      await click(element, part(element, 'back'));
      expect(headings(element)).toEqual(['H2 Primeros pasos', 'H3 Examen']);
    });

    it('is not there when every course is finished, or there is none', async () => {
      const { element } = await academy(home({ courses: [finished(1)] }));
      expect(part(element, 'next-step')).toBeNull();
      expect(part((await academy(home())).element, 'next-step')).toBeNull();
    });
  });

  describe('the steps of its course', () => {
    const long = (count: number, done: number) => Array.from({ length: count }, (_, at) => offered(id(`5c${String(at).padStart(2, '0')}`), `A${at + 1}`, at < done ? read : null));

    it('say which are done, where the customer is, and what is at the end', async () => {
      const { element } = await academy(going(walk(three(1), { exam: due, givesCertificate: true })));
      expect(steps(element)).toEqual(['Exportar a Excel Completado', '→ 2 Cambiar la clave', '3 Invite someone', '4 Examen', 'Certificado']);
      expect(part(element, 'steps')?.tagName).toBe('OL');
      expect(part(element, 'steps')?.querySelector('button')).toBeNull(); // the course is where they are opened
      expect(parts(element, 'step').map((step) => step.querySelector('[lang]')?.getAttribute('lang'))).toEqual(['es', 'es', 'en', undefined, undefined]);
    });

    it('count an article that was completed ahead of the one that comes next, and an exam that was passed', async () => {
      const [first, second, third] = three(1);
      const { element } = await academy(going(walk([{ ...first, completion: null }, { ...second, completion: { ...read, updated: true } }, third] as ReturnType<typeof three>, { exam: passed })));
      expect(steps(element)).toEqual(['→ 1 Exportar a Excel', 'Cambiar la clave Completado', '3 Invite someone', 'Examen Completado']);
    });

    it.each([
      ['in the middle', 12, 4, { exam: due, givesCertificate: true }, ['4 completados', '→ 5 A5', '6 A6', '6 más', '13 Examen', 'Certificado']],
      ['near the end', 12, 10, { exam: due, givesCertificate: true }, ['9 completados', 'A10 Completado', '→ 11 A11', '12 A12', '13 Examen', 'Certificado']],
      ['at the start', 8, 0, {}, ['→ 1 A1', '2 A2', '3 A3', '4 A4', '5 A5', '3 más']],
      ['at the second', 8, 1, {}, ['A1 Completado', '→ 2 A2', '3 A3', '4 A4', '5 A5', '3 más']],
      ['before the exam', 8, 8, { exam: due, givesCertificate: true }, ['5 completados', 'A6 Completado', 'A7 Completado', 'A8 Completado', '→ 9 Examen', 'Certificado']],
      ['when all of them fit', 6, 3, {}, ['A1 Completado', 'A2 Completado', 'A3 Completado', '→ 4 A4', '5 A5', '6 A6']],
    ])('are never more than six: %s of a long course', async (_, count, done, overrides, expected) => {
      const { element } = await academy(going(walk(long(count, done), overrides)));
      expect(steps(element)).toEqual(expected);
    });
  });

  describe('the courses', () => {
    it('that are left are in «Cursos», which the menu counts: the home names only the one to go on with', async () => {
      const others = [2, 3, 4].map((at) => summaryOf(walk(three(0), { id: id(`3c0${at}`), title: `Otra ${at}` })));
      const { element } = await academy(going(walk(), ...others));
      expect(text(part(element, 'page'))).not.toContain('Otra');
      expect(part(element, 'all-courses')).toBeNull();
      expect(parts(element, 'menu-item').map(text)).toContain('Cursos 4');
    });

    it('that were finished are at the end, each with its day, and open again', async () => {
      const { element } = await academy(going(walk(), finished(1, 'Presupuestos')), { [`GET /v1/me/courses/${id('3b01')}`]: respond.json(walk(three(3), { id: id('3b01'), title: 'Presupuestos', finishedAt: DAY })) });
      expect(headings(element)).toEqual(['H2 ¿Qué necesitas resolver?', 'H3 Cambiar la clave', 'H3 Temas', 'H3 Cursos que completaste']);
      expect(parts(element, 'course-button').map(text)).toEqual(['Presupuestos El 3 ene 2027']);
      await click(element, part(element, 'course-button'));
      expect(headings(element)).toEqual(['H2 Presupuestos']);
      await click(element, part(element, 'back'));
      expect(focused(element)).toBe(part(element, 'course-button'));
    });

    it('that were finished are five at most, and the way to all of them', async () => {
      const { element } = await academy(home({ courses: [1, 2, 3, 4, 5, 6].map((at) => finished(at)) }));
      expect(parts(element, 'course-button')).toHaveLength(5);
      expect(text(part(element, 'all-courses'))).toBe('Ver los 6 cursos');
      await click(element, part(element, 'all-courses'));
      expect(headings(element)).toEqual(['H2 Cursos']);
      expect(focused(element)).toBe(shadow(element).querySelector('h2'));
      expect(parts(element, 'course-button')).toHaveLength(6);
      const five = await academy(home({ courses: [1, 2, 3, 4, 5].map((at) => finished(at)) }));
      expect(part(five.element, 'all-courses')).toBeNull();
    });
  });
});
