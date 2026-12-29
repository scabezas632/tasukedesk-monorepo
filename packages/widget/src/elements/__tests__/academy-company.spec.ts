import { afterEach, describe, expect, it, vi } from 'vitest';
import { TASU_ART } from '../../brand/tasu-art.js';
import '../academy.js';
import type { TasukeAcademy } from '../academy.js';
import { click, focused, held, mount, never, part, parts, recordEvents, respond, settle, shadow, stubApi, text } from './support.js';
import type { StubbedCall } from './support.js';

const id = (last: string) => `0198f0c1-7b2e-7c3a-9d41-5a6e2f8b${last}`;
const [ANA, BRUNO, CARLA, DANTE, KEY, INVITE, COURSE] = [id('9a01'), id('9a02'), id('9a03'), id('9a04'), id('1e01'), id('1e02'), id('3a01')];
/** Noon in Santiago, so it is the same day wherever the tests run. */
const [DAY, BEFORE] = ['2027-01-03T15:00:00.000Z', '2026-12-30T15:00:00.000Z'];
const article = { id: KEY, title: 'Cambiar la clave', summary: 'Los pasos para cambiarla.', language: 'es', completion: null };
const section = { id: id('2a01'), label: 'Acceso', articleCount: 1 };
const home = (overrides: object = {}) => ({ name: 'Academia Obralia', courses: [], current: null, sections: [section], learningPaths: [], certificateCount: 0, companyProgress: true, ...overrides });

const ana = { id: ANA, name: 'Ana Pérez' as string | null, learningPathCount: 0, courseCount: 1, articleCount: 4, examCount: 2, lastAt: DAY };
const bruno = { ...ana, id: BRUNO, name: 'Bruno Soto', courseCount: 0, articleCount: 1, examCount: 0, lastAt: BEFORE };
const people = (items: readonly object[], overrides: object = {}) => ({ total: items.length, items, nextCursor: null, ...overrides });
const walked = { id: COURSE, title: 'Primeros pasos', completedAt: DAY as string | null, passedAt: null as string | null };
const read = { ...walked, id: KEY, title: 'Cambiar la clave' };
const everything = (overrides: object = {}) => ({ id: ANA, name: 'Ana Pérez', learningPaths: [], courses: [walked], articles: [{ ...read, passedAt: DAY }, { ...read, id: INVITE, title: 'Invitar a alguien', completedAt: BEFORE }], ...overrides });

const start = { kind: 'COURSE', id: COURSE, title: 'Primeros pasos', completedCount: 3, passedCount: 2, lastAt: DAY };
const change = { kind: 'ARTICLE', id: KEY, title: 'Cambiar la clave', completedCount: 1, passedCount: 0, lastAt: BEFORE };
const subjects = (...items: readonly object[]) => ({ items });
const anaDid = { id: ANA, name: 'Ana Pérez' as string | null, completedAt: DAY as string | null, passedAt: DAY as string | null };
const whoDid = (overrides: object = {}) => ({ ...start, items: [anaDid, { ...anaDid, id: BRUNO, name: 'Bruno Soto', completedAt: BEFORE, passedAt: null }], nextCursor: null, ...overrides });

const PEOPLE = '/v1/me/company-progress/people';
const LIST = `GET ${PEOPLE}`;
const PERSON = `GET ${PEOPLE}/${ANA}`;
const SUBJECTS = '/v1/me/company-progress/subjects';
const DONE = `GET ${SUBJECTS}`;
const SUBJECT = `GET ${SUBJECTS}/${COURSE}`;

/** ADR-0170 §10: what whoever follows the training of their company sees of its people, inside the academy. */
describe('<tasuke-academy>: the progress of the company', () => {
  afterEach(() => {
    document.body.replaceChildren();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  const asked = (calls: readonly StubbedCall[], of: string) => calls.filter(({ method, path }) => method === 'GET' && path.startsWith(of)).map(({ path }) => path);
  const title = (element: Element) => text(shadow(element).querySelector('h2'));
  const stateOf = (element: Element) => [text(shadow(element).querySelector('.state-title')), text(shadow(element).querySelector('.state-text')), shadow(element).querySelector('.state-error button') !== null];
  const academy = async (overrides: Parameters<typeof stubApi>[0] = {}, attributes: Record<string, string> = {}) => {
    document.body.replaceChildren();
    const api = stubApi({
      'GET /v1/me/academy': respond.json(home()),
      [LIST]: respond.json(people([ana, bruno])),
      [PERSON]: respond.json(everything()),
      [DONE]: respond.json(subjects(start, change)),
      [SUBJECT]: respond.json(whoDid()),
      ...overrides,
    });
    const element = await mount<TasukeAcademy>('tasuke-academy', attributes);
    return { api, element };
  };
  /** With «Avance de tu empresa» open. */
  const following = async (overrides: Parameters<typeof stubApi>[0] = {}, attributes: Record<string, string> = {}) => {
    const mounted = await academy(overrides, attributes);
    await click(mounted.element, part(mounted.element, 'company-progress'));
    return mounted;
  };
  /** With what Ana did open from there. */
  const seeing = async (overrides: Parameters<typeof stubApi>[0] = {}, attributes: Record<string, string> = {}) => {
    const mounted = await following(overrides, attributes);
    await click(mounted.element, part(mounted.element, 'person-button'));
    return mounted;
  };
  /** With the same by course and by article. */
  const bySubject = async (overrides: Parameters<typeof stubApi>[0] = {}, attributes: Record<string, string> = {}) => {
    const mounted = await following(overrides, attributes);
    await press(mounted.element, parts(mounted.element, 'company-way')[1]);
    return mounted;
  };
  /** With who did the first of them. */
  const seeingWho = async (overrides: Parameters<typeof stubApi>[0] = {}, attributes: Record<string, string> = {}) => {
    const mounted = await bySubject(overrides, attributes);
    await press(mounted.element, part(mounted.element, 'subject-button'));
    return mounted;
  };
  /** As a browser does it: what is pressed has the focus. */
  const press = async (element: TasukeAcademy, target: HTMLElement | null | undefined) => {
    target?.focus();
    await click(element, target);
  };
  /** Both fit side by side: what the layout says in a wide academy, which happy-dom cannot work out. */
  const wide = () => {
    const real = window.getComputedStyle.bind(window);
    vi.spyOn(window, 'getComputedStyle').mockImplementation((element, pseudo) => (element.matches('.company-panes') ? ({ getPropertyValue: () => '1' } as unknown as CSSStyleDeclaration) : real(element, pseudo)));
  };
  const detail = (element: Element) => part(element, 'company-detail');
  const opened = (element: Element) => text(detail(element)?.querySelector('h3'));
  const expanded = (element: Element, of = 'person-button') => parts(element, of).map((row) => row.getAttribute('aria-expanded'));
  /** What is heard of a row of a table, cell by cell. */
  const heard = (row: Element) =>
    [...row.querySelectorAll('td')].map((cell) => {
      const copy = cell.cloneNode(true) as Element;
      for (const hidden of copy.querySelectorAll('[aria-hidden="true"]')) hidden.remove();
      return text(copy);
    });
  const table = (element: Element, of: string) => [[...(part(element, of)?.querySelectorAll('th') ?? [])].map(text), ...[...(part(element, of)?.querySelectorAll('[part~="accomplishment"]') ?? [])].map(heard)];
  const names = (element: Element) => parts(element, 'person-button').map((row) => text(row.querySelector('.article-title')));
  const titles = (element: Element) => parts(element, 'subject-button').map((row) => text(row.querySelector('.article-title')));
  const ways = (element: Element) => parts(element, 'company-way').map((way) => [text(way), way.getAttribute('aria-pressed')]);

  describe('«Avance de tu empresa»', () => {
    it('is offered to whoever the API says that follows it, while there is something to read', async () => {
      const { api, element } = await academy();
      expect(text(part(element, 'company-progress'))).toBe('Avance de tu empresa');
      expect(asked(api.calls, PEOPLE)).toEqual([]);
      const others = await academy({ 'GET /v1/me/academy': respond.json(home({ companyProgress: false })) });
      expect(part(others.element, 'company-progress')).toBeNull();
      const empty = await academy({ 'GET /v1/me/academy': respond.json(home({ sections: [], learningPaths: [], certificateCount: 1 })) });
      expect([part(empty.element, 'company-progress'), text(part(empty.element, 'my-certificates'))]).toEqual([null, 'Mis certificados 1']);
    });

    it('opens in place of the home, with what each did and the day of the last thing, and nothing to search in', async () => {
      const { api, element } = await following();
      expect([focused(element)?.tagName, text(focused(element))]).toEqual(['H2', 'Avance de tu empresa']);
      expect(asked(api.calls, PEOPLE)).toEqual([`${PEOPLE}?limit=100`]);
      expect(parts(element, 'person-button').map(text)).toEqual(['Ana Pérez 3 ene 2027 Último avance: 3 ene 2027 1 curso, 4 artículos, 2 exámenes', 'Bruno Soto 30 dic 2026 Último avance: 30 dic 2026 1 artículo']);
      expect(part(element, 'company-progress')?.getAttribute('aria-current')).toBe('page');
      expect(part(element, 'search')?.classList.contains('aside')).toBe(true);
    });

    it('says where they are, for the width that has no menu, and «Academia» is the way out', async () => {
      const { element } = await following();
      expect(text(part(element, 'crumbs'))).toBe('Academia Avance de tu empresa');
      await click(element, part(element, 'back'));
      expect([title(element), part(element, 'company-people')]).toEqual(['¿Qué necesitas resolver?', null]);
    });

    it('says how many they are, and that who did nothing is not among them', async () => {
      const { element } = await following({ [LIST]: respond.json(people([ana, bruno], { total: 240 })) });
      expect(text(part(element, 'company-note'))).toBe('240 personas completaron o aprobaron algo. Quien todavía no lo hizo no aparece aquí.');
      const one = await following({ [LIST]: respond.json(people([ana])) });
      expect(text(part(one.element, 'company-note'))).toBe('1 persona completó o aprobó algo. Quien todavía no lo hizo no aparece aquí.');
    });

    it('says of each only what there is, and that a name is not known', async () => {
      const rows = [{ ...ana, name: null, courseCount: 2, articleCount: 0, examCount: 1 }, { ...ana, courseCount: 0, articleCount: 0, examCount: 3 }];
      const { element } = await following({ [LIST]: respond.json(people(rows)) });
      expect(parts(element, 'person-button').map((row) => [text(row.querySelector('.article-title')), text(row.querySelector('.row-what'))])).toEqual([['Persona sin nombre', '2 cursos, 1 examen'], ['Ana Pérez', '3 exámenes']]);
    });

    it('is named while it loads, and says that nobody did anything, that it could not be read, or that it is no longer shown', async () => {
      const loading = await following({ [LIST]: never });
      expect([title(loading.element), part(loading.element, 'skeleton') === null]).toEqual(['Avance de tu empresa', false]);
      const none = await following({ [LIST]: respond.json(people([])) });
      expect(stateOf(none.element)).toEqual(['Nadie completó nada todavía', 'Cuando alguien de tu empresa complete o apruebe algo, lo encontrarás aquí.', false]);
      expect(part(none.element, 'tasu')?.getAttribute('src')).toBe(TASU_ART.searching); // the usual one of an empty list celebrates
      const gone = await following({ [LIST]: respond.problem(403, 'COMPANY_PROGRESS_NOT_ALLOWED') });
      expect(stateOf(gone.element)).toEqual(['No pudimos completar esto', 'El avance de tu empresa ya no está disponible.', false]);
      const { element } = await following({ [LIST]: [respond.problem(500, 'INTERNAL'), respond.json(people([bruno]))] });
      await click(element, shadow(element).querySelector<HTMLElement>('.state-error button'));
      expect(names(element)).toEqual(['Bruno Soto']);
    });
  });

  describe('when they are more than a page', () => {
    const [carla, dante] = [{ ...ana, id: CARLA, name: 'Carla Díaz' }, { ...ana, id: DANTE, name: 'Dante Ríos' }];
    const NEXT = `${LIST}?limit=100&cursor=c1`;
    const paged = (next: Parameters<typeof stubApi>[0][string]) => following({ [LIST]: respond.json(people([ana, bruno], { total: 4, nextCursor: 'c1' })), [NEXT]: next });
    const more = (element: TasukeAcademy) => press(element, part(element, 'more-people'));

    it('the next ones go under them, each shown once, and the focus goes on from there', async () => {
      const { api, element } = await paged(respond.json(people([bruno, carla], { total: 4, nextCursor: 'c2' })));
      expect(text(part(element, 'more-people'))).toBe('Ver más personas');
      await more(element);
      expect(names(element)).toEqual(['Ana Pérez', 'Bruno Soto', 'Carla Díaz']);
      expect(focused(element)).toBe(part(element, 'more-people'));
      vi.unstubAllGlobals();
      stubApi({ [LIST]: respond.json(people([dante], { total: 4 })) });
      await more(element);
      expect(names(element)).toEqual(['Ana Pérez', 'Bruno Soto', 'Carla Díaz', 'Dante Ríos']);
      expect([part(element, 'more-people'), text(focused(element)?.querySelector('.article-title'))]).toEqual([null, 'Dante Ríos']);
      expect(asked(api.calls, PEOPLE)).toEqual([`${PEOPLE}?limit=100`, `${PEOPLE}?limit=100&cursor=c1`]);
    });

    it('the focus stays in the list when the last page brings nobody new', async () => {
      const { element } = await paged(respond.json(people([bruno], { total: 2 })));
      await more(element);
      expect([names(element), text(focused(element)?.querySelector('.article-title'))]).toEqual([['Ana Pérez', 'Bruno Soto'], 'Bruno Soto']);
    });

    it('are asked for once while they are on their way, and an answer that comes after leaving changes nothing', async () => {
      const { answer, waiting } = held();
      const { api, element } = await paged(answer);
      await more(element);
      expect([text(part(element, 'more-people')), part(element, 'more-people')?.getAttribute('aria-disabled')]).toEqual(['Cargando…', 'true']);
      await more(element);
      expect(asked(api.calls, PEOPLE)).toHaveLength(2);
      await click(element, part(element, 'menu-item')); // «Inicio»
      waiting[0]?.(respond.json(people([carla], { total: 4 })));
      await settle(element);
      expect(part(element, 'company-people')).toBeNull();
      await click(element, part(element, 'company-progress'));
      expect(names(element)).toEqual(['Ana Pérez', 'Bruno Soto']);
    });

    it('are for nobody once the customer sees the rest by course and by article', async () => {
      const { answer, waiting } = held();
      const { element } = await paged(answer);
      await more(element);
      await press(element, parts(element, 'company-way')[1]);
      waiting[0]?.(respond.json(people([carla], { total: 3 })));
      await settle(element);
      expect([names(element), titles(element)]).toEqual([[], ['Primeros pasos', 'Cambiar la clave']]);
      await press(element, parts(element, 'company-way')[0]);
      expect(names(element)).toEqual(['Ana Pérez', 'Bruno Soto']);
    });

    it('come under the list while a person is open, who stays open', async () => {
      const { answer, waiting } = held();
      const { element } = await paged(answer);
      await more(element);
      await press(element, part(element, 'person-button'));
      waiting[0]?.(respond.json(people([carla], { total: 3 })));
      await settle(element);
      expect([opened(element), names(element), focused(element) === part(element, 'person-button')]).toEqual(['Ana Pérez', ['Ana Pérez', 'Bruno Soto', 'Carla Díaz'], true]);
    });

    it('take away those there are when the progress is no longer shown', async () => {
      const { element } = await paged(respond.problem(403, 'COMPANY_PROGRESS_NOT_ALLOWED'));
      await more(element);
      expect(stateOf(element)).toEqual(['No pudimos completar esto', 'El avance de tu empresa ya no está disponible.', false]);
      expect([names(element), part(element, 'more-people'), text(focused(element))]).toEqual([[], null, 'Avance de tu empresa']);
    });

    it('say why they could not be read, leave those there are and are asked for again', async () => {
      const { element } = await paged([respond.problem(500, 'INTERNAL'), respond.json(people([carla], { total: 3 }))]);
      await more(element);
      expect([names(element), part(element, 'more-error')?.getAttribute('role'), text(part(element, 'more-error')) === '']).toEqual([['Ana Pérez', 'Bruno Soto'], 'alert', false]);
      await more(element);
      expect([names(element), part(element, 'more-error')]).toEqual([['Ana Pérez', 'Bruno Soto', 'Carla Díaz'], null]);
    });
  });

  describe('one of them', () => {
    it('unfolds in its row, which says so and keeps the focus, with a table per kind of what they completed and passed, and when', async () => {
      const { api, element } = await following();
      expect([expanded(element), detail(element)]).toEqual([['false', 'false'], null]);
      const [row] = parts(element, 'person-button');
      await press(element, row);
      expect(asked(api.calls, `${PEOPLE}/`)).toEqual([`${PEOPLE}/${ANA}`]);
      expect([expanded(element), focused(element) === row, row?.getAttribute('aria-controls')]).toEqual([['true', 'false'], true, detail(element)?.id]);
      // Read right after its row: it is in the same item of the list.
      expect(row?.nextElementSibling).toBe(detail(element));
      expect([detail(element)?.tagName, detail(element)?.getAttribute('aria-labelledby'), opened(element)]).toEqual(['SECTION', detail(element)?.querySelector('h3')?.id, 'Ana Pérez']);
      expect(table(element, 'person-courses')).toEqual([['Cursos', 'Completado', 'Examen aprobado'], ['Primeros pasos', '3 ene 2027', 'Sin fecha']]);
      expect(table(element, 'person-articles')).toEqual([['Artículos', 'Completado', 'Examen aprobado'], ['Cambiar la clave', '3 ene 2027', '3 ene 2027'], ['Invitar a alguien', '30 dic 2026', 'Sin fecha']]);
      expect(detail(element)?.querySelectorAll('button, a, input')).toHaveLength(0);
    });

    it('says the label of the exam of a phone only to the eye, since the column says it', async () => {
      const { element } = await seeing();
      const label = [...(part(element, 'person-articles')?.querySelectorAll('[aria-hidden="true"]') ?? [])].map(text);
      expect(label).toContain('Examen aprobado el 3 ene 2027');
    });

    it('says only what there is: an exam that was passed of something not completed, and no table without anything', async () => {
      const { element } = await seeing({ [PERSON]: respond.json(everything({ courses: [{ ...walked, completedAt: null, passedAt: BEFORE }], articles: [] })) });
      expect(table(element, 'person-courses')[1]).toEqual(['Primeros pasos', 'Sin fecha', '30 dic 2026']);
      expect(part(element, 'person-articles')).toBeNull();
    });

    it('closes when its row is pressed again on a phone, and stays where both fit', async () => {
      const narrow = await seeing();
      await press(narrow.element, part(narrow.element, 'person-button'));
      expect([expanded(narrow.element), detail(narrow.element)]).toEqual([['false', 'false'], null]);
      wide();
      const beside = await following();
      await press(beside.element, part(beside.element, 'person-button'));
      expect([expanded(beside.element), opened(beside.element)]).toEqual([['true', 'false'], 'Ana Pérez']);
    });

    it('takes the place of the one that was open, without asking for the list again', async () => {
      const { api, element } = await seeing({ [`GET ${PEOPLE}/${BRUNO}`]: respond.json(everything({ id: BRUNO, name: 'Bruno Soto' })) });
      await press(element, parts(element, 'person-button')[1]);
      expect([expanded(element), opened(element), asked(api.calls, `${PEOPLE}?`).length]).toEqual([['false', 'true'], 'Bruno Soto', 1]);
    });

    it('shows the first six things on a phone, and all with «Ver los otros», which goes on from the seventh', async () => {
      const many = (count: number) => Array.from({ length: count }, (_, at) => ({ ...read, id: `${KEY}-${String(at)}`, title: `Artículo ${String(at + 1)}` }));
      const extra = (element: Element) => [...(detail(element)?.querySelectorAll('[part~="accomplishment"].extra') ?? [])].map((row) => heard(row)[0]);
      const { element } = await seeing({ [PERSON]: respond.json(everything({ articles: many(8) })) });
      expect(extra(element)).toEqual(['Artículo 6', 'Artículo 7', 'Artículo 8']);
      expect(text(part(element, 'show-others'))).toBe('Ver los otros 3');
      await press(element, part(element, 'show-others'));
      expect([extra(element), part(element, 'show-others'), heard(focused(element) as Element)[0]]).toEqual([[], null, 'Artículo 6']);
    });

    it('never hides only one', async () => {
      const { element } = await seeing({ [PERSON]: respond.json(everything({ articles: Array.from({ length: 6 }, (_, at) => ({ ...read, id: `${KEY}-${String(at)}` })) })) });
      expect([part(element, 'show-others'), detail(element)?.querySelectorAll('.extra').length]).toEqual([null, 0]);
    });

    it('is named while it loads, also without a name, and has the name of now once it is read', async () => {
      const loading = await seeing({ [PERSON]: never });
      expect([opened(loading.element), detail(loading.element)?.querySelector('[part~="skeleton"]') === null]).toEqual(['Ana Pérez', false]);
      const nameless = await seeing({ [LIST]: respond.json(people([{ ...ana, name: null }])), [PERSON]: never });
      expect(opened(nameless.element)).toBe('Persona sin nombre');
      const renamed = await seeing({ [PERSON]: respond.json(everything({ name: 'Ana Pérez Soto' })) });
      expect(opened(renamed.element)).toBe('Ana Pérez Soto');
    });

    it('says in its place that they are no longer there or could not be read', async () => {
      const gone = await seeing({ [PERSON]: respond.problem(404, 'COMPANY_PERSON_NOT_FOUND') });
      expect([stateOf(gone.element)[1], detail(gone.element)?.querySelector('.state-error') === null, names(gone.element).length]).toEqual(['Esta persona ya no aparece en el avance de tu empresa.', false, 2]);
      const { element } = await seeing({ [PERSON]: [respond.problem(500, 'INTERNAL'), respond.json(everything())] });
      await press(element, shadow(element).querySelector<HTMLElement>('.state-error button'));
      expect([table(element, 'person-courses').length, focused(element) === part(element, 'person-button')]).toEqual([2, true]);
    });

    it.each([
      ['on a phone, closing it', (element: TasukeAcademy) => press(element, part(element, 'person-button')), 'Avance de tu empresa'],
      ['pressing another', (element: TasukeAcademy) => press(element, parts(element, 'person-button')[1]), 'Bruno Soto'],
    ])('has the list read again when it is no longer there and its row is left: %s', async (_, leave, focus) => {
      const { element } = await seeing({
        [LIST]: [respond.json(people([ana, bruno])), respond.json(people([bruno]))],
        [PERSON]: respond.problem(404, 'COMPANY_PERSON_NOT_FOUND'),
        [`GET ${PEOPLE}/${BRUNO}`]: respond.json(everything({ id: BRUNO, name: 'Bruno Soto' })),
      });
      await leave(element);
      expect(names(element)).toEqual(['Bruno Soto']);
      expect(text(focused(element)?.querySelector('.article-title') ?? focused(element))).toBe(focus);
    });

    it('leaves the message in the page when the progress is no longer shown', async () => {
      const { element } = await seeing({ [PERSON]: respond.problem(403, 'COMPANY_PROGRESS_NOT_ALLOWED') });
      expect([stateOf(element)[1], names(element), detail(element), text(focused(element))]).toEqual(['El avance de tu empresa ya no está disponible.', [], null, 'Avance de tu empresa']);
    });

    it('is not opened by an answer that comes after another row was opened', async () => {
      const { answer, waiting } = held();
      const { element } = await seeing({ [PERSON]: answer, [`GET ${PEOPLE}/${BRUNO}`]: respond.json(everything({ id: BRUNO, name: 'Bruno Soto' })) });
      await press(element, parts(element, 'person-button')[1]);
      waiting[0]?.(respond.json(everything()));
      await settle(element);
      expect([opened(element), expanded(element)]).toEqual(['Bruno Soto', ['false', 'true']]);
    });
  });

  describe('where the list and the detail fit side by side', () => {
    it('opens the first row once the list is read, without moving the focus', async () => {
      wide();
      const { element } = await following();
      expect([opened(element), expanded(element), text(focused(element)), part(element, 'company-hint')]).toEqual(['Ana Pérez', ['true', 'false'], 'Avance de tu empresa', null]);
    });

    it('asks the layout, so nothing opens by itself on a phone, where nothing tells them to choose', async () => {
      const { api, element } = await following();
      expect([detail(element), asked(api.calls, `${PEOPLE}/`)]).toEqual([null, []]);
      // The hint is for the width that has room for it: its styles hide it in the other.
      expect(text(part(element, 'company-hint'))).toBe('Elige de la lista para ver el detalle.');
    });

    it('does it again after the other way and after trying again, but never for the next page of people', async () => {
      wide();
      const { element } = await following({ [LIST]: [respond.problem(500, 'INTERNAL'), respond.json(people([ana, bruno]))] });
      await click(element, shadow(element).querySelector<HTMLElement>('.state-error button'));
      expect(opened(element)).toBe('Ana Pérez');
      await press(element, parts(element, 'company-way')[1]);
      expect([opened(element), expanded(element, 'subject-button'), focused(element) === parts(element, 'company-way')[1]]).toEqual(['Primeros pasos', ['true', 'false'], true]);
      const paged = await following({
        [LIST]: respond.json(people([ana], { total: 2, nextCursor: 'c1' })),
        [`${LIST}?limit=100&cursor=c1`]: respond.json(people([bruno], { total: 2 })),
      });
      await press(paged.element, parts(paged.element, 'person-button')[0]);
      await click(paged.element, part(paged.element, 'more-people'));
      expect([opened(paged.element), expanded(paged.element)]).toEqual(['Ana Pérez', ['true', 'false']]);
    });

    it('starts again after leaving the page', async () => {
      wide();
      const { element } = await following({ [`GET ${PEOPLE}/${BRUNO}`]: respond.json(everything({ id: BRUNO, name: 'Bruno Soto' })) });
      await press(element, parts(element, 'person-button')[1]);
      await press(element, part(element, 'menu-item')); // «Inicio»
      await press(element, part(element, 'company-progress'));
      expect(opened(element)).toBe('Ana Pérez');
    });
  });

  describe('the two ways to see it', () => {
    it('is by person until the customer asks for the other, which takes its place and leaves the focus where it is', async () => {
      const { api, element } = await following();
      const group = part(element, 'company-ways');
      expect([group?.getAttribute('role'), group?.getAttribute('aria-label')]).toEqual(['group', 'Ver el avance']);
      expect(ways(element)).toEqual([['Por persona', 'true'], ['Por curso y artículo', 'false']]);
      const [person, subject] = parts(element, 'company-way');
      await press(element, person); // it is that way already
      expect([asked(api.calls, PEOPLE).length, asked(api.calls, SUBJECTS)]).toEqual([1, []]);
      await press(element, subject);
      expect([ways(element), names(element), titles(element)]).toEqual([[['Por persona', 'false'], ['Por curso y artículo', 'true']], [], ['Primeros pasos', 'Cambiar la clave']]);
      expect([title(element), focused(element) === subject, asked(api.calls, SUBJECTS)]).toEqual(['Avance de tu empresa', true, [SUBJECTS]]);
      await press(element, person);
      expect([ways(element).map(([, pressed]) => pressed), names(element), titles(element), focused(element) === person]).toEqual([['true', 'false'], ['Ana Pérez', 'Bruno Soto'], [], true]);
    });

    it('stay there while either loads, says that there is nothing, or could not be read', async () => {
      for (const answer of [never, respond.json({ total: 0, items: [], nextCursor: null }), respond.problem(500, 'INTERNAL'), respond.problem(403, 'COMPANY_PROGRESS_NOT_ALLOWED')]) {
        const { element } = await bySubject({ [LIST]: answer, [DONE]: answer });
        expect([title(element), ways(element).map(([, pressed]) => pressed)]).toEqual(['Avance de tu empresa', ['false', 'true']]);
        await press(element, parts(element, 'company-way')[0]);
        expect([title(element), ways(element).map(([, pressed]) => pressed)]).toEqual(['Avance de tu empresa', ['true', 'false']]);
      }
    });

    it('start by person each time it is opened', async () => {
      const { element } = await bySubject();
      await press(element, part(element, 'menu-item')); // «Inicio»
      await press(element, part(element, 'company-progress'));
      expect([names(element), titles(element)]).toEqual([['Ana Pérez', 'Bruno Soto'], []]);
    });
  });

  describe('by course and by article', () => {
    it('says how many did each and the day of the last one, the courses first', async () => {
      const { element } = await bySubject();
      expect(text(part(element, 'company-note'))).toBe('Solo aparece lo que alguien de tu empresa completó o aprobó.');
      expect([...shadow(element).querySelectorAll('h3')].map(text)).toEqual(['Cursos', 'Artículos']);
      expect(parts(element, 'subject-button').map(text)).toEqual(['Primeros pasos 3 ene 2027 Completado por 3 personas · Examen aprobado por 2 personas', 'Cambiar la clave 30 dic 2026 Completado por 1 persona']);
      expect([part(element, 'done-courses')?.querySelectorAll('button').length, part(element, 'done-articles')?.querySelectorAll('button').length]).toEqual([1, 1]);
    });

    it('says of each only what there is, and no card without anything', async () => {
      const { element } = await bySubject({ [DONE]: respond.json(subjects({ ...start, completedCount: 0, passedCount: 1 })) });
      expect(parts(element, 'subject-button').map(text)).toEqual(['Primeros pasos 3 ene 2027 Examen aprobado por 1 persona']);
      expect(part(element, 'done-articles')).toBeNull();
    });

    it('says that nobody did anything, that it could not be read, or that it is no longer shown', async () => {
      const none = await bySubject({ [DONE]: respond.json(subjects()) });
      expect(stateOf(none.element)).toEqual(['Nadie completó nada todavía', 'Cuando alguien de tu empresa complete o apruebe algo, lo encontrarás aquí.', false]);
      expect(part(none.element, 'tasu')?.getAttribute('src')).toBe(TASU_ART.searching);
      const gone = await bySubject({ [DONE]: respond.problem(403, 'COMPANY_PROGRESS_NOT_ALLOWED') });
      expect(stateOf(gone.element)).toEqual(['No pudimos completar esto', 'El avance de tu empresa ya no está disponible.', false]);
      const { element } = await bySubject({ [DONE]: [respond.problem(500, 'INTERNAL'), respond.json(subjects(change))] });
      await click(element, shadow(element).querySelector<HTMLElement>('.state-error button'));
      expect(titles(element)).toEqual(['Cambiar la clave']);
    });
  });

  describe('who did one of them', () => {
    const who = (element: Element) => parts(element, 'accomplishment').map(heard);
    const named = (element: Element) => who(element).map(([name]) => name);

    it('unfolds in its row, with its people by name in a table', async () => {
      const { api, element } = await seeingWho();
      expect(asked(api.calls, `${SUBJECTS}/`)).toEqual([`${SUBJECTS}/${COURSE}?limit=100`]);
      expect([expanded(element, 'subject-button'), opened(element)]).toEqual([['true', 'false'], 'Primeros pasos']);
      expect(table(element, 'subject-people')).toEqual([['Personas', 'Completado', 'Examen aprobado'], ['Ana Pérez', '3 ene 2027', '3 ene 2027'], ['Bruno Soto', '30 dic 2026', 'Sin fecha']]);
      expect(detail(element)?.querySelectorAll('button, a, input')).toHaveLength(0);
    });

    it('says that a name is not known', async () => {
      const { element } = await bySubject({ [`GET ${SUBJECTS}/${KEY}`]: respond.json({ ...change, items: [{ ...anaDid, name: null, passedAt: null }], nextCursor: null }) });
      await press(element, parts(element, 'subject-button')[1]);
      expect(who(element)).toEqual([['Persona sin nombre', '3 ene 2027', 'Sin fecha']]);
    });

    it('is named while it loads, has the title of now once it is read, and says that it could not be', async () => {
      const loading = await seeingWho({ [SUBJECT]: never });
      expect([opened(loading.element), detail(loading.element)?.querySelector('[part~="skeleton"]') === null]).toEqual(['Primeros pasos', false]);
      const renamed = await seeingWho({ [SUBJECT]: respond.json(whoDid({ title: 'Tus primeros pasos' })) });
      expect(opened(renamed.element)).toBe('Tus primeros pasos');
      const { element } = await seeingWho({ [SUBJECT]: [respond.problem(500, 'INTERNAL'), respond.json(whoDid())] });
      await press(element, shadow(element).querySelector<HTMLElement>('.state-error button'));
      expect([who(element).length, focused(element) === part(element, 'subject-button')]).toEqual([2, true]);
    });

    it('has the list read again when it is no longer there and its row is left', async () => {
      const { element } = await seeingWho({ [DONE]: [respond.json(subjects(start, change)), respond.json(subjects(change))], [SUBJECT]: respond.problem(404, 'COMPANY_SUBJECT_NOT_FOUND') });
      expect(stateOf(element)[1]).toBe('Este contenido ya no aparece en el avance de tu empresa.');
      await press(element, part(element, 'subject-button'));
      expect([titles(element), text(focused(element))]).toEqual([['Cambiar la clave'], 'Avance de tu empresa']);
    });

    describe('when they are more than a page', () => {
      const [carla, dante] = [{ ...anaDid, id: CARLA, name: 'Carla Díaz', passedAt: null }, { ...anaDid, id: DANTE, name: 'Dante Ríos', passedAt: null }];
      const paged = (next: Parameters<typeof stubApi>[0][string]) => seeingWho({ [SUBJECT]: respond.json(whoDid({ nextCursor: 'c1' })), [`${SUBJECT}?limit=100&cursor=c1`]: next });
      const more = (element: TasukeAcademy) => press(element, part(element, 'more-people'));

      it('the next ones go under them, each shown once, and the focus goes on to the first of those who came', async () => {
        const { api, element } = await paged(respond.json(whoDid({ items: [{ ...anaDid, id: BRUNO, name: 'Bruno Soto' }, carla, dante] })));
        await more(element);
        expect([named(element), part(element, 'more-people')]).toEqual([['Ana Pérez', 'Bruno Soto', 'Carla Díaz', 'Dante Ríos'], null]);
        expect(focused(element)).toBe(parts(element, 'accomplishment')[2]);
        expect(asked(api.calls, `${SUBJECTS}/`)).toEqual([`${SUBJECTS}/${COURSE}?limit=100`, `${SUBJECTS}/${COURSE}?limit=100&cursor=c1`]);
      });

      it('are asked for once while they are on their way, and again when they could not be read', async () => {
        const { answer, waiting } = held();
        const { api, element } = await paged([answer, respond.json(whoDid({ items: [carla] }))]);
        await more(element);
        await more(element);
        expect([text(part(element, 'more-people')), asked(api.calls, `${SUBJECTS}/`).length]).toEqual(['Cargando…', 2]);
        waiting[0]?.(respond.problem(500, 'INTERNAL'));
        await settle(element);
        expect([named(element), part(element, 'more-error')?.getAttribute('role'), focused(element)]).toEqual([['Ana Pérez', 'Bruno Soto'], 'alert', part(element, 'more-people')]);
        await more(element);
        expect([named(element), part(element, 'more-error')]).toEqual([['Ana Pérez', 'Bruno Soto', 'Carla Díaz'], null]);
      });

      it('come under nothing else that was opened meanwhile', async () => {
        const { answer, waiting } = held();
        const { element } = await seeingWho({
          [SUBJECT]: respond.json(whoDid({ nextCursor: 'c1' })),
          [`${SUBJECT}?limit=100&cursor=c1`]: answer,
          [`GET ${SUBJECTS}/${KEY}`]: respond.json({ ...change, items: [dante], nextCursor: null }),
        });
        await more(element);
        await press(element, parts(element, 'subject-button')[1]);
        waiting[0]?.(respond.json(whoDid({ items: [carla] })));
        await settle(element);
        expect([opened(element), named(element)]).toEqual(['Cambiar la clave', ['Dante Ríos']]);
      });

      it('take away those there are when it is no longer there', async () => {
        const { element } = await paged(respond.problem(404, 'COMPANY_SUBJECT_NOT_FOUND'));
        await more(element);
        expect([stateOf(element)[1], named(element), focused(element) === part(element, 'subject-button')]).toEqual(['Este contenido ya no aparece en el avance de tu empresa.', [], true]);
      });
    });
  });

  it.each([
    ['somebody', seeing, names, ['Ana Pérez', 'Bruno Soto']],
    ['something', seeingWho, titles, ['Primeros pasos', 'Cambiar la clave']],
  ])('%s gives its place to an article that the page opens, which leads back to the list', async (_, opened, listed, rows) => {
    const { element } = await opened({ [`GET /v1/me/articles/${KEY}`]: respond.json({ ...article, text: 'Abre tu perfil.', number: 1, exam: null, givesCertificate: false, videos: [] }) });
    element.articleId = KEY;
    await settle(element);
    expect([title(element), text(part(element, 'back'))]).toEqual(['Cambiar la clave', 'Avance de tu empresa']);
    await click(element, part(element, 'back'));
    expect([title(element), listed(element), part(element, 'company-detail') === null]).toEqual(['Avance de tu empresa', rows, false]);
  });

  it.each([
    ['is there when the list could not be read again meanwhile', respond.problem(500, 'INTERNAL'), ['Ana Pérez', 'Bruno Soto', 'Carla Díaz']],
    ['is for nobody when the list was read again meanwhile', respond.json(people([bruno])), ['Bruno Soto']],
  ])('a page that was on its way %s', async (_, again, shown) => {
    const { answer, waiting } = held();
    const { element } = await following({
      [LIST]: [respond.json(people([ana, bruno], { total: 3, nextCursor: 'c1' })), answer, again],
      [`GET /v1/me/articles/${KEY}`]: respond.json({ ...article, text: 'Abre tu perfil.', number: 1, exam: null, givesCertificate: false, videos: [] }),
      [`PUT /v1/me/articles/${KEY}/completion`]: respond.json({ completedAt: DAY, updated: false }),
    });
    await click(element, part(element, 'more-people'));
    element.articleId = KEY;
    await settle(element);
    await click(element, part(element, 'complete')); // every list is read again
    waiting[0]?.(respond.json(people([{ ...ana, id: CARLA, name: 'Carla Díaz' }], { total: 3 })));
    await settle(element);
    await click(element, part(element, 'back'));
    expect([names(element), part(element, 'more-people')]).toEqual([shown, null]);
  });

  it.each([
    ['the people', LIST, following, people([ana, bruno]), 'Avance de tu empresa'],
    ['the courses and the articles', DONE, bySubject, subjects(start, change), 'Avance de tu empresa'],
  ])('«Reintentar» goes once %s are asked for again, and the focus goes to the title', async (_, route, opened, answer, name) => {
    const { element } = await opened({ [route]: [respond.problem(500, 'INTERNAL'), respond.json(answer)] });
    await press(element, shadow(element).querySelector<HTMLElement>('.state-error button'));
    expect([shadow(element).querySelector('.state-error') === null, focused(element)?.tagName, text(focused(element))]).toEqual([true, 'H2', name]);
  });

  it.each([['somebody', seeing], ['something', seeingWho]])('%s that is open is forgotten with the customer it was shown to', async (_, opened) => {
    const { element } = await opened({ 'GET /v1/me/academy': [respond.json(home()), respond.json(home({ companyProgress: false }))] });
    (element as TasukeAcademy & { getToken: () => string }).getToken = () => 'another-token';
    await settle(element);
    expect([title(element), part(element, 'company-progress')]).toEqual(['¿Qué necesitas resolver?', null]);
    expect(shadow(element).textContent).not.toContain('Ana Pérez');
  });

  it('says no name in an attribute nor in an event', async () => {
    const events = recordEvents('tasuke:article-opened', 'tasuke:article-closed');
    const { element } = await following();
    const attributes = () => [element, ...shadow(element).querySelectorAll('*')].flatMap((node) => [...node.attributes].map(({ value }) => value)).filter((value) => /Ana|Pérez|Bruno/.test(value));
    expect([names(element).length, attributes()]).toEqual([2, []]);
    await click(element, part(element, 'person-button'));
    expect([opened(element), attributes(), events]).toEqual(['Ana Pérez', [], []]);
    const who = await seeingWho();
    expect([parts(who.element, 'accomplishment').length, [...shadow(who.element).querySelectorAll('*')].flatMap((node) => [...node.attributes]).filter(({ value }) => /Ana|Pérez|Bruno/.test(value)), events]).toEqual([2, [], []]);
  });

  it('is in the language of the page', async () => {
    const { element } = await following({}, { lang: 'en' });
    expect([title(element), text(part(element, 'company-note'))]).toEqual(['Your company’s progress', '2 people have completed or passed something. Whoever has not done so yet does not appear here.']);
    expect(parts(element, 'person-button').map(text)).toEqual(['Ana Pérez Jan 3, 2027 Last progress: Jan 3, 2027 1 course, 4 articles, 2 exams', 'Bruno Soto Dec 30, 2026 Last progress: Dec 30, 2026 1 article']);
    expect(text(part(element, 'company-hint'))).toBe('Choose from the list to see the detail.');
    await click(element, part(element, 'person-button'));
    expect(table(element, 'person-courses')).toEqual([['Courses', 'Completed', 'Exam passed'], ['Primeros pasos', 'Jan 3, 2027', 'No date']]);
    expect([part(element, 'company-ways')?.getAttribute('aria-label'), ways(element).map(([way]) => way)]).toEqual(['See the progress', ['By person', 'By course and article']]);
    await click(element, parts(element, 'company-way')[1]);
    expect(text(part(element, 'company-note'))).toBe('Only what someone in your company has completed or passed appears here.');
    expect(parts(element, 'subject-button').map(text)).toEqual(['Primeros pasos Jan 3, 2027 Completed by 3 people · Exam passed by 2 people', 'Cambiar la clave Dec 30, 2026 Completed by 1 person']);
  });
});
