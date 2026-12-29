import { afterEach, describe, expect, it, vi } from 'vitest';
import '../academy.js';
import type { TasukeAcademy } from '../academy.js';
import { click, focused, mount, part, parts, respond, settle, shadow, stubApi, text } from './support.js';

const id = (last: string) => `0198f0c1-7b2e-7c3a-9d41-5a6e2f8b${last}`;
const [ACCESS, FIRST_STEPS, SAFETY] = [id('2a01'), id('3a01'), id('3a02')];
const DAY = '2027-01-03T15:00:00.000Z';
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

/** ADR-0176 §3: the academy as the page of a portal, whose coloured half shows where the customer is in their course. */
describe('<tasuke-academy layout="cover">', () => {
  afterEach(() => {
    document.body.replaceChildren();
    vi.unstubAllGlobals();
  });

  const academy = async (answer: object = home(walk()), attributes: Record<string, string> = { layout: 'cover' }) => {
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
    expect(parts(element, 'note').map(text)).toEqual(['El equipo de soporte puede ver qué artículos abres y si te sirvieron.']);
    await click(element, others?.querySelector('button'));
    await settle(element);
    expect(text(focused(element))).toBe('Seguridad en la obra');
  });
});
