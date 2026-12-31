import { afterEach, describe, expect, it, vi } from 'vitest';
import '../academy.js';
import type { AcademyPlaceDetail, TasukeAcademy } from '../academy.js';
import { click, focused, held, mount, part, parts, respond, settle, shadow, stubApi, text } from './support.js';

const id = (last: string) => `0198f0c1-7b2e-7c3a-9d41-5a6e2f8b${last}`;
const [FIRST, SAFETY, BUDGETS, TOOLS, PATH, ENTER, INVITE, HELMET, ROPE] = ['3a01', '3a02', '3a03', '3a04', '4a01', '1e01', '1e02', '1e03', '1e04'].map(id) as [string, string, string, string, string, string, string, string, string];
const DAY = '2026-12-12T15:00:00.000Z';
const done = { completedAt: DAY, updated: false };
const article = (articleId: string, title: string, completion: object | null = null) => ({ id: articleId, title, summary: 'Los pasos.', language: 'es', minutes: 2, hasVideo: false, completion });
const course = (courseId: string, title: string, overrides: object = {}) => ({
  id: courseId,
  title,
  description: 'Lo que conviene saber.',
  audience: null,
  image: null,
  language: 'es',
  minutes: 6,
  articleCount: 2,
  completedCount: 0,
  finishedAt: null as string | null,
  exam: null as object | null,
  givesCertificate: false,
  ...overrides,
});
const whole = (summary: ReturnType<typeof course>, articles: readonly object[]) => ({ ...summary, certificateLook: null, sections: [], articles });

const first = course(FIRST, 'Primeros pasos', { completedCount: 1, exam: { questionCount: 4, passMark: 80, passedAt: null }, givesCertificate: true });
const safety = course(SAFETY, 'Seguridad en la obra', { completedCount: 1 });
const budgets = course(BUDGETS, 'Presupuestos', { completedCount: 2, finishedAt: DAY, givesCertificate: true });
const tools = course(TOOLS, 'Herramientas');
const path = (overrides: object = {}) => ({ id: PATH, title: 'De la obra al presupuesto', description: 'En orden.', language: 'es', minutes: 12, courseCount: 2, completedCount: 1, finishedAt: null as string | null, givesCertificate: true, courseIds: [FIRST, BUDGETS], ...overrides });
const current = whole(first, [article(ENTER, 'Entrar', done), article(INVITE, 'Invitar')]);
const certificate = (overrides: object = {}) => ({
  id: BUDGETS,
  kind: 'COURSE',
  title: 'Presupuestos',
  academyName: 'Academia Obralia',
  name: 'Camila Rojas' as string | null,
  earnedOn: '2026-12-12',
  annulledAt: null as string | null,
  examNumber: null,
  signature: null,
  publicLink: null as object | null,
  design: { header: 'band', frame: 'classic', medal: true, title: { es: 'Certificado', en: 'Certificate' } },
  brand: { logo: null, header: '#1e3a8a', headerInk: '#ffffff', accent: '#1e3a8a', ink: '#111827', soft: '#586378', ground: '#ffffff', line: '#d4dae4' },
  ...overrides,
});
const home = (overrides: object = {}) => ({
  name: 'Academia Obralia',
  courses: [first, safety, tools, budgets],
  current,
  sections: [{ id: id('2a01'), label: 'Acceso', articleCount: 7, first: [] }],
  learningPaths: [path()],
  certificateCount: 1,
  companyProgress: false,
  ...overrides,
});

/** ADR-0186: what a customer has in progress, their paths and their certificates, in one page of the portal. */
describe('«Mi avance»', () => {
  afterEach(() => {
    document.body.replaceChildren();
    vi.unstubAllGlobals();
  });

  const academy = async (answer: object = home(), routes: Parameters<typeof stubApi>[0] = {}, attributes: Record<string, string> = { layout: 'cover' }) => {
    document.body.replaceChildren();
    const read = (articleId: string) => ({
      [`GET /v1/me/articles/${articleId}`]: respond.json({ ...article(articleId, `Artículo ${articleId.slice(-2)}`), text: 'Abre tu perfil.', number: 1, exam: null, givesCertificate: false, videos: [] }),
      [`PUT /v1/me/articles/${articleId}/reading`]: () => new Response(null, { status: 204 }),
    });
    stubApi({
      'GET /v1/me/academy': respond.json(answer),
      'GET /v1/me/certificates': respond.json({ items: [certificate()] }),
      [`GET /v1/me/courses/${FIRST}`]: respond.json(current),
      [`GET /v1/me/courses/${SAFETY}`]: respond.json(whole(safety, [article(HELMET, 'Casco', done), article(ROPE, 'Arnés')])),
      [`GET /v1/me/courses/${BUDGETS}`]: respond.json(whole(budgets, [article(ENTER, 'Entrar', done), article(INVITE, 'Invitar', done)])),
      ...Object.assign({}, ...[ENTER, INVITE, HELMET, ROPE].map(read)),
      ...routes,
    });
    return mount<TasukeAcademy>('tasuke-academy', attributes);
  };
  const seeing = async (...given: Parameters<typeof academy>) => {
    const element = await academy(...given);
    await click(element, part(element, 'my-progress'));
    return element;
  };
  const items = (element: Element) => parts(element, 'menu-item').map(text);
  const title = (element: Element) => text(shadow(element).querySelector('h2'));
  const headings = (element: Element) => [...shadow(element).querySelectorAll('.cover-main h3:not(.visually-hidden)')].map(text);
  /** What a screen reader calls it. */
  const named = (element: Element, labelled: Element | null) => labelled?.getAttribute('aria-labelledby')?.split(' ').map((one) => text(shadow(element).querySelector(`[id="${one}"]`))).join(' ');
  const button = (root: Element | null | undefined, name: string) => root?.querySelector<HTMLElement>(`[part~="${name}"]`) ?? null;

  it('is a page of the menu of a portal, in place of «Mis certificados», once there is a course, a path or a certificate', async () => {
    expect(items(await academy())).toEqual(['Inicio', 'Cursos 4', 'Rutas 1', 'Mi avance']);
    expect(items(await academy(home({ courses: [], current: null, learningPaths: [] })))).toEqual(['Inicio', 'Mi avance']);
    expect(items(await academy(home({ courses: [], current: null, learningPaths: [], certificateCount: 0 })))).toEqual(['Inicio']);
    expect(items(await academy(home(), {}, {}))).toEqual(['Inicio', 'Cursos 4', 'Rutas 1', 'Acceso 7', 'Mis certificados 1']); // inside a product nothing changes
  });

  it('says in a line what there is of each', async () => {
    const element = await seeing();
    expect([title(element), focused(element)?.tagName, text(part(element, 'about'))]).toEqual(['Mi avance', 'H2', '2 cursos en marcha, 1 curso completado y 1 ruta a medio camino']);
    const less = await seeing(home({ courses: [first], learningPaths: [], certificateCount: 0 }));
    expect(text(part(less, 'about'))).toBe('1 curso en marcha');
    const paths = [path({ id: id('4a02'), finishedAt: DAY, completedCount: 2 }), path({ id: id('4a03'), finishedAt: DAY, completedCount: 2 })];
    expect(text(part(await seeing(home({ courses: [budgets], current: null, learningPaths: paths })), 'about'))).toBe('1 curso completado y 2 rutas completadas');
    const english = await seeing(home(), {}, { layout: 'cover', lang: 'en' });
    expect([title(english), text(part(english, 'about'))]).toEqual(['My progress', '2 courses in progress, 1 completed course, and 1 path under way']);
  });

  it('has each course in progress with how far it is, and goes on with the one the academy knows whole', async () => {
    const element = await seeing();
    const cards = parts(element, 'course-in-progress');
    expect(cards.map((card) => [text(button(card, 'course-button')), text(card.querySelector('.in-progress-words')), card.querySelector('progress')?.value, card.querySelector('progress')?.max])).toEqual([
      ['Primeros pasos', '1 de 3 pasos. Sigue: Invitar', 1, 3],
      ['Seguridad en la obra', '1 de 2 pasos', 1, 2],
    ]);
    const onwards = button(cards[0], 'course-continue');
    expect([text(onwards), named(element, onwards)]).toEqual(['Seguir', 'Seguir Primeros pasos']);
    await click(element, onwards);
    expect(element.place).toEqual({ page: 'progress', course: FIRST, article: INVITE });
  });

  it('goes on with any other one from its next step, over its course, and only when they stay there', async () => {
    const element = await seeing();
    await click(element, button(parts(element, 'course-in-progress')[1], 'course-continue'));
    expect(element.place).toEqual({ page: 'progress', course: SAFETY, article: ROPE });

    const { answer, waiting } = held();
    const slow = await seeing(home(), { [`GET /v1/me/courses/${SAFETY}`]: answer });
    await click(slow, button(parts(slow, 'course-in-progress')[1], 'course-continue'));
    await click(slow, part(slow, 'my-progress'));
    waiting[0]?.(respond.json(whole(safety, [article(HELMET, 'Casco', done), article(ROPE, 'Arnés')])));
    await settle(slow);
    expect(slow.place).toEqual({ page: 'progress' });
  });

  it('leads from the name of a course to its page, and back', async () => {
    const element = await seeing();
    await click(element, button(parts(element, 'course-in-progress')[1], 'course-button'));
    expect(element.place).toEqual({ page: 'progress', course: SAFETY });
    await click(element, part(element, 'my-progress'));
    expect([title(element), element.place]).toEqual(['Mi avance', { page: 'progress' }]);
  });

  it('has the paths they began, with each of its courses and how far it is', async () => {
    const untouched = path({ id: id('4a02'), title: 'Sin empezar', completedCount: 0, courseIds: [TOOLS] });
    const finished = path({ id: id('4a03'), title: 'Terminada', completedCount: 1, courseCount: 1, finishedAt: DAY, courseIds: [BUDGETS] });
    const element = await seeing(home({ learningPaths: [path(), untouched, finished] }));
    const cards = parts(element, 'path-in-progress');
    expect(cards.map((card) => [text(button(card, 'learning-path-button')), text(card.querySelector('.in-progress-words'))])).toEqual([
      ['De la obra al presupuesto', '1 de 2 cursos. Al terminar recibes el certificado de la ruta.'],
      ['Terminada', 'Completada el 12 dic 2026'],
    ]);
    expect([...(cards[0]?.querySelectorAll('ol > li') ?? [])].map((row) => [row.className, text(row)])).toEqual([
      ['current', '1 Primeros pasos 1 de 3 pasos'],
      ['done', 'Presupuestos Completado'],
    ]);
    await click(element, button(cards[0], 'path-course-button'));
    expect(element.place).toEqual({ page: 'progress', course: FIRST });
  });

  it('opens a path from its name', async () => {
    const element = await seeing(home(), { [`GET /v1/me/learning-paths/${PATH}`]: respond.json({ ...path(), certificateLook: null, courses: [first, budgets] }) });
    await click(element, part(element, 'learning-path-button'));
    expect(element.place).toEqual({ page: 'progress', path: PATH });
  });

  it('has the certificates they have, and after them those that a course in progress will give', async () => {
    const element = await seeing();
    const rows = parts(element, 'certificate-item');
    expect(rows.map((row) => [text(row.querySelector('.certificate-name')), text(row.querySelector('.certificate-about'))])).toEqual([
      ['Presupuestos', 'Camila Rojas, 12 dic 2026'],
      ['Primeros pasos', 'Te faltan 2 pasos para recibirlo'],
    ]);
    expect(button(rows[1], 'certificate-button')).toBeNull();
    const see = button(rows[0], 'certificate-button');
    expect([text(see), named(element, see)]).toEqual(['Ver certificado', 'Ver certificado Presupuestos']);
    await click(element, see);
    expect(element.place).toEqual({ page: 'progress', certificate: BUDGETS });
    const one = course(FIRST, 'Primeros pasos', { completedCount: 1, givesCertificate: true });
    expect(text(parts(await seeing(home({ courses: [one] })), 'certificate-item')[1]?.querySelector('.certificate-about'))).toBe('Te falta 1 paso para recibirlo');
  });

  it('says of a certificate whether it is public, that it was annulled, and of which academy it is when there are several', async () => {
    const list = [
      certificate({ publicLink: { shared: true, url: 'https://academia.example.com/c/1' } }),
      certificate({ id: FIRST, name: null, publicLink: { shared: false, url: null }, academyName: 'Otra academia' }),
      certificate({ id: SAFETY, annulledAt: DAY }),
    ];
    const element = await seeing(home({ courses: [], current: null, learningPaths: [], certificateCount: 3 }), { 'GET /v1/me/certificates': respond.json({ items: list }) });
    expect(parts(element, 'certificate-item').map((row) => [text(row.querySelector('.certificate-about')), text(button(row, 'certificate-state'))])).toEqual([
      ['Camila Rojas, 12 dic 2026 · Academia Obralia', 'Público'],
      ['12 dic 2026 · Otra academia', 'Privado'],
      ['Camila Rojas · Academia Obralia', 'Anulado el 12 dic 2026'],
    ]);
    expect(headings(element)).toEqual(['Mis certificados']);
  });

  it('keeps the rest when the certificates cannot be read, and asks for them again', async () => {
    let fails = true;
    const element = await seeing(home(), { 'GET /v1/me/certificates': () => (fails ? respond.problem(500, 'INTERNAL') : respond.json({ items: [certificate()] })) });
    expect([parts(element, 'course-in-progress').length, parts(element, 'path-in-progress').length, parts(element, 'certificate-item').length]).toEqual([2, 1, 1]); // what a course will give is known without them
    fails = false;
    await click(element, shadow(element).querySelector('.cover-main .state .action'));
    expect(parts(element, 'certificate-item')).toHaveLength(2);
  });

  it('has what they finished under it', async () => {
    const element = await seeing();
    expect(headings(element)).toEqual(['En marcha', 'Mis rutas', 'Mis certificados', 'Cursos que completaste']);
    expect(text(part(element, 'finished-courses'))).toContain('Presupuestos');
  });

  it('tells whoever began nothing where to begin', async () => {
    const element = await seeing(home({ courses: [tools], current: whole(tools, [article(ENTER, 'Entrar')]), learningPaths: [path({ completedCount: 0, courseIds: [TOOLS] })], certificateCount: 0 }));
    expect([text(shadow(element).querySelector('.state-title')), part(element, 'about'), headings(element)]).toEqual(['Aquí verás tu avance', null, []]);
    await click(element, part(element, 'all-courses'));
    expect(element.place).toEqual({ page: 'courses' });
  });

  it('says who sees it', async () => {
    const element = await seeing();
    expect(text(part(element, 'cover-foot'))).toContain('El equipo del producto y tu empresa pueden ver qué completaste.');
  });

  it('has an address, and takes the one of the certificates of a product for it, and the other way round', async () => {
    const heard: unknown[] = [];
    const element = await academy();
    element.addEventListener('tasuke:place-changed', (event) => heard.push((event as CustomEvent<AcademyPlaceDetail>).detail.place));
    element.place = { page: 'certificates' };
    await settle(element);
    expect([title(element), heard]).toEqual(['Mi avance', [{ page: 'progress' }]]);
    const inProduct = await academy(home(), {}, {});
    inProduct.place = { page: 'progress' };
    await settle(inProduct);
    expect([title(inProduct), inProduct.place]).toEqual(['Mis certificados', { page: 'certificates' }]);
  });
});
