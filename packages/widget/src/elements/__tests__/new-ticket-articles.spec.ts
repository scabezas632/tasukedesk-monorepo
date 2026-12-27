import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '../new-ticket.js';
import type { TasukeNewTicket } from '../new-ticket.js';
import { ids, mount, recordEvents, respond, settle, shadow, stubApi, text } from './support.js';
import type { StubbedCall } from './support.js';

const ARTICLE = '0198f0c1-7b2e-7c3a-9d41-5a6e2f8b1e01';
const OTHER = '0198f0c1-7b2e-7c3a-9d41-5a6e2f8b1e02';
const IMAGE = '0198f0c1-7b2e-7c3a-9d41-5a6e2f8b1e11';
const topics = [
  { id: ids.a, name: 'Acceso', parentTopicId: null, depth: 1 },
  { id: ids.b, name: 'Clave', parentTopicId: ids.a, depth: 2 },
];
const suggestion = (id = ARTICLE, title = 'Cambiar la clave', language = 'es') => ({ id, title, summary: 'Los pasos para cambiarla.', language });
const article = { ...suggestion(), text: ['Abre **tu perfil**.', `![Pantalla de perfil](attachment:${IMAGE})`, '| Rol | Puede |\n| --- | --- |\n| Autor | `Escribir` |', '> [!WARNING]\n> Guarda antes de salir.', '[La guía](https://example.test/guia)'].join('\n\n') };
const form = (suggestsArticles: boolean) => ({ fields: [], topics: [], suggestsArticles });

/** ADR-0170 §4: a product that suggests articles before a request. */
describe('<tasuke-new-ticket> with the articles of the product', () => {
  const created: string[] = [];
  const revoked: string[] = [];
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldAdvanceTime: true });
    vi.spyOn(URL, 'createObjectURL').mockImplementation(() => {
      created.push(`blob:${created.length}`);
      return created.at(-1) as string;
    });
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation((url) => void revoked.push(url));
  });
  afterEach(() => {
    document.body.replaceChildren();
    created.length = 0;
    revoked.length = 0;
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  const routes = (overrides: Parameters<typeof stubApi>[0] = {}) => ({
    'GET /v1/me/topics': respond.json({ items: topics }),
    'GET /v1/me/form': respond.json(form(true)),
    'POST /v1/me/article-suggestions': respond.json({ items: [suggestion(), suggestion(OTHER, 'Invite someone', 'en')] }),
    'POST /v1/me/article-suggestions/shown': () => new Response(null, { status: 204 }),
    [`GET /v1/me/articles/${ARTICLE}`]: respond.json(article),
    [`GET /v1/me/articles/${ARTICLE}/images/${IMAGE}`]: () => new Response(new Blob(['x'], { type: 'image/webp' }), { status: 200, headers: { 'content-type': 'image/webp' } }),
    [`PUT /v1/me/articles/${ARTICLE}/reading`]: () => new Response(null, { status: 204 }),
    'POST /v1/tickets': respond.json({ id: ids.a, number: 'OBR-1050' }, 201),
    ...overrides,
  });
  const part = (element: Element, name: string) => shadow(element).querySelector<HTMLElement>(`[part~="${name}"]`);
  const parts = (element: Element, name: string) => [...shadow(element).querySelectorAll<HTMLElement>(`[part~="${name}"]`)];
  const asked = (calls: readonly StubbedCall[]) => calls.filter((call) => call.path.endsWith('/article-suggestions')).map((call) => call.body);
  const counted = (calls: readonly StubbedCall[]) => calls.filter((call) => call.path.endsWith('/shown')).map((call) => call.body);
  const readings = (calls: readonly StubbedCall[]) => calls.filter((call) => call.path.includes('/reading')).map((call) => call.body);
  const choose = async (element: TasukeNewTicket, id: string, value: string) => {
    const select = shadow(element).querySelector<HTMLSelectElement>(`#${id}`);
    if (select === null) throw new Error(`No #${id}`);
    select.value = value;
    select.dispatchEvent(new Event('change'));
    await settle(element);
  };
  const write = async (element: TasukeNewTicket, id: 'subject' | 'message', value: string) => {
    const control = shadow(element).querySelector<HTMLInputElement>(`#${id}`);
    if (control === null) throw new Error(`No #${id}`);
    control.value = value;
    control.dispatchEvent(new Event('input'));
    await element.updateComplete;
  };
  const pause = async (element: TasukeNewTicket) => {
    await vi.advanceTimersByTimeAsync(700);
    await settle(element);
  };
  const click = async (element: TasukeNewTicket, target: HTMLElement | null | undefined) => {
    if (target === null || target === undefined) throw new Error('Nothing to click');
    target.click();
    await settle(element);
  };
  const toggle = (element: Element) => part(element, 'articles-toggle');
  /** The list waits closed over «Enviar»: it opens on a press. */
  const expand = (element: TasukeNewTicket) => click(element, toggle(element));
  const titles = (element: Element) => parts(element, 'article-button').map((button) => text(button.querySelector('.article-title')));
  const opened = async (overrides: Parameters<typeof stubApi>[0] = {}) => {
    const api = stubApi(routes(overrides));
    const element = await mount<TasukeNewTicket>('tasuke-new-ticket');
    await choose(element, 'topic-1', ids.a);
    await write(element, 'message', 'No encuentro mi clave');
    await pause(element);
    await expand(element);
    await click(element, parts(element, 'article-button')[0]);
    return { api, element };
  };

  it.each([
    ['says no', respond.json(form(false))],
    ['is older and says nothing', respond.json({ fields: [], topics: [] })],
    ['cannot be read', respond.problem(500, 'INTERNAL_ERROR')],
  ])('asks for nothing more and draws what it always did while the form %s', async (_, answer) => {
    const api = stubApi(routes({ 'GET /v1/me/form': answer }));
    const element = await mount<TasukeNewTicket>('tasuke-new-ticket');
    await choose(element, 'topic-1', ids.a);
    await write(element, 'message', 'No encuentro mi clave');
    await pause(element);
    expect(api.calls.map((call) => call.path).sort()).toEqual(['/v1/me/form', '/v1/me/topics']);
    expect(shadow(element).innerHTML).not.toContain('article');
  });

  it('offers articles as soon as there is a topic, in one closed row over «Enviar consulta», and says how many to assistive technology', async () => {
    const api = stubApi(routes());
    const element = await mount<TasukeNewTicket>('tasuke-new-ticket');
    expect(asked(api.calls)).toEqual([]);
    expect(part(element, 'articles')).toBeNull();
    await choose(element, 'topic-1', ids.a);
    expect(asked(api.calls)).toEqual([{ topicId: ids.a, language: 'es' }]);
    expect(text(toggle(element))).toBe('2 artículos que quizás te sirvan');
    expect(toggle(element)?.getAttribute('aria-expanded')).toBe('false');
    expect(parts(element, 'article-button')).toEqual([]);
    expect(part(element, 'foot')?.contains(part(element, 'articles'))).toBe(true);
    expect(part(element, 'articles')?.compareDocumentPosition(part(element, 'submit') as Node)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(text(shadow(element).querySelector('.articles-found'))).toBe('2 artículos que quizás te sirvan');
    await choose(element, 'topic-2', ids.b);
    expect(asked(api.calls)).toHaveLength(2);
    expect(asked(api.calls)[1]).toEqual({ topicId: ids.b, language: 'es' });
  });

  it('asks for nothing while it is off the page, and catches up once it is back', async () => {
    const api = stubApi(routes());
    const element = await mount<TasukeNewTicket>('tasuke-new-ticket');
    await choose(element, 'topic-1', ids.a);
    element.remove();
    element.setAttribute('lang', 'en');
    await pause(element);
    expect(asked(api.calls)).toEqual([{ topicId: ids.a, language: 'es' }]);
    document.body.append(element);
    await pause(element);
    expect(asked(api.calls)).toEqual([{ topicId: ids.a, language: 'es' }, { topicId: ids.a, language: 'en' }]);
  });

  it('says one article in the singular', async () => {
    stubApi(routes({ 'POST /v1/me/article-suggestions': respond.json({ items: [suggestion()] }) }));
    const element = await mount<TasukeNewTicket>('tasuke-new-ticket');
    await choose(element, 'topic-1', ids.a);
    expect(text(toggle(element))).toBe('1 artículo que quizás te sirva');
  });

  it('opens and closes the list in its place, and keeps it as the customer left it while it is refined', async () => {
    stubApi(routes({ 'POST /v1/me/article-suggestions': [respond.json({ items: [suggestion()] }), respond.json({ items: [suggestion(OTHER, 'Otro')] }), respond.json({ items: [suggestion()] })] }));
    const element = await mount<TasukeNewTicket>('tasuke-new-ticket');
    await choose(element, 'topic-1', ids.a);
    await expand(element);
    expect(toggle(element)?.getAttribute('aria-expanded')).toBe('true');
    expect(titles(element)).toEqual(['Cambiar la clave']);
    await write(element, 'message', 'No encuentro mi clave');
    await pause(element);
    expect(titles(element)).toEqual(['Otro']);
    await expand(element);
    expect(toggle(element)?.getAttribute('aria-expanded')).toBe('false');
    await write(element, 'message', 'No encuentro mi clave nueva');
    await pause(element);
    expect(toggle(element)?.getAttribute('aria-expanded')).toBe('false');
    expect(titles(element)).toEqual([]);
  });

  it('starts closed again for another request', async () => {
    stubApi(routes());
    const element = await mount<TasukeNewTicket>('tasuke-new-ticket');
    await choose(element, 'topic-1', ids.a);
    await expand(element);
    await write(element, 'message', 'No encuentro mi clave');
    await click(element, part(element, 'submit'));
    await click(element, part(element, 'home'));
    await choose(element, 'topic-1', ids.a);
    expect(toggle(element)?.getAttribute('aria-expanded')).toBe('false');
  });

  it('refines them with the subject and the message once the customer pauses, never twice for the same words', async () => {
    const api = stubApi(routes({ 'POST /v1/me/article-suggestions': [respond.json({ items: [suggestion()] }), respond.json({ items: [suggestion(OTHER, 'Otro')] })] }));
    const element = await mount<TasukeNewTicket>('tasuke-new-ticket');
    await choose(element, 'topic-1', ids.a);
    await expand(element);
    await write(element, 'subject', 'Clave');
    await write(element, 'message', 'No la');
    await write(element, 'message', 'No la encuentro ');
    expect(asked(api.calls)).toHaveLength(1);
    await pause(element);
    expect(asked(api.calls)).toEqual([{ topicId: ids.a, language: 'es' }, { topicId: ids.a, text: 'Clave\nNo la encuentro', language: 'es' }]);
    expect(parts(element, 'article-button').map(text)).toEqual(['Otro Los pasos para cambiarla.']);
    await write(element, 'message', 'No la encuentro');
    await pause(element);
    expect(asked(api.calls)).toHaveLength(2);
  });

  it('cuts a long text instead of being refused', async () => {
    const api = stubApi(routes());
    const element = await mount<TasukeNewTicket>('tasuke-new-ticket');
    await write(element, 'message', 'clave '.repeat(2000));
    await pause(element);
    expect((asked(api.calls)[0] as { text: string }).text).toHaveLength(4000);
  });

  it('offers them in the same row when only the words bring them: nothing over the foot changes place', async () => {
    const api = stubApi(routes({ 'GET /v1/me/topics': respond.json({ items: [] }) }));
    const element = await mount<TasukeNewTicket>('tasuke-new-ticket');
    await write(element, 'message', 'No');
    await pause(element);
    expect(asked(api.calls)).toEqual([]); // two letters say nothing
    const before = [...(part(element, 'form') as HTMLElement).children].filter((child) => child.getAttribute('part') !== 'foot');
    await write(element, 'message', 'No encuentro mi clave');
    await pause(element);
    expect(asked(api.calls)).toEqual([{ text: 'No encuentro mi clave', language: 'es' }]);
    expect(part(element, 'foot')?.contains(part(element, 'articles'))).toBe(true);
    expect([...(part(element, 'form') as HTMLElement).children].filter((child) => child.getAttribute('part') !== 'foot')).toEqual(before);
  });

  it('stays as it was when they cannot be read, and never waits for them to send', async () => {
    let release: (response: Response) => void = () => undefined;
    const slow = () => new Promise<Response>((resolve) => (release = resolve)) as unknown as Response;
    const api = stubApi(routes({ 'POST /v1/me/article-suggestions': [respond.problem(500, 'INTERNAL_ERROR'), slow] }));
    const element = await mount<TasukeNewTicket>('tasuke-new-ticket');
    await choose(element, 'topic-1', ids.a);
    expect(part(element, 'articles')).toBeNull();
    expect(text(shadow(element).querySelector('[role="alert"]'))).toBe('');
    await write(element, 'message', 'No encuentro mi clave');
    await pause(element);
    expect(asked(api.calls)).toHaveLength(2);
    expect(part(element, 'submit')?.getAttribute('aria-disabled')).toBe('false');
    await click(element, part(element, 'submit'));
    expect(text(part(element, 'sent')?.querySelector('h2'))).toBe('Enviamos tu consulta OBR-1050');
    release(respond.json({ items: [suggestion()] }));
    await click(element, part(element, 'home')); // the empty form again
    expect(part(element, 'articles')).toBeNull();
    expect(asked(api.calls)).toHaveLength(2);
  });

  it('forgets those of a topic when another one brings none or cannot be read', async () => {
    stubApi(routes({ 'POST /v1/me/article-suggestions': [respond.json({ items: [suggestion()] }), respond.problem(503, 'UNAVAILABLE')] }));
    const element = await mount<TasukeNewTicket>('tasuke-new-ticket');
    await choose(element, 'topic-1', ids.a);
    await expand(element);
    expect(parts(element, 'article-button')).toHaveLength(1);
    await choose(element, 'topic-2', ids.b);
    expect(part(element, 'articles')).toBeNull();
    await choose(element, 'topic-1', '');
    expect(part(element, 'articles')).toBeNull();
  });

  it('tells the API which articles it showed, each once for a request however often they come back', async () => {
    const [first, second, third] = [suggestion(), suggestion(OTHER, 'Otro'), suggestion('0198f0c1-7b2e-7c3a-9d41-5a6e2f8b1e03', 'Tercero')];
    const api = stubApi(routes({ 'POST /v1/me/article-suggestions': [respond.json({ items: [first, second] }), respond.json({ items: [third, first] }), respond.json({ items: [second] }), respond.json({ items: [] }), respond.json({ items: [first] })] }));
    const element = await mount<TasukeNewTicket>('tasuke-new-ticket');
    await choose(element, 'topic-1', ids.a);
    await expand(element);
    expect(counted(api.calls)).toEqual([{ articleIds: [first.id, second.id] }]);
    await write(element, 'message', 'No encuentro mi clave');
    await pause(element);
    expect(counted(api.calls)).toEqual([{ articleIds: [first.id, second.id] }, { articleIds: [third.id] }]);
    await choose(element, 'topic-2', ids.b);
    await choose(element, 'topic-1', '');
    await write(element, 'message', 'No encuentro mi clave nueva');
    await pause(element);
    expect(asked(api.calls)).toHaveLength(4);
    expect(counted(api.calls)).toHaveLength(2);

    await click(element, part(element, 'submit'));
    await click(element, part(element, 'home')); // another request
    await choose(element, 'topic-1', ids.a);
    await expand(element);
    expect(counted(api.calls).slice(2)).toEqual([{ articleIds: [first.id] }]);
  });

  it('counts none of a list that stayed closed', async () => {
    const api = stubApi(routes());
    const element = await mount<TasukeNewTicket>('tasuke-new-ticket');
    await choose(element, 'topic-1', ids.a);
    await write(element, 'message', 'No encuentro mi clave');
    await pause(element);
    await click(element, part(element, 'submit'));
    expect(counted(api.calls)).toEqual([]);
  });

  it('offers them the same when the API does not count them', async () => {
    const api = stubApi(routes({ 'POST /v1/me/article-suggestions/shown': respond.problem(500, 'INTERNAL_ERROR') }));
    const element = await mount<TasukeNewTicket>('tasuke-new-ticket');
    await choose(element, 'topic-1', ids.a);
    await expand(element);
    expect(counted(api.calls)).toHaveLength(1);
    expect(parts(element, 'article-button')).toHaveLength(2);
    expect(text(shadow(element).querySelector('[role="alert"]'))).toBe('');
  });

  it('opens an article in place of the form: its words, table, notice, image and links, in its own language', async () => {
    const events = recordEvents('tasuke:article-opened');
    const { api, element } = await opened();
    expect(api.calls).toContainEqual({ method: 'GET', path: `/v1/me/articles/${ARTICLE}`, body: undefined });
    expect(events).toEqual([{ type: 'tasuke:article-opened', detail: { articleId: ARTICLE } }]);
    expect(shadow(element).querySelector<HTMLElement>('form')?.hidden).toBe(true);
    const view = part(element, 'article');
    expect(view?.getAttribute('lang')).toBe('es');
    expect(text(view?.querySelector('h2'))).toBe('Cambiar la clave');
    expect(shadow(element).activeElement).toBe(view?.querySelector('h2'));
    expect(view?.querySelector('strong')?.textContent).toBe('tu perfil');
    expect([...(view?.querySelectorAll('th') ?? [])].map(text)).toEqual(['Rol', 'Puede']);
    expect([...(view?.querySelectorAll('td') ?? [])].map(text)).toEqual(['Autor', 'Escribir']);
    expect([...(view?.querySelectorAll('table, thead, tbody, tr, th, td') ?? [])].map((node) => node.getAttribute('role'))).toEqual(['table', 'rowgroup', 'row', 'columnheader', 'columnheader', 'rowgroup', 'row', 'cell', 'cell']);
    // Read by row where there is little width: each cell carries the name of its column.
    expect([...(view?.querySelectorAll('td') ?? [])].map((cell) => cell.getAttribute('data-label'))).toEqual(['Rol', 'Puede']);
    const scroller = view?.querySelector('[part~="article-table"]');
    expect([scroller?.getAttribute('tabindex'), scroller?.getAttribute('role'), scroller?.getAttribute('aria-label')]).toEqual(['0', 'group', 'Tabla']);
    expect(text(view?.querySelector('[part~="article-callout"]'))).toBe('Atención Guarda antes de salir.');
    expect(view?.querySelector('img')?.getAttribute('src')).toBe('blob:0');
    expect(view?.querySelector('img')?.getAttribute('alt')).toBe('Pantalla de perfil');
    expect([view?.querySelector('a')?.getAttribute('target'), view?.querySelector('a')?.getAttribute('rel')]).toEqual(['_blank', 'noopener noreferrer']);
    expect(text(part(element, 'article-question')?.querySelector('h3'))).toBe('¿Resolvió tu consulta?');
  });

  it.each(['article-continue', 'article-back'])('goes back to the form as it was with %s', async (name) => {
    const events = recordEvents('tasuke:article-closed');
    const { api, element } = await opened();
    await click(element, part(element, name));
    expect(events).toEqual([{ type: 'tasuke:article-closed', detail: { articleId: ARTICLE } }]);
    expect(part(element, 'article')).toBeNull();
    expect(shadow(element).querySelector<HTMLElement>('form')?.hidden).toBe(false);
    expect(shadow(element).querySelector<HTMLTextAreaElement>('#message')?.value).toBe('No encuentro mi clave');
    expect(shadow(element).querySelector<HTMLSelectElement>('#topic-1')?.value).toBe(ids.a);
    expect(shadow(element).activeElement).toBe(parts(element, 'article-button')[0]);
    expect(revoked).toEqual(created);
    expect(asked(api.calls)).toHaveLength(2);
  });

  it('closes the form on «Sí», says that nothing was sent, and lets the customer take it back', async () => {
    const { api, element } = await opened();
    await click(element, part(element, 'article-resolved'));
    const view = part(element, 'resolved');
    expect(view?.getAttribute('role')).toBe('status');
    expect(text(view?.querySelector('h2'))).toBe('Nos alegra que lo hayas resuelto');
    expect(text(view)).toContain('No enviamos ninguna consulta.');
    expect(shadow(element).activeElement).toBe(view?.querySelector('h2'));
    expect(api.calls.some((call) => call.path === '/v1/tickets')).toBe(false);
    await click(element, part(element, 'keep-writing'));
    expect(part(element, 'resolved')).toBeNull();
    expect(shadow(element).querySelector<HTMLTextAreaElement>('#message')?.value).toBe('No encuentro mi clave');
    expect(shadow(element).activeElement?.id).toBe('message');
  });

  it('says over the open article that the request is still there, with the first line of the message, else of the subject', async () => {
    stubApi(routes());
    const element = await mount<TasukeNewTicket>('tasuke-new-ticket', { layout: 'panel' });
    await choose(element, 'topic-1', ids.a);
    await expand(element);
    const open = async () => {
      await pause(element);
      await click(element, parts(element, 'article-button')[0]);
      return text(part(element, 'article-back'));
    };
    const close = () => click(element, part(element, 'article-back'));
    expect(await open()).toBe('Tu consulta sigue aquí. Volver a tu consulta');
    await close();
    await write(element, 'subject', 'Clave');
    expect(await open()).toBe('Tu consulta sigue aquí: «Clave» Volver a tu consulta');
    await close();
    await write(element, 'message', '  No puedo entrar\nDesde ayer ');
    expect(await open()).toBe('Tu consulta sigue aquí: «No puedo entrar» Volver a tu consulta');
    expect(part(element, 'article-back')?.compareDocumentPosition(part(element, 'article') as Node)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it('offers the others after «Sí», and opens them as before', async () => {
    const { api, element } = await opened({ [`GET /v1/me/articles/${OTHER}`]: respond.json({ ...article, ...suggestion(OTHER, 'Invite someone', 'en') }) });
    await click(element, part(element, 'article-resolved'));
    const card = part(element, 'articles');
    expect(text(card?.querySelector('h3'))).toBe('También puede servirte');
    expect(titles(element)).toEqual(['Invite someone']);
    await click(element, parts(element, 'article-button')[0]);
    expect(text(part(element, 'article')?.querySelector('h2'))).toBe('Invite someone');
    expect(part(element, 'resolved')).toBeNull();
    await click(element, part(element, 'article-continue'));
    expect(shadow(element).querySelector<HTMLTextAreaElement>('#message')?.value).toBe('No encuentro mi clave');
    expect(readings(api.calls).slice(2)).toEqual([{ place: 'REQUEST', language: 'en' }, { place: 'REQUEST', resolved: false, language: 'en' }]);
  });

  it('offers no card after «Sí» when there was no other', async () => {
    const { element } = await opened({ 'POST /v1/me/article-suggestions': respond.json({ items: [suggestion()] }) });
    await click(element, part(element, 'article-resolved'));
    expect(part(element, 'articles')).toBeNull();
  });

  it('offers an empty form after «Volver al inicio», and tells the host', async () => {
    const { element } = await opened();
    await click(element, part(element, 'article-resolved'));
    const events = recordEvents('tasuke:home-requested', 'tasuke:ticket-created');
    await click(element, part(element, 'home'));
    expect(events).toEqual([{ type: 'tasuke:home-requested', detail: {} }]);
    expect(shadow(element).querySelector<HTMLTextAreaElement>('#message')?.value).toBe('');
    expect(shadow(element).querySelector<HTMLSelectElement>('#topic-1')?.value).toBe('');
    expect(part(element, 'articles')).toBeNull();
  });

  it('says who sees what they open before they open it', async () => {
    stubApi(routes());
    const element = await mount<TasukeNewTicket>('tasuke-new-ticket');
    await choose(element, 'topic-1', ids.a);
    await expand(element);
    expect(text(part(element, 'articles-note'))).toBe('El equipo de soporte puede ver cuáles abres.');
  });

  it.each([
    ['article-resolved', true],
    ['article-continue', false],
  ])('tells the API that it was opened in a request, and then the answer of %s', async (name, resolved) => {
    const { api, element } = await opened();
    expect(readings(api.calls)).toEqual([{ place: 'REQUEST', language: 'es' }]);
    await click(element, part(element, name));
    expect(readings(api.calls)).toEqual([{ place: 'REQUEST', language: 'es' }, { place: 'REQUEST', resolved, language: 'es' }]);
  });

  it('takes leaving without an answer for none, and an article that could not be read for unread', async () => {
    const { api, element } = await opened();
    await click(element, part(element, 'article-back'));
    expect(readings(api.calls)).toEqual([{ place: 'REQUEST', language: 'es' }]);
    document.body.replaceChildren();
    const failed = await opened({ [`GET /v1/me/articles/${ARTICLE}`]: respond.problem(404, 'ARTICLE_NOT_FOUND') });
    await click(failed.element, part(failed.element, 'article-back'));
    expect(readings(failed.api.calls)).toEqual([]);
  });

  it('says nothing when the API does not take it', async () => {
    const { api, element } = await opened({ [`PUT /v1/me/articles/${ARTICLE}/reading`]: respond.problem(500, 'INTERNAL_ERROR') });
    expect(part(element, 'error')).toBeNull();
    await click(element, part(element, 'article-resolved'));
    expect(readings(api.calls)).toHaveLength(2);
    expect(text(part(element, 'resolved')?.querySelector('h2'))).toBe('Nos alegra que lo hayas resuelto');
  });

  it('says when an article is no longer there or could not be read, with the way back', async () => {
    const { element } = await opened({ [`GET /v1/me/articles/${ARTICLE}`]: respond.problem(404, 'ARTICLE_NOT_FOUND') });
    expect(text(part(element, 'error'))).toContain('Este artículo ya no está disponible.');
    expect(part(element, 'error')?.querySelector('button')).toBeNull(); // asking again would find the same
    expect(part(element, 'article-question')).toBeNull();
    await click(element, part(element, 'article-back'));
    expect(shadow(element).querySelector<HTMLTextAreaElement>('#message')?.value).toBe('No encuentro mi clave');
  });

  it('reads it again on «Reintentar», which leaves the focus on its title', async () => {
    const { element } = await opened({ [`GET /v1/me/articles/${ARTICLE}`]: [respond.problem(500, 'INTERNAL_ERROR'), respond.json(article)] });
    const retry = part(element, 'error')?.querySelector('button');
    retry?.focus();
    await click(element, retry);
    const title = part(element, 'article')?.querySelector('h2');
    expect(text(title)).toBe('Cambiar la clave');
    expect(shadow(element).activeElement).toBe(title);
  });

  it('keeps the words of an image that cannot be read', async () => {
    const { element } = await opened({ [`GET /v1/me/articles/${ARTICLE}/images/${IMAGE}`]: respond.problem(404, 'ARTICLE_IMAGE_NOT_FOUND') });
    expect(part(element, 'article')?.querySelector('img')).toBeNull();
    expect(text(part(element, 'inline-image-label'))).toBe('[imagen: Pantalla de perfil]');
  });

  it('opens none while the request is being sent, and opens them again when it is refused', async () => {
    const events = recordEvents('tasuke:article-opened');
    let answer: (response: Response) => void = () => undefined;
    const slow = () => new Promise<Response>((resolve) => (answer = resolve)) as unknown as Response;
    const api = stubApi(routes({ 'POST /v1/tickets': slow }));
    const element = await mount<TasukeNewTicket>('tasuke-new-ticket');
    const waiting = () => parts(element, 'article-button').map((button) => button.getAttribute('aria-disabled'));
    await choose(element, 'topic-1', ids.a);
    await write(element, 'message', 'No encuentro mi clave');
    await pause(element);
    await expand(element);
    expect(waiting()).toEqual(['false', 'false']);
    await click(element, part(element, 'submit'));
    expect(waiting()).toEqual(['true', 'true']);
    await click(element, parts(element, 'article-button')[0]);
    expect(part(element, 'article')).toBeNull();
    expect(shadow(element).querySelector<HTMLElement>('form')?.hidden).toBe(false);
    expect(events).toEqual([]);
    expect(api.calls.some((call) => call.path === `/v1/me/articles/${ARTICLE}`)).toBe(false);

    answer(respond.problem(503, 'UNAVAILABLE'));
    await settle(element);
    expect(waiting()).toEqual(['false', 'false']);
    await click(element, parts(element, 'article-button')[0]);
    expect(text(part(element, 'article')?.querySelector('h2'))).toBe('Cambiar la clave');
    expect(events).toHaveLength(1);
  });

  it('says that the open article closed when the page connects the form to another product', async () => {
    const { element } = await opened();
    const events = recordEvents('tasuke:article-closed');
    element.setAttribute('product-key', 'prod-2');
    await settle(element);
    expect(part(element, 'article')).toBeNull();
    expect(events).toEqual([{ type: 'tasuke:article-closed', detail: { articleId: ARTICLE } }]);
  });

  it('drops those of an alias as soon as another is chosen: they may be of another product', async () => {
    const aliases = [{ id: 'alias-1', label: 'Mi cuenta', topics }, { id: 'alias-2', label: 'Otra', topics }];
    const never = () => new Promise<Response>(() => undefined) as unknown as Response;
    const api = stubApi(
      routes({
        'GET /v1/me/aliases': respond.json({ items: aliases }),
        'POST /v1/me/article-suggestions': [respond.json({ items: [suggestion()] }), respond.json({ items: [suggestion(OTHER, 'Otro')] }), never],
      }),
    );
    const element = await mount<TasukeNewTicket>('tasuke-new-ticket', { 'group-key': 'group-1' });
    await choose(element, 'alias', 'alias-1');
    await expand(element);
    await choose(element, 'alias', 'alias-2');
    expect(parts(element, 'article-button').map((button) => button.dataset['article'])).toEqual([OTHER]);
    await choose(element, 'alias', 'alias-1'); // its form is known by now, so nothing but the articles is waited for
    expect(asked(api.calls)).toHaveLength(3);
    expect(part(element, 'articles')).toBeNull();
  });

  it('asks a group for those of the alias the customer chose', async () => {
    const aliases = [{ id: 'alias-1', label: 'Mi cuenta', topics }, { id: 'alias-2', label: 'Otra', topics: [] }];
    const api = stubApi(
      routes({
        'GET /v1/me/aliases': respond.json({ items: aliases }),
        'GET /v1/me/form?aliasId=alias-1': respond.json(form(true)),
        'GET /v1/me/form?aliasId=alias-2': respond.json(form(false)),
      }),
    );
    const element = await mount<TasukeNewTicket>('tasuke-new-ticket', { 'group-key': 'group-1' });
    await choose(element, 'alias', 'alias-1');
    expect(asked(api.calls)).toEqual([{ aliasId: 'alias-1', language: 'es' }]);
    await expand(element);
    expect(counted(api.calls)).toEqual([{ aliasId: 'alias-1', articleIds: [ARTICLE, OTHER] }]);
    await click(element, parts(element, 'article-button')[0]); // opened by its id alone, like in the academy: whoever is in the group reads what its products publish
    expect(readings(api.calls)).toEqual([{ place: 'REQUEST', language: 'es' }]);
    expect(api.calls.map((call) => call.path)).toEqual(expect.arrayContaining([`/v1/me/articles/${ARTICLE}`, `/v1/me/articles/${ARTICLE}/images/${IMAGE}`]));
    await click(element, part(element, 'article-back'));
    await choose(element, 'alias', 'alias-2');
    expect(part(element, 'articles')).toBeNull();
    expect(asked(api.calls)).toHaveLength(1);
    await choose(element, 'alias', 'alias-1');
    expect(parts(element, 'article-button')).toHaveLength(2);
    expect(counted(api.calls)).toHaveLength(1); // still the same request
  });
});
