import { afterEach, describe, expect, it, vi } from 'vitest';
import '../academy.js';
import type { TasukeAcademy } from '../academy.js';
import { wordsApart } from '../academy-nothing-found.js';
import { click, mount, part, parts, respond, settle, shadow, stubApi, text } from './support.js';

const id = (last: string) => `0198f0c1-7b2e-7c3a-9d41-5a6e2f8b${last}`;
const [ACCESS, BILLING] = [id('2a01'), id('2a02')];
const article = (last: string, title: string) => ({ id: id(last), title, summary: 'Los pasos.', language: 'es', minutes: 2, completion: null });
const [BANK, INVOICE, OLD, MORE] = [article('1e01', 'Cambiar la cuenta'), article('1e02', 'Pedir una factura'), article('1e03', 'Facturas anteriores'), article('1e04', 'Otra más')];
const found = (one: typeof BANK, word: string) => ({ ...one, excerpt: [{ text: 'Dónde está la ', found: false }, { text: word, found: true }] });

/** ADR-0186: which words are worth looking for one by one. */
describe('the words of a search, apart', () => {
  it.each([
    ['conciliación bancaria', ['conciliación', 'bancaria']],
    ['¿Cómo hago para conciliar la cuenta?', ['conciliar', 'cuenta']],
    ['How do I export the budget', ['export', 'budget']],
    ['Factura, factura y FACTURA', ['Factura']],
    ['grúa', []],
    ['la grúa', ['grúa']],
    ['   ', []],
    // The three that say the most, in the order they were written.
    ['obra libro presupuesto bodega materiales', ['presupuesto', 'bodega', 'materiales']],
  ])('of «%s» are %j', (words, expected) => {
    expect(wordsApart(words)).toEqual(expected);
  });
});

describe('a search that finds nothing', () => {
  afterEach(() => {
    document.body.replaceChildren();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  const search = async (words: string, answers: Record<string, Response | object[]>, { attributes = { layout: 'cover' }, slotted = '', sections = [{ id: ACCESS, label: 'Acceso', articleCount: 7 }, { id: BILLING, label: 'Facturación', articleCount: 2 }] }: { attributes?: Record<string, string>; slotted?: string; sections?: object[] } = {}) => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldAdvanceTime: true });
    const api = stubApi({
      'GET /v1/me/academy': respond.json({ name: 'Academia Obralia', courses: [], current: null, sections, learningPaths: [], certificateCount: 0, companyProgress: false }),
      [`GET /v1/me/academy/sections/${BILLING}`]: respond.json({ id: BILLING, label: 'Facturación', topics: [], articles: [INVOICE] }),
      [`GET /v1/me/articles/${BANK.id}`]: respond.json({ ...BANK, text: 'Entra a tu perfil.', number: 1, exam: null, givesCertificate: false, videos: [], video: null }),
      [`PUT /v1/me/articles/${BANK.id}/reading`]: () => new Response(null, { status: 204 }),
      'POST /v1/me/article-search': ({ body }: { body?: unknown }) => {
        const answer = answers[(body as { q: string }).q] ?? [];
        return answer instanceof Response ? answer.clone() : respond.json({ items: answer });
      },
    });
    const element = await mount<TasukeAcademy>('tasuke-academy', attributes);
    element.insertAdjacentHTML('beforeend', slotted);
    await settle(element);
    const input = shadow(element).querySelector<HTMLInputElement>('input[type="search"]');
    if (input === null) throw new Error('No search field');
    input.focus();
    input.value = words;
    input.dispatchEvent(new Event('input'));
    await vi.advanceTimersByTimeAsync(400);
    await settle(element);
    await settle(element);
    const looked = () => api.calls.filter(({ path }) => path === '/v1/me/article-search').map(({ body }) => (body as { q: string }).q);
    return { element, looked, input };
  };
  const titles = (element: Element) => [...shadow(element).querySelectorAll('h2, h3')].map((heading) => `${heading.tagName} ${text(heading)}`);

  it('says so with the words, and looks for each of them apart', async () => {
    const { element, looked, input } = await search('conciliación bancaria', { bancaria: [found(BANK, 'bancaria')] });
    expect(titles(element)).toEqual(['H2 No hay nada con «conciliación bancaria»', 'H3 Con una sola palabra: «bancaria»', 'H3 Por tema']);
    expect(text(part(element, 'about'))).toBe('Se buscó en cursos, artículos y videos. Puedes seguir por uno de estos caminos.');
    expect(text(part(element, 'found'))).toBe('No hay nada con «conciliación bancaria»');
    expect(parts(element, 'article-button').map((row) => text(row))).toEqual(['Cambiar la cuenta Dónde está la bancaria Lectura, 2 min']);
    expect(looked()).toEqual(['conciliación bancaria', 'conciliación', 'bancaria']);
    expect(shadow(element).activeElement).toBe(input);
  });

  it('shows each article once and three for each word at most', async () => {
    const [all, one] = [[BANK, INVOICE, OLD, MORE].map((each) => found(each, 'cuenta')), [found(BANK, 'factura'), found(MORE, 'factura')]];
    const { element } = await search('cuenta factura', { cuenta: all, factura: one });
    expect(parts(element, 'results').map((results) => [...results.querySelectorAll('.article-title')].map(text))).toEqual([[BANK.title, INVOICE.title, OLD.title], [MORE.title]]);
  });

  it('asks for nothing else with a single word, or when something was found', async () => {
    expect((await search('grúa', {})).looked()).toEqual(['grúa']);
    document.body.replaceChildren();
    const { element, looked } = await search('cuenta bancaria', { 'cuenta bancaria': [found(BANK, 'cuenta')] });
    expect([looked(), titles(element)[0]]).toEqual([['cuenta bancaria'], 'H2 1 resultado con «cuenta bancaria»']);
  });

  it('leaves out a word that could not be looked for', async () => {
    const { element } = await search('conciliación bancaria', { conciliación: respond.problem(429, 'RATE_LIMITED'), bancaria: [found(BANK, 'bancaria')] });
    expect(titles(element)).toEqual(['H2 No hay nada con «conciliación bancaria»', 'H3 Con una sola palabra: «bancaria»', 'H3 Por tema']);
  });

  it('leads to a topic, and to an article that has the way back to what was looked for', async () => {
    const { element, input } = await search('conciliación bancaria', { bancaria: [found(BANK, 'bancaria')] });
    await click(element, parts(element, 'article-button')[0]);
    expect(titles(element)[0]).toBe('H2 Cambiar la cuenta');
    await click(element, part(element, 'back'));
    await settle(element);
    expect(titles(element)[0]).toBe('H2 No hay nada con «conciliación bancaria»');
    expect(text(shadow(element).activeElement)).toContain('Cambiar la cuenta');
    await click(element, parts(element, 'topic-button')[1]);
    await settle(element);
    expect([titles(element)[0], input.value]).toEqual(['H2 Facturación', '']);
  });

  it('has the ways out of the page around, when it gives any', async () => {
    expect(part((await search('grúa', {})).element, 'elsewhere')).toBeNull();
    document.body.replaceChildren();
    const { element } = await search('grúa', {}, { slotted: '<a slot="elsewhere" href="https://www.example.com/ayuda">Ayuda</a>' });
    const elsewhere = part(element, 'elsewhere');
    expect(text(elsewhere)).toBe('Fuera de la academia Si no está aquí, el equipo de soporte puede ayudarte.');
    expect(elsewhere?.querySelector('slot')?.assignedElements().map(text)).toEqual(['Ayuda']);
  });

  it('stays as it was inside a product', async () => {
    const { element, looked } = await search('conciliación bancaria', {}, { attributes: {}, slotted: '<a slot="elsewhere" href="https://www.example.com/ayuda">Ayuda</a>' });
    expect(looked()).toEqual(['conciliación bancaria']);
    expect([text(part(element, 'state')), part(element, 'elsewhere')]).toEqual(['No encontramos artículos Prueba con otras palabras.', null]);
  });

  it('gives an example of what to write in a portal', async () => {
    expect((await search('grúa', {})).input.placeholder).toBe('Como «subir un archivo»');
    document.body.replaceChildren();
    expect((await search('grúa', {}, { attributes: {} })).input.placeholder).toBe('Buscar en la academia');
  });
});
