import { afterEach, describe, expect, it, vi } from 'vitest';
import { TASU_ART } from '../../brand/tasu-art.js';
import '../academy.js';
import type { TasukeAcademy } from '../academy.js';
import { click, focused, held, mount, never, part, parts, recordEvents, respond, settle, shadow, stubApi, text } from './support.js';
import type { StubbedCall } from './support.js';

const id = (last: string) => `0198f0c1-7b2e-7c3a-9d41-5a6e2f8b${last}`;
const [ANA, BRUNO, CARLA, DANTE, KEY, INVITE, PATH] = [id('9a01'), id('9a02'), id('9a03'), id('9a04'), id('1e01'), id('1e02'), id('3a01')];
/** Noon in Santiago, so it is the same day wherever the tests run. */
const [DAY, BEFORE] = ['2027-01-03T15:00:00.000Z', '2026-12-30T15:00:00.000Z'];
const article = { id: KEY, title: 'Cambiar la clave', summary: 'Los pasos para cambiarla.', language: 'es', completion: null };
const section = { id: id('2a01'), label: 'Acceso', articleCount: 1, articles: [article] };
const home = (overrides: object = {}) => ({ name: 'Academia Obralia', paths: [], sections: [section], certificateCount: 0, companyProgress: true, ...overrides });

const ana = { id: ANA, name: 'Ana Pérez' as string | null, pathCount: 1, articleCount: 4, examCount: 2, lastAt: DAY };
const bruno = { ...ana, id: BRUNO, name: 'Bruno Soto', pathCount: 0, articleCount: 1, examCount: 0, lastAt: BEFORE };
const people = (items: readonly object[], overrides: object = {}) => ({ total: items.length, items, nextCursor: null, ...overrides });
const walked = { id: PATH, title: 'Primeros pasos', completedAt: DAY as string | null, passedAt: null as string | null };
const read = { ...walked, id: KEY, title: 'Cambiar la clave' };
const everything = (overrides: object = {}) => ({ id: ANA, name: 'Ana Pérez', paths: [walked], articles: [{ ...read, passedAt: DAY }, { ...read, id: INVITE, title: 'Invitar a alguien', completedAt: BEFORE }], ...overrides });

const start = { kind: 'PATH', id: PATH, title: 'Primeros pasos', completedCount: 3, passedCount: 2, lastAt: DAY };
const change = { kind: 'ARTICLE', id: KEY, title: 'Cambiar la clave', completedCount: 1, passedCount: 0, lastAt: BEFORE };
const subjects = (...items: readonly object[]) => ({ items });
const anaDid = { id: ANA, name: 'Ana Pérez' as string | null, completedAt: DAY as string | null, passedAt: DAY as string | null };
const whoDid = (overrides: object = {}) => ({ ...start, items: [anaDid, { ...anaDid, id: BRUNO, name: 'Bruno Soto', completedAt: BEFORE, passedAt: null }], nextCursor: null, ...overrides });

const PEOPLE = '/v1/me/company-progress/people';
const LIST = `GET ${PEOPLE}`;
const PERSON = `GET ${PEOPLE}/${ANA}`;
const SUBJECTS = '/v1/me/company-progress/subjects';
const DONE = `GET ${SUBJECTS}`;
const SUBJECT = `GET ${SUBJECTS}/${PATH}`;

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
  /** With the same by path and by article. */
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
      const empty = await academy({ 'GET /v1/me/academy': respond.json(home({ sections: [], certificateCount: 1 })) });
      expect([part(empty.element, 'company-progress'), text(part(empty.element, 'my-certificates'))]).toEqual([null, 'Mis certificados']);
    });

    it('opens in place of the home, with what each did and the day of the last thing, and goes back to where the customer was', async () => {
      const { api, element } = await following();
      expect([focused(element)?.tagName, text(focused(element))]).toEqual(['H2', 'Avance de tu empresa']);
      expect(asked(api.calls, PEOPLE)).toEqual([`${PEOPLE}?limit=100`]);
      expect(parts(element, 'person-button').map(text)).toEqual(['Ana Pérez Completó 1 ruta y 4 artículos · Aprobó 2 exámenes Último avance: 3 ene 2027', 'Bruno Soto Completó 1 artículo Último avance: 30 dic 2026']);
      expect(part(element, 'note')).toBeNull(); // that of who sees what is opened is of the articles
      expect(text(part(element, 'back'))).toBe('Volver a la academia');
      await click(element, part(element, 'back'));
      expect(focused(element)).toBe(part(element, 'company-progress'));
    });

    it('says how many they are, and that who did nothing is not among them', async () => {
      const { element } = await following({ [LIST]: respond.json(people([ana, bruno], { total: 240 })) });
      expect(text(part(element, 'company-note'))).toBe('240 personas completaron o aprobaron algo. Quien todavía no lo hizo no aparece aquí.');
      const one = await following({ [LIST]: respond.json(people([ana])) });
      expect(text(part(one.element, 'company-note'))).toBe('1 persona completó o aprobó algo. Quien todavía no lo hizo no aparece aquí.');
    });

    it('says of each only what there is, and that a name is not known', async () => {
      const rows = [{ ...ana, name: null, pathCount: 2, articleCount: 0, examCount: 1 }, { ...ana, pathCount: 0, articleCount: 0, examCount: 3 }];
      const { element } = await following({ [LIST]: respond.json(people(rows)) });
      expect(parts(element, 'person-button').map(text)).toEqual(['Persona sin nombre Completó 2 rutas · Aprobó 1 examen Último avance: 3 ene 2027', 'Ana Pérez Aprobó 3 exámenes Último avance: 3 ene 2027']);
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
      await click(element, part(element, 'back'));
      waiting[0]?.(respond.json(people([carla], { total: 4 })));
      await settle(element);
      expect(part(element, 'company-people')).toBeNull();
      await click(element, part(element, 'company-progress'));
      expect(names(element)).toEqual(['Ana Pérez', 'Bruno Soto']);
    });

    it('are for nobody once the customer sees the rest by path and by article', async () => {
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

    it('come under a person that was opened meanwhile', async () => {
      const { answer, waiting } = held();
      const { element } = await paged(answer);
      await more(element);
      await click(element, part(element, 'person-button'));
      waiting[0]?.(respond.json(people([carla], { total: 3 })));
      await settle(element);
      expect([title(element), text(focused(element))]).toEqual(['Ana Pérez', 'Ana Pérez']);
      await click(element, part(element, 'back'));
      expect(names(element)).toEqual(['Ana Pérez', 'Bruno Soto', 'Carla Díaz']);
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
    const days = (element: Element, of: string) => [...(part(element, of)?.querySelectorAll('li') ?? [])].map(text);

    it('opens in place of the list, with what they completed and passed, and when, and nothing to press but the way back', async () => {
      const { api, element } = await seeing();
      expect([focused(element)?.tagName, text(focused(element))]).toEqual(['H2', 'Ana Pérez']);
      expect(asked(api.calls, `${PEOPLE}/`)).toEqual([`${PEOPLE}/${ANA}`]);
      expect([...shadow(element).querySelectorAll('h3')].map(text)).toEqual(['Rutas', 'Artículos']);
      expect(days(element, 'person-paths')).toEqual(['Primeros pasos Completada el 3 ene 2027']);
      expect(days(element, 'person-articles')).toEqual(['Cambiar la clave Completado el 3 ene 2027 Examen aprobado el 3 ene 2027', 'Invitar a alguien Completado el 30 dic 2026']);
      expect([...shadow(element).querySelectorAll('button, a, input')].map(text)).toEqual(['Volver a Avance de tu empresa']);
    });

    it('says only what there is: an exam that was passed of something not completed, and no card without anything', async () => {
      const { element } = await seeing({ [PERSON]: respond.json(everything({ paths: [{ ...walked, completedAt: null, passedAt: BEFORE }], articles: [] })) });
      expect(days(element, 'person-paths')).toEqual(['Primeros pasos Examen aprobado el 30 dic 2026']);
      expect(part(element, 'person-articles')).toBeNull();
    });

    it('goes back to the very row it was opened from, without asking for the list again', async () => {
      const { api, element } = await following({ [`GET ${PEOPLE}/${BRUNO}`]: respond.json(everything({ id: BRUNO, name: 'Bruno Soto' })) });
      await click(element, parts(element, 'person-button')[1]);
      expect(title(element)).toBe('Bruno Soto');
      await click(element, part(element, 'back'));
      expect([title(element), focused(element)]).toEqual(['Avance de tu empresa', parts(element, 'person-button')[1]]);
      expect(asked(api.calls, `${PEOPLE}?`)).toHaveLength(1);
    });

    it('is named while it loads, also without a name, and has the name of now once it is read', async () => {
      const loading = await seeing({ [PERSON]: never });
      expect([title(loading.element), part(loading.element, 'skeleton') === null]).toEqual(['Ana Pérez', false]);
      const nameless = await seeing({ [LIST]: respond.json(people([{ ...ana, name: null }])), [PERSON]: never });
      expect(title(nameless.element)).toBe('Persona sin nombre');
      const renamed = await seeing({ [PERSON]: respond.json(everything({ name: 'Ana Pérez Soto' })) });
      expect(title(renamed.element)).toBe('Ana Pérez Soto');
    });

    it('says that they are no longer there or could not be read', async () => {
      const gone = await seeing({ [PERSON]: respond.problem(404, 'COMPANY_PERSON_NOT_FOUND') });
      expect(stateOf(gone.element)).toEqual(['No pudimos completar esto', 'Esta persona ya no aparece en el avance de tu empresa.', false]);
      const { element } = await seeing({ [PERSON]: [respond.problem(500, 'INTERNAL'), respond.json(everything())] });
      await click(element, shadow(element).querySelector<HTMLElement>('.state-error button'));
      expect(days(element, 'person-paths')).toHaveLength(1);
    });

    it('leaves the list with them, which is read again, when they are no longer there', async () => {
      const { element } = await seeing({ [LIST]: [respond.json(people([ana, bruno])), respond.json(people([bruno]))], [PERSON]: respond.problem(404, 'COMPANY_PERSON_NOT_FOUND') });
      await press(element, part(element, 'back'));
      expect([names(element), text(focused(element))]).toEqual([['Bruno Soto'], 'Avance de tu empresa']);
    });

    it('is not opened by an answer that comes after leaving', async () => {
      const { answer, waiting } = held();
      const { element } = await seeing({ [PERSON]: answer });
      await click(element, part(element, 'back'));
      waiting[0]?.(respond.json(everything()));
      await settle(element);
      expect([title(element), names(element)]).toEqual(['Avance de tu empresa', ['Ana Pérez', 'Bruno Soto']]);
    });
  });

  describe('the two ways to see it', () => {
    it('is by person until the customer asks for the other, which takes its place and leaves the focus where it is', async () => {
      const { api, element } = await following();
      const group = part(element, 'company-ways');
      expect([group?.getAttribute('role'), group?.getAttribute('aria-label')]).toEqual(['group', 'Ver el avance']);
      expect(ways(element)).toEqual([['Por persona', 'true'], ['Por ruta y artículo', 'false']]);
      const [person, subject] = parts(element, 'company-way');
      await press(element, person); // it is that way already
      expect([asked(api.calls, PEOPLE).length, asked(api.calls, SUBJECTS)]).toEqual([1, []]);
      await press(element, subject);
      expect([ways(element), names(element), titles(element)]).toEqual([[['Por persona', 'false'], ['Por ruta y artículo', 'true']], [], ['Primeros pasos', 'Cambiar la clave']]);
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
      await press(element, part(element, 'back'));
      expect(focused(element)).toBe(part(element, 'company-progress'));
      await press(element, part(element, 'company-progress'));
      expect([names(element), titles(element)]).toEqual([['Ana Pérez', 'Bruno Soto'], []]);
    });
  });

  describe('by path and by article', () => {
    it('says how many did each and the day of the last one, the paths first', async () => {
      const { element } = await bySubject();
      expect(text(part(element, 'company-note'))).toBe('Solo aparece lo que alguien de tu empresa completó o aprobó.');
      expect([...shadow(element).querySelectorAll('h3')].map(text)).toEqual(['Rutas', 'Artículos']);
      expect(parts(element, 'subject-button').map(text)).toEqual([
        'Primeros pasos Completada por 3 personas · Examen aprobado por 2 personas Último avance: 3 ene 2027',
        'Cambiar la clave Completado por 1 persona Último avance: 30 dic 2026',
      ]);
      expect([part(element, 'done-paths')?.querySelectorAll('button').length, part(element, 'done-articles')?.querySelectorAll('button').length]).toEqual([1, 1]);
    });

    it('says of each only what there is, and no card without anything', async () => {
      const { element } = await bySubject({ [DONE]: respond.json(subjects({ ...start, completedCount: 0, passedCount: 1 })) });
      expect(parts(element, 'subject-button').map(text)).toEqual(['Primeros pasos Examen aprobado por 1 persona Último avance: 3 ene 2027']);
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
    const who = (element: Element) => parts(element, 'accomplishment').map(text);

    it('opens in place of the list, by name, with what each did and when, and nothing to press but the way back', async () => {
      const { api, element } = await seeingWho();
      expect([focused(element)?.tagName, text(focused(element))]).toEqual(['H2', 'Primeros pasos']);
      expect(asked(api.calls, `${SUBJECTS}/`)).toEqual([`${SUBJECTS}/${PATH}?limit=100`]);
      expect(text(part(element, 'company-note'))).toBe('Completada por 3 personas · Examen aprobado por 2 personas. Quien todavía no lo hizo no aparece aquí.');
      expect(who(element)).toEqual(['Ana Pérez Completada el 3 ene 2027 Examen aprobado el 3 ene 2027', 'Bruno Soto Completada el 30 dic 2026']);
      expect([...shadow(element).querySelectorAll('button, a, input')].map(text)).toEqual(['Volver a Avance de tu empresa']);
    });

    it('says it of an article as of an article, and that a name is not known', async () => {
      const { element } = await bySubject({ [`GET ${SUBJECTS}/${KEY}`]: respond.json({ ...change, items: [{ ...anaDid, name: null, passedAt: null }], nextCursor: null }) });
      await press(element, parts(element, 'subject-button')[1]);
      expect(text(part(element, 'company-note'))).toBe('Completado por 1 persona. Quien todavía no lo hizo no aparece aquí.');
      expect(who(element)).toEqual(['Persona sin nombre Completado el 3 ene 2027']);
    });

    it('goes back to the very row it was opened from, without asking for the list again', async () => {
      const { api, element } = await bySubject({ [`GET ${SUBJECTS}/${KEY}`]: respond.json({ ...change, items: [anaDid], nextCursor: null }) });
      await press(element, parts(element, 'subject-button')[1]);
      expect(title(element)).toBe('Cambiar la clave');
      await press(element, part(element, 'back'));
      expect([title(element), focused(element)]).toEqual(['Avance de tu empresa', parts(element, 'subject-button')[1]]);
      expect(asked(api.calls, SUBJECTS).filter((path) => path === SUBJECTS)).toHaveLength(1);
    });

    it('is named while it loads, has the title of now once it is read, and says that it could not be', async () => {
      const loading = await seeingWho({ [SUBJECT]: never });
      expect([title(loading.element), part(loading.element, 'skeleton') === null]).toEqual(['Primeros pasos', false]);
      const renamed = await seeingWho({ [SUBJECT]: respond.json(whoDid({ title: 'Tus primeros pasos' })) });
      expect(title(renamed.element)).toBe('Tus primeros pasos');
      const { element } = await seeingWho({ [SUBJECT]: [respond.problem(500, 'INTERNAL'), respond.json(whoDid())] });
      await click(element, shadow(element).querySelector<HTMLElement>('.state-error button'));
      expect(who(element)).toHaveLength(2);
    });

    it('leaves the list without it, which is read again, when it is no longer there', async () => {
      const { element } = await seeingWho({ [DONE]: [respond.json(subjects(start, change)), respond.json(subjects(change))], [SUBJECT]: respond.problem(404, 'COMPANY_SUBJECT_NOT_FOUND') });
      expect(stateOf(element)).toEqual(['No pudimos completar esto', 'Este contenido ya no aparece en el avance de tu empresa.', false]);
      await press(element, part(element, 'back'));
      expect([titles(element), text(focused(element))]).toEqual([['Cambiar la clave'], 'Avance de tu empresa']);
    });

    it('is not opened by an answer that comes after leaving', async () => {
      const { answer, waiting } = held();
      const { element } = await seeingWho({ [SUBJECT]: answer });
      await press(element, part(element, 'back'));
      waiting[0]?.(respond.json(whoDid()));
      await settle(element);
      expect([title(element), titles(element)]).toEqual(['Avance de tu empresa', ['Primeros pasos', 'Cambiar la clave']]);
    });

    describe('when they are more than a page', () => {
      const [carla, dante] = [{ ...anaDid, id: CARLA, name: 'Carla Díaz', passedAt: null }, { ...anaDid, id: DANTE, name: 'Dante Ríos', passedAt: null }];
      const paged = (next: Parameters<typeof stubApi>[0][string]) => seeingWho({ [SUBJECT]: respond.json(whoDid({ nextCursor: 'c1' })), [`${SUBJECT}?limit=100&cursor=c1`]: next });
      const more = (element: TasukeAcademy) => press(element, part(element, 'more-people'));
      const named = (element: Element) => parts(element, 'accomplishment').map((row) => text(row.querySelector('.did-title')));

      it('the next ones go under them, each shown once, and the focus goes on to the first of those who came', async () => {
        const { api, element } = await paged(respond.json(whoDid({ completedCount: 4, items: [{ ...anaDid, id: BRUNO, name: 'Bruno Soto' }, carla, dante] })));
        await more(element);
        expect([named(element), part(element, 'more-people')]).toEqual([['Ana Pérez', 'Bruno Soto', 'Carla Díaz', 'Dante Ríos'], null]);
        expect(focused(element)).toBe(parts(element, 'accomplishment')[2]);
        expect(text(part(element, 'company-note'))).toContain('Completada por 4 personas');
        expect(asked(api.calls, `${SUBJECTS}/`)).toEqual([`${SUBJECTS}/${PATH}?limit=100`, `${SUBJECTS}/${PATH}?limit=100&cursor=c1`]);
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
        await press(element, part(element, 'back'));
        await press(element, parts(element, 'subject-button')[1]);
        waiting[0]?.(respond.json(whoDid({ items: [carla] })));
        await settle(element);
        expect([title(element), named(element)]).toEqual(['Cambiar la clave', ['Dante Ríos']]);
      });

      it('take away those there are when it is no longer there', async () => {
        const { element } = await paged(respond.problem(404, 'COMPANY_SUBJECT_NOT_FOUND'));
        await more(element);
        expect([stateOf(element)[1], named(element), text(focused(element))]).toEqual(['Este contenido ya no aparece en el avance de tu empresa.', [], 'Primeros pasos']);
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
    expect([title(element), text(part(element, 'back'))]).toEqual(['Cambiar la clave', 'Volver a Avance de tu empresa']);
    await click(element, part(element, 'back'));
    expect([title(element), listed(element)]).toEqual(['Avance de tu empresa', rows]);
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
    ['the paths and the articles', DONE, bySubject, subjects(start, change), 'Avance de tu empresa'],
    ['what somebody did', PERSON, seeing, everything(), 'Ana Pérez'],
    ['who did something', SUBJECT, seeingWho, whoDid(), 'Primeros pasos'],
  ])('«Reintentar» goes once %s are asked for again, and the focus goes to the title', async (_, route, opened, answer, name) => {
    const { element } = await opened({ [route]: [respond.problem(500, 'INTERNAL'), respond.json(answer)] });
    await press(element, shadow(element).querySelector<HTMLElement>('.state-error button'));
    expect([shadow(element).querySelector('.state-error') === null, focused(element)?.tagName, text(focused(element))]).toEqual([true, 'H2', name]);
  });

  it.each([['somebody', seeing], ['something', seeingWho]])('%s that is open is forgotten with the customer it was shown to', async (_, opened) => {
    const { element } = await opened({ 'GET /v1/me/academy': [respond.json(home()), respond.json(home({ companyProgress: false }))] });
    (element as TasukeAcademy & { getToken: () => string }).getToken = () => 'another-token';
    await settle(element);
    expect([title(element), part(element, 'company-progress')]).toEqual(['Academia Obralia', null]);
    expect(shadow(element).textContent).not.toContain('Ana Pérez');
  });

  it('says no name in an attribute nor in an event', async () => {
    const events = recordEvents('tasuke:article-opened', 'tasuke:article-closed');
    const { element } = await following();
    const attributes = () => [element, ...shadow(element).querySelectorAll('*')].flatMap((node) => [...node.attributes].map(({ value }) => value)).filter((value) => /Ana|Pérez|Bruno/.test(value));
    expect([names(element).length, attributes()]).toEqual([2, []]);
    await click(element, part(element, 'person-button'));
    expect([title(element), attributes(), events]).toEqual(['Ana Pérez', [], []]);
    const who = await seeingWho();
    expect([parts(who.element, 'accomplishment').length, [...shadow(who.element).querySelectorAll('*')].flatMap((node) => [...node.attributes]).filter(({ value }) => /Ana|Pérez|Bruno/.test(value)), events]).toEqual([2, [], []]);
  });

  it('is in the language of the page', async () => {
    const { element } = await following({}, { lang: 'en' });
    expect([title(element), text(part(element, 'company-note'))]).toEqual(['Your company’s progress', '2 people have completed or passed something. Whoever has not done so yet does not appear here.']);
    expect(parts(element, 'person-button').map(text)).toEqual(['Ana Pérez Completed 1 path and 4 articles · Passed 2 exams Last progress: Jan 3, 2027', 'Bruno Soto Completed 1 article Last progress: Dec 30, 2026']);
    await click(element, part(element, 'person-button'));
    expect(text(part(element, 'person-articles'))).toBe('Articles Cambiar la clave Completed on Jan 3, 2027 Exam passed on Jan 3, 2027 Invitar a alguien Completed on Dec 30, 2026');
    await click(element, part(element, 'back'));
    expect([part(element, 'company-ways')?.getAttribute('aria-label'), ways(element).map(([way]) => way)]).toEqual(['See the progress', ['By person', 'By path and article']]);
    await click(element, parts(element, 'company-way')[1]);
    expect(text(part(element, 'company-note'))).toBe('Only what someone in your company has completed or passed appears here.');
    expect(parts(element, 'subject-button').map(text)).toEqual(['Primeros pasos Completed by 3 people · Exam passed by 2 people Last progress: Jan 3, 2027', 'Cambiar la clave Completed by 1 person Last progress: Dec 30, 2026']);
    await click(element, part(element, 'subject-button'));
    expect(text(part(element, 'company-note'))).toBe('Completed by 3 people · Exam passed by 2 people. Whoever has not done so yet does not appear here.');
    const gone = await seeingWho({ [SUBJECT]: respond.problem(404, 'COMPANY_SUBJECT_NOT_FOUND') }, { lang: 'en' });
    expect(stateOf(gone.element)[1]).toBe('This content no longer appears in your company’s progress.');
  });
});
