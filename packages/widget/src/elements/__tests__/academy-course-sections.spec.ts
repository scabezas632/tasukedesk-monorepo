import { afterEach, describe, expect, it, vi } from 'vitest';
import '../academy.js';
import type { TasukeAcademy } from '../academy.js';
import { click, mount, never, part, parts, respond, shadow, stubApi, text } from './support.js';

const id = (last: string) => `0198f0c1-7b2e-7c3a-9d41-5a6e2f8b${last}`;
const COURSE = id('3a01');
const DAY = '2027-01-03T15:00:00.000Z';
const read = { completedAt: DAY, updated: false };
const articleId = (place: number) => id(`1e0${place}`);
/** Five articles, of which the first `done` are completed. */
const articles = (done: number) =>
  Array.from({ length: 5 }, (_, index) => ({ id: articleId(index + 1), title: `Artículo ${index + 1}`, summary: 'Los pasos.', language: 'es', minutes: 2, completion: index < done ? read : null }));
const section = (title: string, places: readonly number[], done: number, language = 'es') => ({ title, language, articleIds: places.map(articleId), minutes: places.length * 2, completedCount: done });
const SECTIONS = [section('Lo básico', [1, 2], 2), section('Daily work', [3, 4], 1, 'en'), section('Al cerrar', [5], 0)];
const walk = (done = 3, sections: readonly object[] = SECTIONS) => ({
  id: COURSE,
  title: 'Primeros pasos',
  description: 'Lo que conviene saber el primer día.',
  audience: null,
  minutes: 6,
  language: 'es',
  completedCount: done,
  finishedAt: null,
  exam: { questionCount: 10, passMark: 80, passedAt: null },
  givesCertificate: false,
  certificateLook: null,
  articles: articles(done),
  sections,
});

/** ADR-0177 §2: a course divided in sections. */
describe('<tasuke-academy>: the sections of a course', () => {
  afterEach(() => {
    document.body.replaceChildren();
    vi.unstubAllGlobals();
  });

  const academy = async (course: ReturnType<typeof walk> = walk(), overrides: Parameters<typeof stubApi>[0] = {}) => {
    const { articles: steps, ...summary } = course;
    stubApi({
      'GET /v1/me/academy': respond.json({ name: 'Academia Obralia', courses: [{ ...summary, articleCount: steps.length }], current: course, sections: [], learningPaths: [], certificateCount: 0, companyProgress: false }),
      [`GET /v1/me/courses/${COURSE}`]: respond.json(course),
      ...Object.fromEntries(
        steps.flatMap((article) => [
          [`GET /v1/me/articles/${article.id}`, respond.json({ ...article, text: 'Abre tu perfil.', number: 1, exam: null, givesCertificate: false, videos: [] })],
          [`PUT /v1/me/articles/${article.id}/reading`, () => new Response(null, { status: 204 })],
          [`PUT /v1/me/articles/${article.id}/completion`, respond.json(read)],
        ]),
      ),
      ...overrides,
    });
    return mount<TasukeAcademy>('tasuke-academy');
  };
  /** The page of the course, reached from the article the home goes on with. */
  const page = async (course?: ReturnType<typeof walk>) => {
    const element = await academy(course);
    await click(element, part(element, 'next-step-button'));
    await click(element, part(element, 'back'));
    return element;
  };
  /** The article the home goes on with, with its course beside it. */
  const reading = async (course?: ReturnType<typeof walk>, overrides?: Parameters<typeof stubApi>[0]) => {
    const element = await academy(course, overrides);
    await click(element, part(element, 'next-step-button'));
    return element;
  };
  const marks = (list: Element | null) => [...(list?.querySelectorAll('.stage-mark') ?? [])].map(text);
  const named = (element: Element, within: string) =>
    [...(part(element, within)?.querySelectorAll('ol') ?? [])].map((list) => [
      text(shadow(element).getElementById(list.getAttribute('aria-labelledby') ?? '')),
      [...list.querySelectorAll('li')].map((item) => /Artículo \d|Examen/.exec(text(item))?.[0]),
    ]);
  const grouped = [
    ['Lo básico', ['Artículo 1', 'Artículo 2']],
    ['Daily work', ['Artículo 3', 'Artículo 4']],
    ['Al cerrar', ['Artículo 5']],
    ['', ['Examen']],
  ];
  const counts = (element: Element) => parts(element, 'course-section-progress').map((count) => [text(count.querySelector('[aria-hidden]:not(svg)')), text(count.querySelector('.visually-hidden')), count.querySelector('svg') !== null]);

  it('leaves a course without sections as it was', async () => {
    const element = await page(walk(3, []));
    expect(part(element, 'course-articles')?.querySelectorAll('ol')).toHaveLength(1);
    expect(part(element, 'course-section')).toBeNull();
    expect(part(element, 'course-articles')?.querySelector('h3')?.textContent).toBe('Artículo 4');
    expect(part(element, 'course-articles')?.querySelector('h4')).toBeNull();
  });

  it.each([
    ['on its page', page, 'course-articles'],
    ['beside an article', reading, 'course-card'],
  ])('groups its steps under the title of each, which names their list, %s', async (_, open, within) => {
    const element = await open();
    expect(named(element, within)).toEqual(grouped);
    expect(parts(element, 'course-section-title').map((title) => title.tagName)).toEqual(['H3', 'H3', 'H3']);
  });

  it('puts the title of the next step under that of its section', async () => {
    const element = await page();
    expect(text(part(element, 'course-articles')?.querySelector('h4'))).toBe('Artículo 4');
  });

  it('says how much of each was done, in words, and checks the finished one', async () => {
    const element = await page();
    expect(counts(element)).toEqual([
      ['2 de 2', 'Artículos completados: 2 de 2', true],
      ['1 de 2', 'Artículos completados: 1 de 2', false],
      ['0 de 1', 'Artículos completados: 0 de 1', false],
    ]);
  });

  it('keeps counting the steps through the whole course', async () => {
    const element = await page(walk(0));
    expect(marks(part(element, 'course-articles'))).toEqual(['1', '2', '3', '4', '5', '6']);
  });

  it('marks a title that comes in another language', async () => {
    const element = await page();
    const [first, second] = parts(element, 'course-section');
    expect(second?.querySelector('h3')?.getAttribute('lang')).toBe('en');
    expect(text(second?.querySelector('[part~="article-language-mark"]'))).toBe('En inglés');
    expect(first?.querySelector('[part~="article-language-mark"]')).toBeNull();
  });

  it('tells apart the section of the article that is open', async () => {
    const element = await reading();
    expect(parts(element, 'course-section').map((one) => one.getAttribute('aria-current'))).toEqual([null, 'true', null]);
    expect(part(element, 'course-card')?.querySelector('[aria-current="step"]')?.textContent).toContain('Artículo 4');
  });

  it('counts an article in its section as soon as it is completed', async () => {
    // The course read again never answers: what shows is what the element already knows.
    const element = await reading(walk(), { [`GET /v1/me/courses/${COURSE}`]: never });
    await click(element, part(element, 'complete'));
    expect(counts(element).map(([words]) => words)).toEqual(['2 de 2', '2 de 2', '0 de 1']);
  });
});
