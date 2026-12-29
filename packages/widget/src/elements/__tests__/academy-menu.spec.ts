import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '../academy.js';
import type { TasukeAcademy } from '../academy.js';
import { click, focused, mount, part, parts, respond, settle, shadow, stubApi, text } from './support.js';
import type { StubbedCall } from './support.js';

const id = (last: string) => `0198f0c1-7b2e-7c3a-9d41-5a6e2f8b${last}`;
const [KEY, ACCESS, COURSE] = [id('1e01'), id('2a01'), id('3a01')];
const offered = { id: KEY, title: 'Cambiar la clave', summary: 'Los pasos para cambiarla.', language: 'es', minutes: 2, completion: null };
const course = { id: COURSE, title: 'Primeros pasos', description: 'Lo del primer día.', audience: null, minutes: 6, articleCount: 3, completedCount: 0, finishedAt: null, exam: null, givesCertificate: false };
const home = (overrides: object = {}) => ({
  name: 'Academia Obralia',
  courses: [course, { ...course, id: id('3a02') }],
  current: null,
  sections: [
    { id: ACCESS, label: 'Acceso', articleCount: 7 },
    { id: 'other', label: null, articleCount: 1 },
  ],
  learningPaths: [],
  certificateCount: 2,
  companyProgress: true,
  ...overrides,
});
const section = (sectionId: string, label: string | null) => ({ id: sectionId, label, articles: [offered], topics: [] });

/** ADR-0170 §8: the menu of the academy, which stays while the customer goes from a page to another. */
describe('<tasuke-academy>: its menu', () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldAdvanceTime: true }));
  afterEach(() => {
    document.body.replaceChildren();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  const academy = async (overrides: Parameters<typeof stubApi>[0] = {}, attributes: Record<string, string> = {}) => {
    document.body.replaceChildren();
    const api = stubApi({
      'GET /v1/me/academy': respond.json(home()),
      [`GET /v1/me/academy/sections/${ACCESS}`]: respond.json(section(ACCESS, 'Acceso')),
      'GET /v1/me/academy/sections/other': respond.json(section('other', null)),
      'GET /v1/me/certificates': respond.json({ items: [] }),
      'GET /v1/me/company-progress/people': respond.json({ total: 0, items: [], nextCursor: null }),
      'POST /v1/me/article-search': respond.json({ items: [{ ...offered, excerpt: [{ text: 'Los pasos para cambiarla.', found: false }] }] }),
      ...overrides,
    });
    const element = await mount<TasukeAcademy>('tasuke-academy', attributes);
    return { api, element };
  };
  const items = (element: Element) => parts(element, 'menu-item').map(text);
  const item = (element: Element, label: string) => parts(element, 'menu-item').find((button) => text(button).startsWith(label));
  const current = (element: Element) => parts(element, 'menu-item').filter((button) => button.hasAttribute('aria-current')).map((button) => [text(button), button.getAttribute('aria-current')]);
  const title = (element: Element) => text(shadow(element).querySelector('h2'));
  const asked = (calls: readonly StubbedCall[], of: string) => calls.filter(({ path }) => path === of).length;
  const field = (element: Element) => shadow(element).querySelector<HTMLInputElement>('input[type="search"]');
  const search = async (element: TasukeAcademy, words: string) => {
    const input = field(element);
    if (input === null) throw new Error('No search field');
    input.focus();
    input.value = words;
    input.dispatchEvent(new Event('input'));
    await vi.advanceTimersByTimeAsync(400);
    await settle(element);
  };
  /** As a browser does it: what is pressed has the focus. */
  const press = async (element: TasukeAcademy, target: HTMLElement | null | undefined) => {
    target?.focus();
    await click(element, target);
  };

  it('leads to every page of the academy, under its name, with how many each has', async () => {
    const { element } = await academy();
    expect(items(element)).toEqual(['Inicio', 'Cursos 2', 'Acceso 7', 'Otros artículos 1', 'Mis certificados 2', 'Avance de tu empresa']);
    const menu = part(element, 'menu');
    expect(menu?.tagName).toBe('NAV');
    expect(text(shadow(element).getElementById(menu?.getAttribute('aria-labelledby') ?? ''))).toBe('Academia Obralia');
    const topics = shadow(element).getElementById('menu-topics');
    expect([text(topics), topics?.closest('button')]).toEqual(['Temas', null]); // it names those under it, and leads nowhere
    expect(shadow(element).querySelector('ul[aria-labelledby="menu-topics"]')?.querySelectorAll('button')).toHaveLength(2);
  });

  it('is called «Academia» until the product names it, and speaks English when the page does', async () => {
    const { element } = await academy({ 'GET /v1/me/academy': respond.json(home({ name: null })) });
    expect(text(part(element, 'menu-name'))).toBe('Academia');
    const english = await academy({ 'GET /v1/me/academy': respond.json(home({ name: null })) }, { lang: 'en' });
    expect(text(part(english.element, 'menu-name'))).toBe('Academy');
    expect(items(english.element)).toEqual(['Home', 'Courses 2', 'Acceso 7', 'Other articles 1', 'My certificates 2', 'Your company’s progress']);
  });

  it('offers only what there is', async () => {
    const { element } = await academy({ 'GET /v1/me/academy': respond.json(home({ courses: [], certificateCount: 0, companyProgress: false })) });
    expect(items(element)).toEqual(['Inicio', 'Acceso 7', 'Otros artículos 1']);
    const courses = await academy({ 'GET /v1/me/academy': respond.json(home({ sections: [], learningPaths: [], certificateCount: 0, companyProgress: false })) });
    expect(items(courses.element)).toEqual(['Inicio', 'Cursos 2']);
    expect(shadow(courses.element).getElementById('menu-topics')).toBeNull();
  });

  it('says at its foot who sees what is opened (§10)', async () => {
    const { element } = await academy();
    expect(text(part(element, 'menu')?.querySelector('[part~="note"]'))).toBe('El equipo de soporte puede ver qué artículos abres y si te sirvieron.');
  });

  it('is not there when there is nothing to go through, but for the certificates somebody has', async () => {
    const { element } = await academy({ 'GET /v1/me/academy': respond.json(home({ courses: [], sections: [], learningPaths: [], certificateCount: 0 })) });
    expect([title(element), part(element, 'menu'), part(element, 'menu-bar'), field(element)]).toEqual(['Academia Obralia', null, null, null]);
    expect(text(part(element, 'state'))).toBe('Todavía no hay artículos Cuando publiquemos alguno, lo encontrarás aquí.');
    const earned = await academy({ 'GET /v1/me/academy': respond.json(home({ courses: [], sections: [] })) });
    expect(items(earned.element)).toEqual(['Inicio', 'Mis certificados 2']); // nobody follows what is no longer there
    expect([title(earned.element), field(earned.element)]).toEqual(['Inicio', null]);
    expect(text(part(earned.element, 'state'))).toContain('Todavía no hay artículos');
  });

  it('goes from a page to another, marks the one on screen and moves the focus to its title', async () => {
    const { api, element } = await academy();
    expect(current(element)).toEqual([['Inicio', 'page']]);
    for (const [label, name] of [
      ['Acceso', 'Acceso'],
      ['Otros artículos', 'Otros artículos'],
      ['Cursos', 'Cursos'],
      ['Mis certificados', 'Mis certificados'],
      ['Avance de tu empresa', 'Avance de tu empresa'],
      ['Inicio', '¿Qué necesitas resolver?'],
    ] as const) {
      await press(element, item(element, label));
      expect(title(element)).toBe(name);
      expect(focused(element)).toBe(shadow(element).querySelector('h2'));
      expect(current(element).map(([button]) => button)).toEqual([expect.stringMatching(`^${label}`)]);
    }
    expect(asked(api.calls, '/v1/me/academy')).toBe(1); // nothing of the academy is read again
    expect(part(element, 'back')).toBeNull();
  });

  it('reads a page again only when it is another one', async () => {
    const { api, element } = await academy();
    await press(element, item(element, 'Acceso'));
    await press(element, item(element, 'Acceso'));
    expect(focused(element)).toBe(shadow(element).querySelector('h2'));
    expect(asked(api.calls, `/v1/me/academy/sections/${ACCESS}`)).toBe(1);
  });

  it('marks no page while what a search found has its place, and drops the words on going to one', async () => {
    const { element } = await academy();
    await press(element, item(element, 'Acceso'));
    await search(element, 'clave');
    expect([title(element), current(element)]).toEqual(['1 artículo con «clave»', []]);
    await press(element, item(element, 'Acceso'));
    expect([title(element), field(element)?.value]).toEqual(['Acceso', '']);
    expect(focused(element)).toBe(shadow(element).querySelector('h2'));
  });

  describe('on a phone', () => {
    const button = (element: Element) => part(element, 'menu-button');
    const isOpen = (element: Element) => [button(element)?.getAttribute('aria-expanded'), part(element, 'menu')?.classList.contains('open')];

    it('folds into a button that says where the customer is', async () => {
      const { element } = await academy();
      expect(text(button(element))).toBe('Menú: Inicio');
      expect(button(element)?.getAttribute('aria-controls')).toBe(part(element, 'menu')?.id);
      expect(isOpen(element)).toEqual(['false', false]);
      await press(element, button(element));
      expect(isOpen(element)).toEqual(['true', true]);
      await press(element, item(element, 'Acceso'));
      expect([text(button(element)), ...isOpen(element)]).toEqual(['Menú: Acceso', 'false', false]);
      expect(focused(element)).toBe(shadow(element).querySelector('h2'));
      await search(element, 'clave');
      expect(text(button(element))).toBe('Menú');
    });

    it('leaves the focus on the title also when they stay where they were', async () => {
      const { element } = await academy();
      await press(element, button(element));
      await press(element, item(element, 'Inicio'));
      expect(isOpen(element)).toEqual(['false', false]);
      expect(focused(element)).toBe(shadow(element).querySelector('h2'));
    });

    it('folds with the same button and with Escape, which gives it the focus back', async () => {
      const { element } = await academy();
      await press(element, button(element));
      await press(element, button(element));
      expect(isOpen(element)).toEqual(['false', false]);
      await press(element, button(element));
      item(element, 'Acceso')?.focus();
      const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, composed: true });
      const outside = vi.fn();
      document.addEventListener('keydown', outside, { once: true });
      item(element, 'Acceso')?.dispatchEvent(escape);
      await settle(element);
      expect(isOpen(element)).toEqual(['false', false]);
      expect(focused(element)).toBe(button(element));
      expect(outside).not.toHaveBeenCalled(); // a dialog of the page around it stays
      document.removeEventListener('keydown', outside);
    });

    it('has the search behind a button, which gives the focus to the field and, pressed again, forgets the words', async () => {
      const { element } = await academy();
      const open = part(element, 'search-button');
      const isShown = () => [open?.getAttribute('aria-expanded'), part(element, 'search')?.classList.contains('open')];
      expect([open?.getAttribute('aria-label'), open?.getAttribute('aria-controls')]).toEqual(['Buscar en la academia', part(element, 'search')?.id]);
      expect(isShown()).toEqual(['false', false]);
      await press(element, button(element));
      await press(element, open);
      expect(isShown()).toEqual(['true', true]);
      expect(isOpen(element)).toEqual(['false', false]);
      expect(focused(element)).toBe(field(element));
      await search(element, 'clave');
      await press(element, open);
      expect(isShown()).toEqual(['false', false]);
      expect([title(element), field(element)?.value]).toEqual(['¿Qué necesitas resolver?', '']);
      expect(focused(element)).toBe(open);
    });

    it('has it in every page, also in those that show no field on a wide one', async () => {
      const { element } = await academy();
      const aside = () => part(element, 'search')?.classList.contains('aside');
      expect(aside()).toBe(false);
      for (const label of ['Mis certificados', 'Avance de tu empresa']) {
        await press(element, item(element, label));
        expect([aside(), part(element, 'search-button') === null]).toEqual([true, false]);
      }
    });
  });
});
