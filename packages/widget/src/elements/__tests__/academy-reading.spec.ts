import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '../academy.js';
import type { TasukeAcademy } from '../academy.js';
import { click, focused, mount, part, parts, respond, settle, shadow, stubApi, text, held } from './support.js';

const id = (last: string) => `0198f0c1-7b2e-7c3a-9d41-5a6e2f8b${last}`;
const [KEY, INVITE, EXPORT, OFFLINE, LEDGER, FIFTH] = [id('1e01'), id('1e02'), id('1e03'), id('1e04'), id('1e05'), id('1e06')];
const [ACCESS, PASSWORDS] = [id('2a01'), id('2a02')];
const FIRST_STEPS = id('3a01');
const read = { completedAt: '2027-01-03T15:00:00.000Z', updated: false };
const offered = (articleId: string, title: string, completion: object | null = null) => ({ id: articleId, title, summary: `Sobre ${title.toLowerCase()}.`, language: 'es', minutes: 2, completion });
const article = (articleId: string, title: string, overrides: object = {}) => ({ ...offered(articleId, title), text: 'Abre tu perfil.', number: 4, exam: null, givesCertificate: false, videos: [], section: { id: ACCESS, label: 'Acceso' }, ...overrides });
const home = (overrides: Record<string, unknown> = {}) => ({ name: 'Academia Obralia', courses: [], current: null, sections: [{ id: ACCESS, label: 'Acceso', articleCount: 6 }], learningPaths: [], certificateCount: 0, companyProgress: false, ...overrides });
const exam = { questionCount: 4, passMark: 70, passedAt: null };
const course = (completions: ReadonlyArray<object | null> = [read, null, null], overrides: { readonly givesCertificate?: boolean; readonly [key: string]: unknown } = {}) => ({
  id: FIRST_STEPS,
  title: 'Primeros pasos',
  description: 'Lo que conviene saber el primer día.',
  audience: null,
  minutes: 6,
  completedCount: completions.filter((completion) => completion !== null).length,
  finishedAt: null,
  exam: null,
  givesCertificate: false,
  // The look of the certificate comes with a course that gives one.
  certificateLook: overrides.givesCertificate === true ? { design: { header: 'band', frame: 'classic', medal: true, title: { es: 'Certificado', en: 'Certificate' } }, brand: { logo: null, header: '#1e3a8a', headerInk: '#ffffff', accent: '#1e3a8a', ink: '#111827', soft: '#585d68' } } : null,
  sections: [],
  articles: [offered(EXPORT, 'Instalar', completions[0]), offered(KEY, 'Recuperar', completions[1]), offered(INVITE, 'Sin conexión', completions[2])],
  ...overrides,
});
const summary = (walk: ReturnType<typeof course>) => ({ id: walk.id, title: walk.title, description: walk.description, audience: null, minutes: 6, articleCount: walk.articles.length, completedCount: walk.completedCount, finishedAt: walk.finishedAt, exam: walk.exam, givesCertificate: walk.givesCertificate });
const section = {
  id: ACCESS,
  label: 'Acceso',
  articles: [offered(INVITE, 'Invitar')],
  topics: [{ id: PASSWORDS, name: 'Claves', depth: 1, articles: [offered(KEY, 'Recuperar'), offered(EXPORT, 'Exportar'), offered(OFFLINE, 'Sin conexión'), offered(LEDGER, 'Libro'), offered(FIFTH, 'Quinto')] }],
};
const GET_COURSE = `GET /v1/me/courses/${FIRST_STEPS}`;

/** ADR-0170 §5, §8: how a customer reads an article and walks a course. */
describe('<tasuke-academy> reading', () => {
  beforeEach(() => void vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldAdvanceTime: true }));
  afterEach(() => {
    document.body.replaceChildren();
    document.documentElement.removeAttribute('style');
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  const routes = (walk: ReturnType<typeof course>, overrides: Parameters<typeof stubApi>[0] = {}) => ({
    'GET /v1/me/academy': respond.json(home({ courses: [summary(walk)] })),
    [GET_COURSE]: respond.json(walk),
    [`GET /v1/me/academy/sections/${ACCESS}`]: respond.json(section),
    [`GET /v1/me/articles/${KEY}`]: respond.json(article(KEY, 'Recuperar')),
    [`GET /v1/me/articles/${INVITE}`]: respond.json(article(INVITE, 'Sin conexión')),
    [`GET /v1/me/articles/${EXPORT}`]: respond.json(article(EXPORT, 'Instalar', { completion: read })),
    ...overrides,
  });
  const academy = async (walk = course(), overrides: Parameters<typeof stubApi>[0] = {}, attributes: Record<string, string> = {}) => {
    const api = stubApi(routes(walk, overrides));
    const element = await mount<TasukeAcademy>('tasuke-academy', attributes);
    return { api, element };
  };
  const row = (element: Element, articleId: string) => shadow(element).querySelector<HTMLElement>(`[data-article="${articleId}"]`);
  const headings = (element: Element) => [...shadow(element).querySelectorAll('h2')].map(text);
  const crumbs = (element: Element) => [...(part(element, 'crumbs')?.querySelectorAll('li') ?? [])].map(text);
  const walking = async (walk = course(), overrides: Parameters<typeof stubApi>[0] = {}) => {
    const mounted = await academy(walk, overrides);
    await click(mounted.element, parts(mounted.element, 'menu-item')[1]);
    await click(mounted.element, shadow(mounted.element).querySelector(`[data-course="${walk.id}"]`));
    return mounted;
  };
  const stepping = async (walk = course(), overrides: Parameters<typeof stubApi>[0] = {}, articleId = KEY) => {
    const mounted = await walking(walk, overrides);
    await click(mounted.element, row(mounted.element, articleId));
    return mounted;
  };

  describe('crumbs', () => {
    it('say where an article of a course is, and lead back to the course or home', async () => {
      const { element } = await stepping();
      expect(part(element, 'crumbs')?.getAttribute('aria-label')).toBe('Dónde estás');
      expect(crumbs(element)).toEqual(['Academia', 'Primeros pasos', 'Paso 2']);
      expect(part(element, 'crumbs')?.querySelector('[aria-current="page"]')?.textContent).toContain('Paso 2');
      expect(text(part(element, 'note'))).toBe('El equipo de soporte puede ver qué artículos abres y si te sirvieron.');
      expect(text(part(element, 'back'))).toBe('Primeros pasos');
      await click(element, part(element, 'back'));
      expect([headings(element), focused(element)]).toEqual([['Primeros pasos'], row(element, KEY)]);
      expect(crumbs(element)).toEqual(['Academia', 'Primeros pasos']);
      await click(element, part(element, 'back'));
      expect(headings(element)).toEqual(['¿Qué necesitas resolver?']);
    });

    it('name the topic the article was opened from, outside a course', async () => {
      const { element } = await academy();
      await click(element, part(element, 'topic-button'));
      await click(element, row(element, KEY));
      expect(crumbs(element)).toEqual(['Academia', 'Acceso', 'Recuperar']);
      await click(element, part(element, 'back'));
      expect([headings(element), focused(element)]).toEqual([['Acceso'], row(element, KEY)]);
    });

    it('name «Resultados» when it was found by searching', async () => {
      const { element } = await academy(course(), { 'POST /v1/me/article-search': respond.json({ items: [{ ...offered(KEY, 'Recuperar'), excerpt: [] }] }) });
      const field = part(element, 'search-field') as HTMLInputElement;
      field.value = 'clave';
      field.dispatchEvent(new Event('input', { bubbles: true }));
      await vi.advanceTimersByTimeAsync(400);
      await settle(element);
      await click(element, row(element, KEY));
      expect(crumbs(element)).toEqual(['Academia', 'Resultados', 'Recuperar']);
      await click(element, part(element, 'back'));
      expect(headings(element)).toEqual(['1 artículo con «clave»']);
    });

    it('name the topic of an article that a link opens, and go to it; «Academia» goes home', async () => {
      const { element } = await academy(course(), {}, { 'article-id': KEY });
      expect(crumbs(element)).toEqual(['Academia', 'Acceso', 'Recuperar']);
      await click(element, part(element, 'back'));
      expect(headings(element)).toEqual(['Acceso']);
      await click(element, row(element, KEY));
      await click(element, parts(element, 'crumb')[0]);
      expect(headings(element)).toEqual(['¿Qué necesitas resolver?']);
    });

    it('lead back to the academy when it is offered nowhere', async () => {
      const { element } = await academy(course(), { [`GET /v1/me/articles/${KEY}`]: respond.json(article(KEY, 'Recuperar', { section: null })) }, { 'article-id': KEY });
      expect([crumbs(element), text(part(element, 'back'))]).toEqual([['Academia', 'Recuperar'], 'Academia']);
    });
  });

  describe('an article in a course', () => {
    it('shows the step, and the course beside it with each step to open', async () => {
      const { element } = await stepping(course([read, null, null], { exam }));
      expect(text(part(element, 'step-count'))).toBe('Paso 2 de 4');
      const card = part(element, 'course-card');
      expect(text(card?.querySelector('.course-card-progress'))).toBe('1 de 3 artículos');
      expect([...(card?.querySelectorAll('li') ?? [])].map(text)).toEqual(['Instalar Completado', '2 Recuperar', '3 Sin conexión', '4 Examen']);
      expect(card?.querySelector('[aria-current="step"]')?.textContent).toContain('Recuperar');
      await click(element, row(element, INVITE));
      expect([headings(element), text(part(element, 'step-count'))]).toEqual([['Sin conexión'], 'Paso 3 de 4']);
      await click(element, part(element, 'course-link'));
      expect(headings(element)).toEqual(['Primeros pasos']);
    });

    it('has a bar that completes it and opens the next step', async () => {
      const { api, element } = await stepping(course(), { [`PUT /v1/me/articles/${KEY}/completion`]: respond.json(read) });
      const bar = part(element, 'read-bar');
      expect(bar?.querySelector('[part="article-question"]')).not.toBeNull();
      expect(text(part(element, 'complete'))).toBe('Marcar como leído y seguir');
      expect(text(part(element, 'complete-note'))).toBe('El equipo del producto y tu empresa pueden ver qué completaste.');
      await click(element, part(element, 'complete'));
      expect(api.calls.filter(({ path: at }) => at.endsWith('/completion'))).toHaveLength(1);
      expect(headings(element)).toEqual(['Sin conexión']);
      expect(focused(element)).toBe(shadow(element).querySelector('#article-title'));
    });

    it('goes back to the article before it, by its name, and has none before the first', async () => {
      const { element } = await stepping();
      const previous = part(element, 'read-previous');
      expect([text(previous), previous?.querySelector('[lang]')?.getAttribute('lang')]).toEqual(['Anterior Instalar', 'es']);
      expect(part(element, 'read-actions')?.querySelector('button')).toBe(previous); // it comes before the one that goes on
      await click(element, previous);
      expect([crumbs(element).at(-1), headings(element)]).toEqual(['Paso 1', ['Instalar']]);
      expect(focused(element)).toBe(shadow(element).querySelector('h2'));
      expect(part(element, 'read-previous')).toBeNull();
    });

    it('stays on the article and says why when it cannot be completed', async () => {
      const { element } = await stepping(course(), { [`PUT /v1/me/articles/${KEY}/completion`]: respond.problem(503, 'CUSTOMER_IDENTITY_UNAVAILABLE') });
      await click(element, part(element, 'complete'));
      expect(headings(element)).toEqual(['Recuperar']);
      expect(part(element, 'read-bar')?.querySelector('[role="alert"]')?.textContent).toContain('No pudimos confirmar');
    });

    it('goes to the exam after the last article, and to the course after the last step', async () => {
      const last = await stepping(course([read, read, null], { exam }), { [`PUT /v1/me/articles/${INVITE}/completion`]: respond.json(read), [`GET /v1/me/exams/${FIRST_STEPS}`]: held().answer }, INVITE);
      await click(last.element, part(last.element, 'complete'));
      expect(headings(last.element)).toEqual(['Examen: Primeros pasos']);
      document.body.replaceChildren();
      const only = await stepping(course([read, read, null]), { [`PUT /v1/me/articles/${INVITE}/completion`]: respond.json(read) }, INVITE);
      await click(only.element, part(only.element, 'complete'));
      expect(headings(only.element)).toEqual(['Primeros pasos']);
    });

    it('only says «Seguir», with no note, for an article that was completed', async () => {
      const { element } = await stepping(course(), {}, EXPORT);
      expect(text(part(element, 'read-next'))).toBe('Seguir');
      expect([part(element, 'complete'), part(element, 'complete-note')]).toEqual([null, null]);
      expect(text(part(element, 'completed'))).toBe('Completado el 3 ene 2027.');
      await click(element, part(element, 'read-next'));
      expect(headings(element)).toEqual(['Recuperar']);
    });

    it('leads back to a finished course', async () => {
      const { element } = await stepping(course([read, read, read], { finishedAt: read.completedAt }), {}, EXPORT);
      expect(text(part(element, 'read-next'))).toBe('Volver al curso');
      await click(element, part(element, 'read-next'));
      expect(headings(element)).toEqual(['Primeros pasos']);
    });

    it('takes the exam of the article first, which is what completes it', async () => {
      const { element } = await stepping(course(), { [`GET /v1/me/articles/${KEY}`]: respond.json(article(KEY, 'Recuperar', { exam })) });
      expect(part(element, 'complete')).toBeNull();
      expect(part(element, 'read-bar')?.querySelector('[part="take-exam"]')).not.toBeNull();
    });
  });

  describe('an article outside a course', () => {
    const alone = () => academy(course(), {}, { 'article-id': KEY });

    it('has one closing card and no bar, and more articles of its topic, those of its subtopic first', async () => {
      const { element } = await alone();
      expect(part(element, 'read-bar')).toBeNull();
      const closing = part(element, 'closing');
      expect(closing?.querySelector('[part="article-question"]')).not.toBeNull();
      expect(closing?.querySelector('[part="complete"]')?.textContent?.trim()).toBe('Marcar como leído');
      expect(text(part(element, 'more')?.querySelector('h3'))).toBe('Más de Acceso');
      expect(parts(element, 'article-button').map((button) => button.dataset['article'])).toEqual([EXPORT, OFFLINE, LEDGER, FIFTH]);
      expect(text(part(element, 'see-topic'))).toBe('Ver los 6 artículos');
      await click(element, part(element, 'see-topic'));
      expect(headings(element)).toEqual(['Acceso']);
    });

    it('has nothing beside it when its topic has no other article', async () => {
      const { element } = await academy(course(), { [`GET /v1/me/academy/sections/${ACCESS}`]: respond.json({ ...section, articles: [], topics: [{ id: PASSWORDS, name: 'Claves', depth: 1, articles: [offered(KEY, 'Recuperar')] }] }) }, { 'article-id': KEY });
      expect(part(element, 'more')).toBeNull();
    });
  });

  describe('a course', () => {
    it('is walked step by step, the next one open, with its exam and certificate', async () => {
      const { element } = await walking(course([read, null, null], { exam, givesCertificate: true }));
      expect(crumbs(element)).toEqual(['Academia', 'Primeros pasos']);
      expect([...(part(element, 'course-articles')?.querySelectorAll('ol > li') ?? [])].map(text)).toEqual([
        'Instalar 2 min Completado',
        '2 Lo que sigue Recuperar Sobre recuperar. 2 min Seguir',
        '3 Sin conexión 2 min',
        '4 Examen 4 preguntas, se aprueba con 3',
        'Tu certificado Al terminar',
      ]);
      expect(text(part(element, 'course-receives')?.querySelector('h3'))).toBe('Lo que recibes al terminar');
      expect(part(element, 'certificate-sheet')?.textContent).toContain('Primeros pasos');
      expect(parts(element, 'note')).toHaveLength(1);
      expect(part(element, 'course-progress')).toBeNull();
    });

    it('says when it was finished, leaves nothing open and leads to the certificate', async () => {
      const { element } = await walking(course([read, read, read], { finishedAt: read.completedAt, givesCertificate: true }));
      expect(text(part(element, 'course-progress'))).toBe('Completado el 3 ene 2027');
      expect(part(element, 'course-continue')).toBeNull();
      expect(text(part(element, 'see-certificate'))).toBe('Tu certificado Ver certificado');
      expect(part(element, 'certificate-sheet')?.closest('button')?.getAttribute('aria-label')).toBe('Ver certificado del curso');
    });

    it('says «Iniciar» for one the customer has not started, and shows no certificate it does not give', async () => {
      const { element } = await walking(course([null, null, null]));
      expect(text(part(element, 'course-continue'))).toBe('Iniciar');
      expect([part(element, 'course-receives'), part(element, 'certificate-sheet')]).toEqual([null, null]);
      expect(parts(element, 'note')).toHaveLength(1);
    });
  });

  describe('the bar and what floats over the page', () => {
    const lift = () => document.documentElement.style.getPropertyValue('--_tasuke-bottom-bar');
    const boxes = (under = 0) =>
      vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
        const bar = this.classList.contains('read-foot');
        const bottom = window.innerHeight - under;
        return { top: bar ? bottom - 80 : 0, bottom: bar ? bottom : 0, height: bar ? 80 : 0, width: bar ? 500 : 0, left: 0, right: 0, x: 0, y: 0, toJSON: () => ({}) };
      });

    it('is told of its height while it is on screen, and no longer once it goes', async () => {
      boxes();
      const { element } = await stepping();
      expect(lift()).toBe('80px');
      await click(element, part(element, 'back'));
      expect(lift()).toBe('');
    });

    it('says how tall it is to the page of the article, so that a video leaves it room wherever the page is (ADR-0186)', async () => {
      boxes(200); // the end of the page: nothing floats over it, and it is as tall as before
      const { element } = await stepping();
      expect(shadow(element).querySelector<HTMLElement>('.reading-page')?.style.getPropertyValue('--_foot')).toBe('80px');
      expect(lift()).toBe('');
    });

    it('is told nothing while the button has room under it, as at the end of a short article', async () => {
      boxes(72); // the button and the space under it
      await stepping();
      expect(lift()).toBe('');
      document.body.replaceChildren();
      boxes(71);
      await stepping();
      expect(lift()).toBe('151px');
    });

    it('is told nothing once the academy leaves the page', async () => {
      boxes();
      const { element } = await stepping();
      element.remove();
      expect(lift()).toBe('');
      document.body.append(element);
      await settle(element);
      expect(lift()).toBe('80px');
    });
  });
});
