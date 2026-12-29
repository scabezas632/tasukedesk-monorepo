import { afterEach, describe, expect, it, vi } from 'vitest';
import '../academy.js';
import type { TasukeAcademy } from '../academy.js';
import { click, mount, never, part, parts, respond, settle, shadow, stubApi, text } from './support.js';

const id = (last: string) => `0198f0c1-7b2e-7c3a-9d41-5a6e2f8b${last}`;
const [FIRST, SECOND, THIRD, PATH] = [id('3a01'), id('3a02'), id('3a03'), id('4a01')];
const [ONE, TWO] = [id('1e01'), id('1e02')];
const DAY = '2027-01-03T15:00:00.000Z';
const read = { completedAt: DAY, updated: false };
const PEOPLE = '/v1/me/company-progress/people';
const SUBJECTS = '/v1/me/company-progress/subjects';

const course = (courseId: string, title: string, overrides: object = {}) => ({ id: courseId, title, description: `De qué trata ${title}.`, audience: null, minutes: 6, language: 'es', completedCount: 0, articleCount: 2, finishedAt: null as string | null, exam: null, givesCertificate: false, ...overrides });
const COURSES = [course(FIRST, 'Primeros pasos', { completedCount: 2, finishedAt: DAY }), course(SECOND, 'Presupuestos', { completedCount: 1 }), course(THIRD, 'Cierre de obra')];
const look = { design: { header: 'band', frame: 'classic', medal: true, title: { es: 'Certificado', en: 'Certificate' } }, brand: { logo: null, header: '#1e3a8a', headerInk: '#ffffff', accent: '#1e3a8a', ink: '#111827', soft: '#585d68' } };
const summary = (overrides: object = {}) => ({ id: PATH, title: 'Ser jefe de obra', description: 'Tres cursos en orden.', minutes: 6, language: 'es', courseCount: 3, completedCount: 1, finishedAt: null as string | null, givesCertificate: false, ...overrides });
const path = (overrides: object = {}) => ({ ...summary(), certificateLook: null, courses: COURSES, ...overrides });
const home = (overrides: object = {}) => ({ name: 'Academia Obralia', courses: COURSES, current: null, sections: [], learningPaths: [summary()], certificateCount: 0, companyProgress: false, ...overrides });

/** A course of one article left, the second of the path. */
const walk = (done: number, finishedAt: string | null = null) => ({
  ...course(SECOND, 'Presupuestos', { completedCount: done, finishedAt }),
  certificateLook: null,
  sections: [],
  articles: [ONE, TWO].map((articleId, index) => ({ id: articleId, title: `Artículo ${index + 1}`, summary: 'Los pasos.', language: 'es', minutes: 2, completion: index < done ? read : null })),
});

/** ADR-0177 §3 and §4: paths of courses, as the customer reads them. */
describe('<tasuke-academy>: the paths of courses', () => {
  afterEach(() => {
    document.body.replaceChildren();
    vi.unstubAllGlobals();
  });

  const academy = async (overrides: Parameters<typeof stubApi>[0] = {}) => {
    document.body.replaceChildren();
    const api = stubApi({
      'GET /v1/me/academy': respond.json(home()),
      [`GET /v1/me/learning-paths/${PATH}`]: respond.json(path()),
      [`GET /v1/me/courses/${SECOND}`]: respond.json(walk(1)),
      [`GET /v1/me/courses/${THIRD}`]: respond.json({ ...walk(0), id: THIRD, title: 'Cierre de obra' }),
      ...Object.fromEntries(
        [ONE, TWO].flatMap((articleId, index) => [
          [`GET /v1/me/articles/${articleId}`, respond.json({ id: articleId, title: `Artículo ${index + 1}`, summary: 'Los pasos.', language: 'es', minutes: 2, completion: null, text: 'Abre tu perfil.', number: 1, exam: null, givesCertificate: false, videos: [] })],
          [`PUT /v1/me/articles/${articleId}/reading`, () => new Response(null, { status: 204 })],
          [`PUT /v1/me/articles/${articleId}/completion`, respond.json(read)],
        ]),
      ),
      ...overrides,
    });
    const element = await mount<TasukeAcademy>('tasuke-academy');
    return { api, element };
  };
  const entry = (element: Element, name: string) => parts(element, 'menu-item').find((item) => text(item.querySelector('.menu-text')) === name);
  const listed = async (overrides: Parameters<typeof stubApi>[0] = {}) => {
    const mounted = await academy(overrides);
    await click(mounted.element, entry(mounted.element, 'Rutas'));
    return mounted;
  };
  const opened = async (overrides: Parameters<typeof stubApi>[0] = {}) => {
    const mounted = await listed(overrides);
    await click(mounted.element, part(mounted.element, 'learning-path-button'));
    return mounted;
  };
  /** The course of the path that comes next, opened from its page. */
  const walking = async (overrides: Parameters<typeof stubApi>[0] = {}) => {
    const mounted = await opened(overrides);
    await click(mounted.element, part(mounted.element, 'learning-path-continue'));
    return mounted;
  };
  const crumbs = (element: Element) => [...(part(element, 'crumbs')?.querySelectorAll('li') ?? [])].map(text);
  const title = (element: Element) => text(shadow(element).querySelector('h2'));
  const stagesOf = (element: Element) => [...(part(element, 'learning-path-courses')?.querySelectorAll('li') ?? [])];

  it('offers «Rutas» after «Cursos» in the menu, with how many there are', async () => {
    const { element } = await academy();
    expect(parts(element, 'menu-item').map(text)).toEqual(['Inicio', 'Cursos 3', 'Rutas 1']);
  });

  it('leaves the menu and the home as they were without paths', async () => {
    const { element } = await academy({ 'GET /v1/me/academy': respond.json(home({ learningPaths: [] })) });
    expect(parts(element, 'menu-item').map(text)).toEqual(['Inicio', 'Cursos 3']);
    expect(part(element, 'learning-paths')).toBeNull();
  });

  it('lists each path with how many courses it has and how far the customer is', async () => {
    const { element } = await listed({
      'GET /v1/me/academy': respond.json(home({ learningPaths: [summary(), summary({ id: id('4a02'), title: 'New here', completedCount: 0, language: 'en' }), summary({ id: id('4a03'), title: 'Hecha', completedCount: 3, finishedAt: DAY })] })),
    });
    expect(title(element)).toBe('Rutas');
    const rows = parts(element, 'learning-path-button');
    expect(rows.map((row) => text(row.querySelector('.article-title')))).toEqual(['Ser jefe de obra', 'New here', 'Hecha']);
    expect(text(rows[0]?.querySelector('.article-summary'))).toBe('Tres cursos en orden.');
    expect(rows.map((row) => text(row.querySelector('.progress')))).toEqual(['1 de 3 cursos', '3 cursos · unos 6 minutos En inglés', expect.stringMatching(/^Completada el /)]);
    expect(rows[0]?.querySelector('progress')?.getAttribute('max')).toBe('3');
    expect(rows[2]?.querySelector('.progress svg')).not.toBeNull();
  });

  it('shows where they are and the courses in order, with the next one open', async () => {
    const { element } = await opened();
    expect(crumbs(element)).toEqual(['Academia', 'Rutas', 'Ser jefe de obra']);
    expect(title(element)).toBe('Ser jefe de obra');
    expect(text(part(element, 'learning-path-description'))).toBe('Tres cursos en orden.');
    const [done, next, after] = stagesOf(element);
    expect(done?.querySelector('.stage-mark svg')).not.toBeNull();
    expect([next, after].map((stage) => text(stage?.querySelector('.stage-mark')))).toEqual(['2', '3']);
    expect(text(next?.querySelector('h3'))).toBe('Presupuestos');
    expect(text(next)).toContain('De qué trata Presupuestos.');
    expect(text(next)).toContain('1 de 2 artículos');
    expect(text(part(element, 'learning-path-continue'))).toBe('Seguir');
    expect([done, after].map((stage) => text(stage?.querySelector('[part~="learning-path-course"] .article-title')))).toEqual(['Primeros pasos', 'Cierre de obra']);
    expect(text(after?.querySelector('.progress'))).toBe('2 artículos · unos 6 minutos');
    expect(part(element, 'course-receives')).toBeNull();
  });

  it('says «Iniciar» for a next course that was not started', async () => {
    const { element } = await opened({ [`GET /v1/me/learning-paths/${PATH}`]: respond.json(path({ courses: [COURSES[2]] })) });
    expect(text(part(element, 'learning-path-continue'))).toBe('Iniciar');
  });

  it('opens any course of the path, the next one or not', async () => {
    const { element } = await opened();
    await click(element, parts(element, 'learning-path-course')[1]);
    expect(title(element)).toBe('Cierre de obra');
  });

  it('ends with the certificate it gives, with its look, before it is finished', async () => {
    const { element } = await opened({ [`GET /v1/me/learning-paths/${PATH}`]: respond.json(path({ givesCertificate: true, certificateLook: look })) });
    expect(text(stagesOf(element).at(-1))).toContain('Tu certificado Al terminar');
    expect(text(part(element, 'course-receives'))).toContain('la ruta «Ser jefe de obra»');
  });

  it('opens the certificate of a finished path', async () => {
    const finished = path({ givesCertificate: true, certificateLook: look, completedCount: 3, finishedAt: DAY, courses: COURSES.map((one) => ({ ...one, finishedAt: DAY })) });
    const { element, api } = await opened({ [`GET /v1/me/learning-paths/${PATH}`]: respond.json(finished) });
    expect(text(part(element, 'learning-path-progress'))).toContain('Completada el ');
    expect(part(element, 'learning-path-continue')).toBeNull();
    expect(part(element, 'course-receives')?.querySelector('button')?.getAttribute('aria-label')).toBe('Ver certificado de la ruta');
    await click(element, part(element, 'see-certificate'));
    expect(api.calls.at(-1)?.path).toBe(`/v1/me/certificates/${PATH}`);
  });

  it('says that a course opened from a path is of it, and leads back', async () => {
    const { element } = await walking();
    expect(crumbs(element)).toEqual(['Academia', 'Ser jefe de obra', 'Presupuestos']);
    expect(text(part(element, 'learning-path-note'))).toBe('Parte de la ruta «Ser jefe de obra».');
    await click(element, part(element, 'back'));
    expect(title(element)).toBe('Ser jefe de obra');
  });

  it('leaves a course opened from anywhere else as it was', async () => {
    const { element } = await academy();
    await click(element, entry(element, 'Cursos'));
    await click(element, parts(element, 'course-button')[1]);
    expect(crumbs(element)).toEqual(['Academia', 'Presupuestos']);
    expect(part(element, 'learning-path-note')).toBeNull();
  });

  it('offers the next course of the path once one of them is finished', async () => {
    const { element } = await walking({ [`GET /v1/me/courses/${SECOND}`]: respond.json(walk(2, DAY)) });
    const next = part(element, 'next-course');
    expect(text(next)).toBe('Siguiente curso: Cierre de obra');
    await click(element, next);
    expect(title(element)).toBe('Cierre de obra');
    expect(crumbs(element)).toEqual(['Academia', 'Ser jefe de obra', 'Cierre de obra']);
  });

  it('goes on from an article of a finished course to the next course of the path', async () => {
    const completed = { id: ONE, title: 'Artículo 1', summary: 'Los pasos.', language: 'es', minutes: 2, completion: read, text: 'Abre tu perfil.', number: 1, exam: null, givesCertificate: false, videos: [] };
    const { element } = await walking({ [`GET /v1/me/courses/${SECOND}`]: respond.json(walk(2, DAY)), [`GET /v1/me/articles/${ONE}`]: respond.json(completed) });
    await click(element, part(element, 'article-button'));
    expect(text(part(element, 'read-next'))).toBe('Siguiente curso');
    await click(element, part(element, 'read-next'));
    expect(title(element)).toBe('Cierre de obra');
  });

  it('offers the end of the path, with its certificate, after its last course', async () => {
    const finished = path({ givesCertificate: true, certificateLook: look, courses: COURSES.map((one) => ({ ...one, finishedAt: one.id === SECOND ? null : DAY })) });
    const { element, api } = await walking({ [`GET /v1/me/learning-paths/${PATH}`]: respond.json(finished), [`GET /v1/me/courses/${SECOND}`]: respond.json(walk(2, DAY)) });
    expect(part(element, 'next-course')).toBeNull();
    expect(text(part(element, 'course-done'))).toBe('Completaste la ruta «Ser jefe de obra».');
    expect(text(part(element, 'see-certificate'))).toBe('Ver certificado de la ruta');
    await click(element, part(element, 'see-certificate'));
    expect(api.calls.at(-1)?.path).toBe(`/v1/me/certificates/${PATH}`);
  });

  it('goes on from the exam that finishes a course to the next course of the path', async () => {
    const offer = { questionCount: 1, passMark: 80, passedAt: null as string | null };
    const question = { id: id('4b01'), kind: 'ONE', text: '¿Quién aprueba?', options: [{ id: id('5b01'), text: 'El cliente' }, { id: id('5b02'), text: 'Nadie' }] };
    const exam = { id: SECOND, kind: 'COURSE', title: 'Presupuestos', number: 1, questionCount: 1, needed: 1, passedAt: null, attempt: 1, attemptsPerDay: 3, attemptsLeft: 3, nextAttemptAt: null, questions: [question], last: null };
    const passed = { ...exam, attempt: 2, attemptsLeft: 2, questions: [], passedAt: DAY, last: { answeredAt: DAY, right: 1, total: 1, needed: 1, passed: true, missed: [] } };
    const { element } = await walking({
      [`GET /v1/me/courses/${SECOND}`]: [respond.json({ ...walk(2), exam: offer }), respond.json({ ...walk(2, DAY), exam: { ...offer, passedAt: DAY } })],
      [`GET /v1/me/exams/${SECOND}`]: respond.json(exam),
      [`POST /v1/me/exams/${SECOND}/attempts`]: respond.json(passed),
    });
    await click(element, part(element, 'course-continue'));
    expect(part(element, 'next-course')).toBeNull();
    await click(element, part(element, 'option')?.querySelector('input'));
    await click(element, part(element, 'next-question'));
    await click(element, part(element, 'send-answers'));
    await settle(element);
    expect(text(part(element, 'exam-result')?.querySelector('h2'))).toBe('Aprobaste el examen');
    expect(text(part(element, 'next-course'))).toBe('Siguiente curso: Cierre de obra');
    await click(element, part(element, 'next-course'));
    expect([title(element), part(element, 'exam-result')]).toEqual(['Cierre de obra', null]);
  });

  it('reads the path again when its course is finished', async () => {
    const [before, after] = [path(), path({ completedCount: 3, finishedAt: DAY, courses: COURSES.map((one) => ({ ...one, finishedAt: DAY })) })];
    const { element, api } = await walking({ [`GET /v1/me/learning-paths/${PATH}`]: [respond.json(before), respond.json(after)], [`GET /v1/me/courses/${SECOND}`]: [respond.json(walk(1)), respond.json(walk(2, DAY))] });
    await click(element, part(element, 'course-continue'));
    await click(element, part(element, 'complete'));
    await settle(element);
    expect(api.calls.filter(({ path: asked }) => asked === `/v1/me/learning-paths/${PATH}`)).toHaveLength(2);
    await click(element, part(element, 'back'));
    expect(text(part(element, 'learning-path-progress'))).toContain('Completada el ');
  });

  it('draws its outline while it loads', async () => {
    const { element } = await opened({ [`GET /v1/me/learning-paths/${PATH}`]: never });
    expect(part(element, 'skeleton')).not.toBeNull();
    expect(title(element)).toBe('Ser jefe de obra');
  });

  it('says that a path is gone, with nothing to ask again', async () => {
    const { element } = await opened({ [`GET /v1/me/learning-paths/${PATH}`]: respond.problem(404, 'LEARNING_PATH_NOT_FOUND') });
    expect(text(part(element, 'error'))).toContain('Esta ruta ya no está disponible.');
    expect(part(element, 'error')?.querySelector('button')).toBeNull();
  });

  it('says why a path could not be read, and reads it again', async () => {
    const { element } = await opened({ [`GET /v1/me/learning-paths/${PATH}`]: [respond.problem(503, 'CUSTOMER_IDENTITY_UNAVAILABLE'), respond.json(path())] });
    await click(element, part(element, 'error')?.querySelector('button'));
    expect(stagesOf(element)).toHaveLength(3);
  });

  it('says of the certificate of a path that they completed it, never that they passed', async () => {
    const certificate = { id: PATH, kind: 'PATH', title: 'Ser jefe de obra', academyName: 'Academia Obralia', examNumber: null, earnedOn: '2027-01-03', annulledAt: null, ...look, signature: null, name: 'Ana Pérez', publicLink: null };
    const { element } = await academy({
      'GET /v1/me/academy': respond.json(home({ certificateCount: 1 })),
      'GET /v1/me/certificates': respond.json({ items: [certificate] }),
      [`PUT /v1/me/certificates/${PATH}`]: respond.json({ ...certificate, currentName: 'Ana Pérez', issuedAt: DAY, qr: null }),
    });
    await click(element, part(element, 'my-certificates'));
    await click(element, part(element, 'certificate-button'));
    expect(text(part(element, 'certificate'))).toContain('completó Ser jefe de obra');
    expect(text(part(element, 'certificate'))).not.toContain('aprobó');
  });

  const person = { id: id('9a01'), name: 'Ana Pérez', learningPathCount: 1, courseCount: 2, articleCount: 0, examCount: 0, lastAt: DAY };
  const done = { id: PATH, title: 'Ser jefe de obra', completedAt: DAY, passedAt: null };
  const company = async () => {
    const { element } = await academy({
      'GET /v1/me/academy': respond.json(home({ companyProgress: true })),
      [`GET ${PEOPLE}`]: respond.json({ total: 1, items: [person], nextCursor: null }),
      [`GET ${PEOPLE}/${person.id}`]: respond.json({ id: person.id, name: person.name, learningPaths: [done], courses: [{ ...done, id: FIRST, title: 'Primeros pasos' }], articles: [] }),
      [`GET ${SUBJECTS}`]: respond.json({ items: [{ kind: 'PATH', id: PATH, title: 'Ser jefe de obra', completedCount: 2, passedCount: 0, lastAt: DAY }, { kind: 'COURSE', id: FIRST, title: 'Primeros pasos', completedCount: 1, passedCount: 0, lastAt: DAY }] }),
      [`GET ${SUBJECTS}/${PATH}`]: respond.json({ kind: 'PATH', id: PATH, title: 'Ser jefe de obra', completedCount: 2, passedCount: 0, lastAt: DAY, items: [], nextCursor: null }),
    });
    await click(element, part(element, 'company-progress'));
    return element;
  };

  it('shows of a person the paths they finished, before the courses', async () => {
    const element = await company();
    expect(text(part(element, 'person-button')?.querySelector('.row-what'))).toBe('1 ruta, 2 cursos');
    await click(element, part(element, 'person-button'));
    const tables = [...shadow(element).querySelectorAll('.detail-card')];
    expect(tables.map((table) => [table.getAttribute('part'), text(table.querySelector('th')), text(table.querySelector('td'))])).toEqual([
      ['person-learning-paths', 'Rutas', 'Ser jefe de obra'],
      ['person-courses', 'Cursos', 'Primeros pasos'],
    ]);
    // A path has no exam (ADR-0177 §3): nothing says that one is missing.
    expect(tables.map((table) => [...table.querySelectorAll('th')].slice(1).map(text))).toEqual([['Completado'], ['Completado', 'Examen aprobado']]);
    expect(tables[0]?.querySelectorAll('td')).toHaveLength(2);
  });

  it('shows the paths that were finished first by content, with their own words', async () => {
    const element = await company();
    await click(element, parts(element, 'company-way')[1]);
    expect(parts(element, 'subject-button').map((button) => [text(button.querySelector('.article-title')), text(button.querySelector('.article-mark:not(.day)'))])).toEqual([
      ['Ser jefe de obra', 'Completada por 2 personas'],
      ['Primeros pasos', 'Completado por 1 persona'],
    ]);
    expect(part(element, 'done-learning-paths')).not.toBeNull();
    expect(text(shadow(element).querySelector('.group-title'))).toBe('Rutas');
    // Who finished it, with no column for an exam it does not have.
    await click(element, part(element, 'subject-button'));
    expect([...(part(element, 'subject-people')?.querySelectorAll('th') ?? [])].map(text)).toEqual([expect.any(String), 'Completado']);
  });
});
