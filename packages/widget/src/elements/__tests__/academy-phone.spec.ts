import { afterEach, describe, expect, it, vi } from 'vitest';
import '../academy.js';
import type { TasukeAcademy } from '../academy.js';
import { click, focused, mount, part, parts, respond, settle, shadow, stubApi, text } from './support.js';

const id = (last: string) => `0198f0c1-7b2e-7c3a-9d41-5a6e2f8b${last}`;
const [COURSE, ACCESS, EXAM_QUESTION] = [id('3a01'), id('2b01'), id('4c01')];
const DAY = '2027-01-03T15:00:00.000Z';
const articleId = (place: number) => id(`1e${String(place).padStart(2, '0')}`);
const article = (place: number, done: boolean) => ({ id: articleId(place), title: `Artículo ${place}`, summary: 'Los pasos.', language: 'es', minutes: 2, completion: done ? { completedAt: DAY, updated: false } : null });
const course = {
  id: COURSE,
  title: 'Primeros pasos',
  description: 'Lo que conviene saber el primer día.',
  audience: null,
  minutes: 6,
  language: 'es',
  completedCount: 1,
  finishedAt: null,
  exam: { questionCount: 1, passMark: 80, passedAt: null },
  givesCertificate: false,
  certificateLook: null,
  sections: [],
  articles: [article(1, true), article(2, false), article(3, false)],
};
const { articles: steps, ...summary } = course;
const listed = { ...summary, articleCount: steps.length };
const path = { id: id('5d01'), title: 'Para quien recién llega', description: 'Dos cursos.', language: 'es', courseCount: 1, completedCount: 0, minutes: 6, finishedAt: null, exam: null, givesCertificate: false };
const everything = { name: 'Academia Obralia', courses: [listed], current: course, sections: [{ id: ACCESS, label: 'Acceso', articleCount: 7 }], learningPaths: [path], certificateCount: 1, companyProgress: true };

/** ADR-0186: a phone has one line over what is read and one under it. Which of the two shapes is on screen is a matter of its styles. */
describe('the portal on a phone', () => {
  afterEach(() => {
    document.body.replaceChildren();
    vi.unstubAllGlobals();
    localStorage.clear();
  });

  const academy = async (home: object = everything, attributes: Record<string, string> = { layout: 'cover' }) => {
    document.body.replaceChildren();
    stubApi({
      'GET /v1/me/academy': respond.json(home),
      [`GET /v1/me/courses/${COURSE}`]: respond.json(course),
      [`GET /v1/me/academy/sections/${ACCESS}`]: respond.json({ id: ACCESS, label: 'Acceso', articles: [article(3, false)], topics: [] }),
      [`GET /v1/me/exams/${COURSE}`]: respond.json({ id: COURSE, kind: 'COURSE', title: course.title, language: 'es', number: null, questionCount: 1, needed: 1, passedAt: null, attempt: 1, attemptsPerDay: 3, attemptsLeft: 3, nextAttemptAt: null, questions: [{ id: EXAM_QUESTION, kind: 'TRUE_FALSE', text: '¿Se puede?', options: [] }], last: null }),
      ...Object.fromEntries(
        steps.flatMap((step) => [
          [`GET /v1/me/articles/${step.id}`, respond.json({ ...step, text: 'Abre tu perfil.', number: 1, exam: null, givesCertificate: false, videos: [], video: null })],
          [`PUT /v1/me/articles/${step.id}/reading`, () => new Response(null, { status: 204 })],
        ]),
      ),
    });
    const element = await mount<TasukeAcademy>('tasuke-academy', attributes);
    await settle(element);
    return element;
  };
  const lesson = async (place = 2, attributes?: Record<string, string>) => {
    const element = await academy(everything, attributes);
    await click(element, part(element, attributes === undefined ? 'cover-course' : 'next-step-button'));
    if (attributes === undefined) await click(element, part(element, 'course-continue'));
    element.articleId = articleId(place);
    await settle(element);
    await settle(element);
    return element;
  };
  const tabs = (element: Element) => parts(element, 'page-tab').map((tab) => `${text(tab)}${tab.hasAttribute('aria-current') ? `*${tab.getAttribute('aria-current')}` : ''}`);
  const tab = (element: Element, words: string) => parts(element, 'page-tab').find((one) => text(one) === words) as HTMLElement;
  const title = (element: Element) => text(shadow(element).querySelector('h2'));
  const inLesson = (element: Element) => shadow(element).querySelector('.cover')?.classList.contains('in-lesson');

  describe('under its pages', () => {
    it('has the pages of the menu, each with its icon and its name, and the one on screen is marked', async () => {
      const element = await academy();
      expect(tabs(element)).toEqual(['Inicio*page', 'Cursos', 'Rutas', 'Mi avance', 'Tu empresa']);
      expect(parts(element, 'page-tab').every((one) => one.querySelector('svg[aria-hidden="true"]') !== null)).toBe(true);
      expect(part(element, 'page-tabs')?.getAttribute('aria-label')).toBe('Academia Obralia');
    });

    it('goes to each of them, whose title takes the focus, and marks where a course is', async () => {
      const element = await academy();
      await click(element, tab(element, 'Cursos'));
      expect([title(element), focused(element)?.localName, tabs(element)[1]]).toEqual(['Cursos', 'h2', 'Cursos*page']);
      await click(element, part(element, 'course-button'));
      expect([title(element), tabs(element)[1]]).toEqual(['Primeros pasos', 'Cursos*true']);
    });

    it('comes after the page, so that whoever walks with the keyboard reaches what they came for first', async () => {
      const element = await academy();
      expect(shadow(element).querySelector('.cover')?.lastElementChild).toBe(part(element, 'page-tabs'));
    });

    it('is not there when there is nowhere else to go, nor inside a product', async () => {
      const alone = await academy({ ...everything, courses: [], current: null, learningPaths: [], certificateCount: 0, companyProgress: false });
      expect(part(alone, 'page-tabs')).toBeNull();
      expect(part(await academy(everything, {}), 'page-tabs')).toBeNull();
    });

    it('gives its place to what goes on in a lesson and in an exam, and stays under an article by itself', async () => {
      const element = await lesson();
      expect([part(element, 'page-tabs'), inLesson(element)]).toEqual([null, true]);
      await click(element, part(element, 'back'));
      expect([part(element, 'page-tabs') === null, inLesson(element)]).toEqual([false, false]);
      await click(element, parts(element, 'course-exam')[0]);
      await settle(element);
      expect([part(element, 'question-place') === null, part(element, 'page-tabs'), inLesson(element)]).toEqual([false, null, true]);
      const alone = await academy({ ...everything, courses: [], current: null });
      await click(alone, parts(alone, 'topic-button')[0]);
      await click(alone, parts(alone, 'article-button')[0]);
      await settle(alone);
      expect([part(alone, 'course-strip'), part(alone, 'page-tabs') === null, inLesson(alone)]).toEqual([null, false, false]);
    });
  });

  describe('«Opciones»', () => {
    const button = (element: Element) => part(element, 'menu-button');
    const card = (element: Element) => shadow(element).getElementById(button(element)?.getAttribute('aria-controls') ?? '');
    const isOpen = (element: Element) => [button(element)?.getAttribute('aria-expanded'), card(element)?.hidden];

    it('has the size of the text, and what the page around puts there, folded until it is pressed', async () => {
      const element = await academy();
      expect([text(button(element)), ...isOpen(element)]).toEqual(['Opciones', 'false', true]);
      await click(element, button(element));
      expect(isOpen(element)).toEqual(['true', false]);
      expect([card(element)?.querySelector('[part="text-size"]') === null, card(element)?.querySelector('slot')?.name]).toEqual([false, 'actions']);
      await click(element, button(element));
      expect(isOpen(element)).toEqual(['false', true]);
      expect(text(part(await academy(everything, {}), 'menu-button'))).toMatch(/^Menú/);
    });

    it('comes after the pages of the menu, as it is seen, for whoever goes with the keyboard', async () => {
      const element = await academy();
      const order = [...shadow(element).querySelectorAll('[part~="menu-item"], [part~="menu-button"]')].map((one) => one.getAttribute('part')?.split(' ')[0]);
      expect(order.at(-1)).toBe('menu-button');
    });

    it.each(['pointerdown', 'focusin'])('folds when they go somewhere else (%s), and not while they are in it', async (type) => {
      const element = await academy();
      element.insertAdjacentHTML('beforeend', '<form slot="actions"><button>Salir</button></form>');
      const goTo = async (target: Element | null) => {
        target?.dispatchEvent(new Event(type, { bubbles: true, composed: true }));
        await settle(element);
      };
      await click(element, button(element));
      for (const inside of [button(element), part(element, 'text-size-larger'), element.querySelector('form button')]) {
        expect(inside).not.toBeNull();
        await goTo(inside);
        expect(isOpen(element)).toEqual(['true', false]);
      }
      await goTo(part(element, 'cover-main') ?? part(element, 'page') ?? part(element, 'search-field'));
      expect(isOpen(element)).toEqual(['false', true]);
    });

    it('folds with Escape, and gives the focus back to its button', async () => {
      const element = await academy();
      await click(element, button(element));
      part(element, 'text-size-larger')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, composed: true }));
      await settle(element);
      expect([...isOpen(element), shadow(element).activeElement === button(element)]).toEqual(['false', true, true]);
    });
  });

  describe('over a lesson', () => {
    const button = (element: Element) => part(element, 'steps-button');
    const sheet = (element: Element) => part(element, 'steps-sheet');

    it('opens the steps of the course and the size of the text, over what is read', async () => {
      const element = await lesson();
      expect([text(button(element)), button(element)?.getAttribute('aria-expanded'), sheet(element)]).toEqual(['Pasos', 'false', null]);
      await click(element, button(element));
      expect([button(element)?.getAttribute('aria-expanded'), button(element)?.getAttribute('aria-controls')]).toEqual(['true', sheet(element)?.id]);
      const rows = [...(sheet(element)?.querySelectorAll('[part~="content-step"]') ?? [])].map(text);
      expect(rows.map((row) => row.match(/Artículo \d|Examen/)?.[0])).toEqual(['Artículo 1', 'Artículo 2', 'Artículo 3', 'Examen']);
      expect(sheet(element)?.querySelector('[part="text-size"]')).not.toBeNull();
      await click(element, button(element));
      expect(sheet(element)).toBeNull();
    });

    it('closes with the step that is chosen', async () => {
      const element = await lesson();
      await click(element, button(element));
      await click(element, [...(sheet(element)?.querySelectorAll<HTMLElement>('[part~="content-step"]') ?? [])][2]);
      await settle(element);
      expect([element.articleId, sheet(element)]).toEqual([articleId(3), null]);
    });

    it('closes with Escape, which gives the focus back to its button', async () => {
      const element = await lesson();
      await click(element, button(element));
      const away = vi.fn();
      document.body.addEventListener('keydown', away);
      sheet(element)?.querySelector('button')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, composed: true }));
      await settle(element);
      expect([sheet(element), focused(element), away.mock.calls.length]).toEqual([null, button(element), 0]);
      document.body.removeEventListener('keydown', away);
    });

    it('closes when the focus goes on to what is under it, and stays while it moves inside', async () => {
      const element = await lesson();
      await click(element, button(element));
      const leave = async (to: Element | null) => {
        button(element)?.dispatchEvent(new FocusEvent('focusout', { bubbles: true, composed: true, relatedTarget: to }));
        await settle(element);
        return sheet(element) !== null;
      };
      expect([await leave(sheet(element)?.querySelector('button') ?? null), await leave(null), await leave(part(element, 'complete'))]).toEqual([true, true, false]);
    });

    it('is not over an article outside a course, nor inside a product', async () => {
      expect(button(await lesson(2, {}))).toBeNull();
    });
  });

  describe('who sees what is completed', () => {
    const over = (element: Element) => text(part(element, 'complete-note-over'));

    it('is said over the article too, where the foot has no room for it, before anybody completes it', async () => {
      const element = await lesson();
      const [note, foot] = [part(element, 'complete-note-over'), part(element, 'complete-note')];
      expect([over(element), text(foot)]).toEqual(Array(2).fill('El equipo del producto y tu empresa pueden ver qué completaste.'));
      expect(part(element, 'complete')?.getAttribute('aria-describedby')).toBe(foot?.id);
      expect((note as Element).compareDocumentPosition(part(element, 'complete') as Element) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
    });

    it('is not said over one that is completed, nor inside a product', async () => {
      expect(part(await lesson(2, {}), 'complete-note-over')).toBeNull();
      const element = await academy();
      await click(element, part(element, 'cover-course'));
      await click(element, parts(element, 'content-step')[0] ?? parts(element, 'article-button')[0]);
      await settle(element);
      expect([element.articleId, part(element, 'complete-note-over')]).toEqual([articleId(1), null]);
    });
  });
});
