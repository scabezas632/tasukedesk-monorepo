import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '../academy.js';
import type { TasukeAcademy } from '../academy.js';
import { mount, recordEvents, respond, settle, shadow, stubApi, text } from './support.js';
import type { StubbedCall } from './support.js';

const id = (last: string) => `0198f0c1-7b2e-7c3a-9d41-5a6e2f8b${last}`;
const [KEY, INVITE, EXPORT, IMAGE] = [id('1e01'), id('1e02'), id('1e03'), id('1e11')];
const [ACCESS, BILLING, PASSWORDS, TWO_STEPS, INVOICES] = [id('2a01'), id('2a02'), id('2a03'), id('2a04'), id('2a05')];
const offered = (articleId = KEY, title = 'Cambiar la clave', language = 'es') => ({ id: articleId, title, summary: 'Los pasos para cambiarla.', language });
const article = { ...offered(), text: `Abre **tu perfil**.\n\n![Pantalla de perfil](attachment:${IMAGE})` };
const home = (overrides: Record<string, unknown> = {}) => ({
  name: 'Academia Obralia',
  sections: [
    { id: ACCESS, label: 'Acceso', articleCount: 7, articles: [offered(), offered(INVITE, 'Invite someone', 'en')] },
    { id: 'other', label: null, articleCount: 1, articles: [offered(EXPORT, 'Exportar a Excel')] },
  ],
  ...overrides,
});
const section = {
  id: ACCESS,
  label: 'Acceso',
  articles: [offered(INVITE, 'Invite someone', 'en')],
  topics: [
    { id: PASSWORDS, name: 'Claves', depth: 1, articles: [offered()] },
    { id: BILLING, name: 'Seguridad', depth: 1, articles: [] },
    { id: TWO_STEPS, name: 'Verificación en dos pasos', depth: 2, articles: [offered(EXPORT, 'Activarla')] },
  ],
};

/** ADR-0170 §8: the academy inside the product. */
describe('<tasuke-academy>', () => {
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
    window.history.replaceState(null, '', '/');
    created.length = 0;
    revoked.length = 0;
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  const routes = (overrides: Parameters<typeof stubApi>[0] = {}) => ({
    'GET /v1/me/academy': respond.json(home()),
    [`GET /v1/me/academy/sections/${ACCESS}`]: respond.json(section),
    'POST /v1/me/article-search': respond.json({ items: [offered(), offered(EXPORT, 'Exportar a Excel')] }),
    [`GET /v1/me/articles/${KEY}`]: respond.json(article),
    [`GET /v1/me/articles/${INVITE}`]: respond.json({ ...offered(INVITE, 'Invite someone', 'en'), text: 'Open your team.' }),
    [`GET /v1/me/articles/${KEY}/images/${IMAGE}`]: () => new Response(new Blob(['x'], { type: 'image/webp' }), { status: 200, headers: { 'content-type': 'image/webp' } }),
    [`PUT /v1/me/articles/${KEY}/reading`]: () => new Response(null, { status: 204 }),
    [`PUT /v1/me/articles/${INVITE}/reading`]: () => new Response(null, { status: 204 }),
    ...overrides,
  });
  const part = (element: Element, name: string) => shadow(element).querySelector<HTMLElement>(`[part~="${name}"]`);
  const parts = (element: Element, name: string) => [...shadow(element).querySelectorAll<HTMLElement>(`[part~="${name}"]`)];
  const headings = (element: Element) => [...shadow(element).querySelectorAll('h1, h2, h3, h4, h5, h6')].map((heading) => `${heading.tagName} ${text(heading)}`);
  const row = (element: Element, articleId: string) => shadow(element).querySelector<HTMLElement>(`[data-article="${articleId}"]`);
  const field = (element: Element) => shadow(element).querySelector<HTMLInputElement>('input[type="search"]');
  const paths = (calls: readonly StubbedCall[], method = 'GET') => calls.filter((call) => call.method === method).map((call) => call.path);
  const searched = (calls: readonly StubbedCall[]) => calls.filter((call) => call.path === '/v1/me/article-search').map((call) => call.body);
  const readings = (calls: readonly StubbedCall[]) => calls.filter((call) => call.path.endsWith('/reading')).map((call) => call.body);
  const focused = (element: Element) => shadow(element).activeElement;
  const click = async (element: TasukeAcademy, target: HTMLElement | null | undefined) => {
    if (target === null || target === undefined) throw new Error('Nothing to click');
    target.click();
    await settle(element);
  };
  const type = async (element: TasukeAcademy, value: string) => {
    const input = field(element);
    if (input === null) throw new Error('No search field');
    input.focus();
    input.value = value;
    input.dispatchEvent(new Event('input'));
    await element.updateComplete;
  };
  const pause = async (element: TasukeAcademy) => {
    await vi.advanceTimersByTimeAsync(400);
    await settle(element);
  };
  const search = async (element: TasukeAcademy, value: string) => {
    await type(element, value);
    await pause(element);
  };
  /** One academy at a time: the test DOM fails to say which element has the focus when it is inside another. */
  const academy = async (overrides: Parameters<typeof stubApi>[0] = {}, attributes: Record<string, string> = {}) => {
    document.body.replaceChildren();
    const api = stubApi(routes(overrides));
    const element = await mount<TasukeAcademy>('tasuke-academy', attributes);
    return { api, element };
  };
  const never = () => new Promise<Response>(() => undefined) as unknown as Response;
  /** An answer given later, when the test says. */
  const held = () => {
    const waiting: Array<(response: Response) => void> = [];
    return { answer: () => new Promise<Response>((resolve) => waiting.push(resolve)) as unknown as Response, waiting };
  };

  describe('home', () => {
    it('shows the articles by section under the name of the academy, and who sees what is opened', async () => {
      const { api, element } = await academy();
      expect(paths(api.calls)).toEqual(['/v1/me/academy']);
      expect(headings(element)).toEqual(['H2 Academia Obralia', 'H3 Acceso', 'H3 Otros artículos']);
      expect(parts(element, 'article-button').map(text)).toEqual(['Cambiar la clave Los pasos para cambiarla.', 'Invite someone Los pasos para cambiarla.', 'Exportar a Excel Los pasos para cambiarla.']);
      expect(parts(element, 'article-button').map((button) => button.getAttribute('lang'))).toEqual(['es', 'en', 'es']);
      expect(text(part(element, 'note'))).toBe('El equipo de soporte puede ver qué artículos abres y si te sirvieron.');
      expect(parts(element, 'section').map((card) => card.getAttribute('aria-labelledby'))).toEqual([`section-${ACCESS}`, 'section-other']);
    });

    it('is called «Academia» until the product names it, and speaks English when the page does', async () => {
      const { element } = await academy({ 'GET /v1/me/academy': respond.json(home({ name: null })) });
      expect(text(shadow(element).querySelector('h2'))).toBe('Academia');
      const english = await academy({ 'GET /v1/me/academy': respond.json(home({ name: null })) }, { lang: 'en' });
      expect(headings(english.element)).toEqual(['H2 Academy', 'H3 Acceso', 'H3 Other articles']);
    });

    it('offers the way to all of a section only when some are left out', async () => {
      const { element } = await academy();
      expect(parts(element, 'all-articles').map(text)).toEqual(['Ver los 7 artículos']);
    });

    it('draws its outline while it loads, and says when there is nothing published yet', async () => {
      const loading = await academy({ 'GET /v1/me/academy': never });
      expect(part(loading.element, 'skeleton')).not.toBeNull();
      expect(field(loading.element)).toBeNull();
      const { element } = await academy({ 'GET /v1/me/academy': respond.json(home({ sections: [] })) });
      expect(text(part(element, 'state'))).toBe('Todavía no hay artículos Cuando publiquemos alguno, lo encontrarás aquí.');
      expect(headings(element)).toEqual(['H2 Academia Obralia']);
      expect(field(element)).toBeNull(); // nothing to search in
    });

    it('says why it could not be read, and reads it again on «Reintentar»', async () => {
      const { element } = await academy({ 'GET /v1/me/academy': [respond.problem(503, 'CUSTOMER_IDENTITY_UNAVAILABLE'), respond.json(home())] });
      expect(text(part(element, 'error'))).toContain('No pudimos confirmar tu sesión en este momento.');
      await click(element, part(element, 'error')?.querySelector('button'));
      expect(headings(element)[0]).toBe('H2 Academia Obralia');
    });

    it('asks for nothing until the page gives it all of the connection', async () => {
      const api = stubApi(routes());
      const element = document.createElement('tasuke-academy');
      element.setAttribute('api-url', 'https://desk.example.test');
      document.body.append(element);
      await settle(element);
      expect(api.calls).toEqual([]);
      expect(text(part(element, 'error'))).toContain('El soporte de esta página no está configurado.');
    });
  });

  describe('a section', () => {
    const opened = async (overrides: Parameters<typeof stubApi>[0] = {}) => {
      const mounted = await academy(overrides);
      await click(mounted.element, part(mounted.element, 'all-articles'));
      return mounted;
    };

    it('shows all of its articles, those of its topics under their names, with focus on its title', async () => {
      const { api, element } = await opened();
      expect(paths(api.calls)).toEqual(['/v1/me/academy', `/v1/me/academy/sections/${ACCESS}`]);
      expect(headings(element)).toEqual(['H2 Acceso', 'H3 Claves', 'H3 Seguridad', 'H4 Verificación en dos pasos']);
      expect(parts(element, 'article-button').map((button) => button.dataset['article'])).toEqual([INVITE, KEY, EXPORT]);
      expect(parts(element, 'topic').map((card) => card.getAttribute('aria-label') ?? card.getAttribute('aria-labelledby'))).toEqual(['Acceso', `topic-${PASSWORDS}`, `topic-${BILLING}`]);
      expect(focused(element)).toBe(shadow(element).querySelector('h2'));
      expect(field(element)).toBeNull();
      expect(part(element, 'note')).not.toBeNull();
    });

    it('goes back to the academy, with focus where the customer was', async () => {
      const { api, element } = await opened();
      expect(text(part(element, 'back'))).toBe('Volver a la academia');
      await click(element, part(element, 'back'));
      expect(headings(element)[0]).toBe('H2 Academia Obralia');
      expect(focused(element)).toBe(part(element, 'all-articles'));
      expect(paths(api.calls)).toHaveLength(2); // nothing is read again
    });

    it('is named while it loads, and says when it is gone or could not be read', async () => {
      const loading = await opened({ [`GET /v1/me/academy/sections/${ACCESS}`]: never });
      expect(headings(loading.element)).toEqual(['H2 Acceso']);
      expect(part(loading.element, 'skeleton')).not.toBeNull();
      const gone = await opened({ [`GET /v1/me/academy/sections/${ACCESS}`]: respond.problem(404, 'ACADEMY_SECTION_NOT_FOUND') });
      expect(text(part(gone.element, 'error'))).toContain('Este tema ya no está disponible.');
      expect(part(gone.element, 'error')?.querySelector('button')).toBeNull();
      const failed = await opened({ [`GET /v1/me/academy/sections/${ACCESS}`]: [respond.problem(500, 'INTERNAL_ERROR'), respond.json(section)] });
      await click(failed.element, part(failed.element, 'error')?.querySelector('button'));
      expect(headings(failed.element)).toHaveLength(4);
    });

    it('is not drawn by an answer that arrives after the customer left it', async () => {
      const { answer, waiting } = held();
      const { element } = await opened({ [`GET /v1/me/academy/sections/${ACCESS}`]: answer });
      await click(element, part(element, 'back'));
      waiting[0]?.(respond.json(section));
      await settle(element);
      expect(headings(element)[0]).toBe('H2 Academia Obralia');
    });

    it('is where its articles go back to', async () => {
      const { element } = await opened();
      await click(element, row(element, KEY));
      expect(text(part(element, 'back'))).toBe('Volver a Acceso');
      await click(element, part(element, 'back'));
      expect(headings(element)[0]).toBe('H2 Acceso');
      expect(focused(element)).toBe(row(element, KEY));
    });
  });

  describe('search', () => {
    it('looks for the words after a pause, from two letters, in the language of the page', async () => {
      const { api, element } = await academy();
      expect(text(shadow(element).querySelector('label[for="search"]'))).toBe('Buscar en la academia');
      await search(element, 'c');
      expect(searched(api.calls)).toEqual([]);
      await type(element, 'cla');
      await type(element, 'clave ');
      expect(searched(api.calls)).toEqual([]);
      await pause(element);
      expect(searched(api.calls)).toEqual([{ q: 'clave', language: 'es' }]);
      await search(element, 'clave');
      expect(searched(api.calls)).toHaveLength(1); // the same words
    });

    it('shows what it found in place of the sections, says how many, and leaves focus in the field', async () => {
      const { element } = await academy();
      expect([part(element, 'found')?.getAttribute('role'), text(part(element, 'found'))]).toEqual(['status', '']);
      await search(element, 'clave');
      expect(parts(element, 'section')).toEqual([]);
      expect(parts(element, 'article-button').map((button) => button.dataset['article'])).toEqual([KEY, EXPORT]);
      expect(text(part(element, 'found'))).toBe('2 artículos');
      expect(focused(element)).toBe(field(element));
      await type(element, '');
      expect(parts(element, 'section')).toHaveLength(2); // at once
      expect(text(part(element, 'found'))).toBe('');
    });

    it('looks at once on Enter, and never sends the page anywhere', async () => {
      const { api, element } = await academy();
      await type(element, 'clave');
      const submit = new Event('submit', { cancelable: true, bubbles: true });
      field(element)?.form?.dispatchEvent(submit);
      await settle(element);
      expect(submit.defaultPrevented).toBe(true);
      expect(searched(api.calls)).toEqual([{ q: 'clave', language: 'es' }]);
      await pause(element);
      expect(searched(api.calls)).toHaveLength(1);
    });

    it('says when nothing matches', async () => {
      const { element } = await academy({ 'POST /v1/me/article-search': respond.json({ items: [] }) });
      await search(element, 'grúa');
      expect(text(part(element, 'state'))).toBe('No encontramos artículos Prueba con otras palabras.');
      expect(text(part(element, 'found'))).toBe('No encontramos artículos'); // said to who does not see the page
    });

    it('says one article in the singular', async () => {
      const { element } = await academy({ 'POST /v1/me/article-search': respond.json({ items: [offered()] }) });
      await search(element, 'clave');
      expect(text(part(element, 'found'))).toBe('1 artículo');
    });

    it('says that it is looking, keeps what it had found meanwhile, and drops an answer for other words', async () => {
      const { answer, waiting } = held();
      const { element } = await academy({ 'POST /v1/me/article-search': answer });
      await search(element, 'clave');
      expect(text(part(element, 'found'))).toBe('Buscando…');
      expect(parts(element, 'section')).toHaveLength(2);
      await search(element, 'excel');
      waiting[1]?.(respond.json({ items: [offered(EXPORT, 'Exportar a Excel')] }));
      await settle(element);
      waiting[0]?.(respond.json({ items: [offered()] }));
      await settle(element);
      expect(parts(element, 'article-button').map((button) => button.dataset['article'])).toEqual([EXPORT]);
      await search(element, 'excel dos');
      expect(text(part(element, 'found'))).toBe('1 artículo');
      await type(element, '');
      waiting[2]?.(respond.json({ items: [offered()] }));
      await settle(element);
      expect(parts(element, 'section')).toHaveLength(2);
    });

    it('says why it failed, and looks again on «Reintentar»', async () => {
      const { element } = await academy({ 'POST /v1/me/article-search': [respond.problem(429, 'RATE_LIMITED'), respond.json({ items: [offered()] })] });
      await search(element, 'clave');
      expect(text(part(element, 'error'))).toContain('Espera un momento');
      await click(element, part(element, 'error')?.querySelector('button'));
      expect(parts(element, 'article-button')).toHaveLength(1);
    });

    it('keeps the words and what was found for the way back from an article', async () => {
      const { api, element } = await academy();
      await search(element, 'clave');
      await click(element, row(element, KEY));
      expect(text(part(element, 'back'))).toBe('Volver a los resultados');
      await click(element, part(element, 'back'));
      expect(field(element)?.value).toBe('clave');
      expect(focused(element)).toBe(row(element, KEY));
      expect(searched(api.calls)).toHaveLength(1);
    });

    it('tells the words to nobody but the search: not in an address, not in an event', async () => {
      const seen = recordEvents('tasuke:article-opened', 'tasuke:article-closed');
      const { api, element } = await academy();
      await search(element, 'Rosario Peña');
      await click(element, row(element, KEY));
      await click(element, part(element, 'back'));
      const elsewhere = JSON.stringify([seen, window.location.href, element.outerHTML, api.calls.map((call) => (call.path === '/v1/me/article-search' ? call.path : call))]);
      expect(elsewhere).not.toMatch(/Rosario|Pe(ñ|%C3%B1)a/i);
    });
  });

  describe('an article', () => {
    const opened = async (overrides: Parameters<typeof stubApi>[0] = {}) => {
      const mounted = await academy(overrides);
      await click(mounted.element, row(mounted.element, KEY));
      return mounted;
    };

    it('opens in place of the list, with focus on its title, and tells the page and the API', async () => {
      const events = recordEvents('tasuke:article-opened', 'tasuke:article-closed');
      const { api, element } = await opened();
      expect(events).toEqual([{ type: 'tasuke:article-opened', detail: { articleId: KEY } }]);
      expect(element.getAttribute('article-id')).toBe(KEY);
      expect(headings(element)).toEqual(['H2 Cambiar la clave', 'H3 ¿Te sirvió?']);
      expect(text(part(element, 'article')?.querySelector('strong'))).toBe('tu perfil');
      expect(part(element, 'article')?.querySelector('img')?.getAttribute('src')).toBe('blob:0');
      expect(focused(element)).toBe(shadow(element).querySelector('#article-title'));
      expect(paths(api.calls)).toEqual(['/v1/me/academy', `/v1/me/articles/${KEY}`, `/v1/me/articles/${KEY}/images/${IMAGE}`]);
      expect(readings(api.calls)).toEqual([{ place: 'ACADEMY' }]);
    });

    it('goes back to where the customer was, and tells the page', async () => {
      const { element } = await opened();
      const events = recordEvents('tasuke:article-closed');
      expect(text(part(element, 'back'))).toBe('Volver a la academia');
      await click(element, part(element, 'back'));
      expect(events).toEqual([{ type: 'tasuke:article-closed', detail: { articleId: KEY } }]);
      expect(element.hasAttribute('article-id')).toBe(false);
      expect(headings(element)[0]).toBe('H2 Academia Obralia');
      expect(focused(element)).toBe(row(element, KEY));
      expect(revoked).toEqual(created);
    });

    it('goes back to the very row that was pressed when an article is in two sections', async () => {
      const twice = home({ sections: [{ id: ACCESS, label: 'Acceso', articleCount: 1, articles: [offered()] }, { id: BILLING, label: 'Facturación', articleCount: 1, articles: [offered()] }] });
      const { element } = await academy({ 'GET /v1/me/academy': respond.json(twice) });
      await click(element, parts(element, 'article-button')[1]);
      await click(element, part(element, 'back'));
      expect(focused(element)).toBe(parts(element, 'article-button')[1]);
    });

    it('asks «¿Te sirvió?», keeps the answer in sight and lets the customer change it', async () => {
      const { api, element } = await opened();
      // Said to assistive technology, and drawn with a mark: never with a colour alone.
      const pressed = () =>
        ['article-resolved', 'article-unresolved'].map((name) => {
          const answer = part(element, name);
          expect(answer?.querySelector('svg') !== null).toBe(answer?.getAttribute('aria-pressed') === 'true');
          return answer?.getAttribute('aria-pressed');
        });
      expect([text(part(element, 'article-resolved')), text(part(element, 'article-unresolved'))]).toEqual(['Sí', 'No']);
      expect(pressed()).toEqual(['false', 'false']);
      expect([part(element, 'thanks')?.getAttribute('role'), text(part(element, 'thanks'))]).toEqual(['status', '']);
      await click(element, part(element, 'article-resolved'));
      expect(pressed()).toEqual(['true', 'false']);
      expect(text(part(element, 'thanks'))).toBe('Gracias por tu respuesta.');
      await click(element, part(element, 'article-resolved')); // the same answer again says nothing new
      await click(element, part(element, 'article-unresolved'));
      expect(pressed()).toEqual(['false', 'true']);
      expect(readings(api.calls)).toEqual([{ place: 'ACADEMY' }, { place: 'ACADEMY', resolved: true }, { place: 'ACADEMY', resolved: false }]);
    });

    it('asks again in another article', async () => {
      const { element } = await opened();
      await click(element, part(element, 'article-resolved'));
      await click(element, part(element, 'back'));
      await click(element, row(element, INVITE));
      expect(part(element, 'article-resolved')?.getAttribute('aria-pressed')).toBe('false');
      expect(text(part(element, 'thanks'))).toBe('');
    });

    it('says when it is no longer there, with the way back and nothing to answer', async () => {
      const { api, element } = await opened({ [`GET /v1/me/articles/${KEY}`]: respond.problem(404, 'ARTICLE_NOT_FOUND') });
      expect(text(part(element, 'error'))).toContain('Este artículo ya no está disponible.');
      expect(part(element, 'error')?.querySelector('button')).toBeNull();
      expect(part(element, 'article-question')).toBeNull();
      expect(readings(api.calls)).toEqual([]);
      await click(element, part(element, 'back'));
      expect(headings(element)[0]).toBe('H2 Academia Obralia');
    });

    it('is read again on «Reintentar»', async () => {
      const { element } = await opened({ [`GET /v1/me/articles/${KEY}`]: [respond.problem(500, 'INTERNAL_ERROR'), respond.json(article)] });
      await click(element, part(element, 'error')?.querySelector('button'));
      expect(text(part(element, 'article')?.querySelector('strong'))).toBe('tu perfil');
    });
  });

  describe('the article the page asks for', () => {
    it('opens with `article-id`, without taking the focus of the page', async () => {
      const events = recordEvents('tasuke:article-opened');
      const { api, element } = await academy({}, { 'article-id': KEY });
      expect(headings(element)[0]).toBe('H2 Cambiar la clave');
      expect(focused(element)).toBeNull();
      expect(events).toEqual([{ type: 'tasuke:article-opened', detail: { articleId: KEY } }]);
      expect(readings(api.calls)).toEqual([{ place: 'ACADEMY' }]);
      await click(element, part(element, 'back'));
      expect(headings(element)[0]).toBe('H2 Academia Obralia');
    });

    it('is named by its kind until its title is known', async () => {
      const { element } = await academy({ [`GET /v1/me/articles/${KEY}`]: never }, { 'article-id': KEY });
      expect(part(element, 'article')?.getAttribute('aria-label')).toBe('Artículo');
      expect(shadow(element).querySelector('#article-title')).toBeNull();
      expect(part(element, 'skeleton')).not.toBeNull();
    });

    it('changes and leaves with the property, as when the customer uses the buttons of the browser', async () => {
      const { element } = await academy();
      await click(element, row(element, KEY));
      const events = recordEvents('tasuke:article-opened', 'tasuke:article-closed');
      element.articleId = INVITE;
      await settle(element);
      expect(headings(element)[0]).toBe('H2 Invite someone');
      element.articleId = undefined;
      await settle(element);
      expect(headings(element)[0]).toBe('H2 Academia Obralia');
      expect(focused(element)).toBe(row(element, KEY)); // the focus was inside: it goes back to what the customer had pressed
      expect(events.map(({ type, detail }) => [type, detail])).toEqual([
        ['tasuke:article-closed', { articleId: KEY }],
        ['tasuke:article-opened', { articleId: INVITE }],
        ['tasuke:article-closed', { articleId: INVITE }],
      ]);
    });

    it('opens from the address of the page, once', async () => {
      window.history.replaceState(null, '', `/ayuda?tab=2&tasuke-article=${KEY}`);
      const { element } = await academy();
      expect(headings(element)[0]).toBe('H2 Cambiar la clave');
      await click(element, part(element, 'back'));
      expect(window.location.search).toContain(KEY); // the address is the page's: the element never writes it
      element.remove();
      document.body.append(element);
      await settle(element);
      expect(headings(element)[0]).toBe('H2 Academia Obralia');
    });

    it('says who sees what is opened over the article, also over one that a link opens (§10)', async () => {
      window.history.replaceState(null, '', `/?tasuke-article=${KEY}`);
      const { element } = await academy();
      const [note, ...others] = parts(element, 'note');
      expect(text(note)).toBe('El equipo de soporte puede ver qué artículos abres y si te sirvieron.');
      expect(others).toEqual([]);
      const card = part(element, 'article');
      if (note === undefined || card === null) throw new Error('No note or no article');
      expect(note.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    it('prefers `article-id` to the address', async () => {
      window.history.replaceState(null, '', `/?tasuke-article=${KEY}`);
      const { element } = await academy({}, { 'article-id': INVITE });
      expect(headings(element)[0]).toBe('H2 Invite someone');
    });

    it.each(['..', '../academy', 'x', `${KEY}/images/${IMAGE}`, ` `])('never asks the API for what cannot be an article: «%s»', async (value) => {
      window.history.replaceState(null, '', `/?tasuke-article=${encodeURIComponent(value)}`);
      const { api, element } = await academy();
      expect(paths(api.calls)).toEqual(['/v1/me/academy']);
      if (value.trim() !== '') expect(text(part(element, 'error'))).toContain('Este artículo ya no está disponible.');
      else expect(headings(element)[0]).toBe('H2 Academia Obralia');
    });
  });

  describe('another connection', () => {
    it('starts over with another product, whose articles are others', async () => {
      const { api, element } = await academy();
      await search(element, 'clave');
      await click(element, row(element, KEY));
      const events = recordEvents('tasuke:article-closed');
      element.setAttribute('product-key', 'prod-2');
      await settle(element);
      expect(headings(element)[0]).toBe('H2 Academia Obralia');
      expect(field(element)?.value).toBe('');
      expect(events).toEqual([{ type: 'tasuke:article-closed', detail: { articleId: KEY } }]);
      expect(paths(api.calls).filter((path) => path === '/v1/me/academy')).toHaveLength(2);
    });

    it('opens the article the page names together with the other product', async () => {
      const { element } = await academy();
      await click(element, row(element, KEY));
      element.productKey = 'prod-2';
      element.articleId = INVITE;
      await settle(element);
      expect(headings(element)[0]).toBe('H2 Invite someone');
    });

    it('reads the open article again for another customer of the same product', async () => {
      const { api, element } = await academy();
      await click(element, row(element, KEY));
      element.getToken = () => 'another-token';
      await settle(element);
      expect(headings(element)[0]).toBe('H2 Cambiar la clave');
      expect(paths(api.calls).filter((path) => path === `/v1/me/articles/${KEY}`)).toHaveLength(2);
    });

    it('drops what the last one answers late', async () => {
      const { answer, waiting } = held();
      const { element } = await academy({ 'GET /v1/me/academy': [answer, () => respond.json(home({ name: 'La otra' }))] });
      element.setAttribute('product-key', 'prod-2');
      await settle(element);
      waiting[0]?.(respond.json(home()));
      await settle(element);
      expect(headings(element)[0]).toBe('H2 La otra');
    });

    it('works for a group of products with its key', async () => {
      const { api, element } = await academy({}, { 'group-key': 'group-1' });
      expect(headings(element)[0]).toBe('H2 Academia Obralia');
      const [, init] = api.fetch.mock.calls[api.calls.findIndex(({ path }) => path === '/v1/me/academy')] ?? [];
      expect(new Headers(init?.headers).get('group-key')).toBe('group-1');
      await click(element, row(element, KEY));
      expect(readings(api.calls)).toEqual([{ place: 'ACADEMY' }]);
    });
  });

  it('gives the sections and topics it draws ids of their own', async () => {
    const { element } = await academy({ [`GET /v1/me/academy/sections/${ACCESS}`]: respond.json({ ...section, topics: [...section.topics, { id: INVOICES, name: 'Facturas', depth: 1, articles: [offered()] }] }) });
    await click(element, part(element, 'all-articles'));
    const seen = [...shadow(element).querySelectorAll('[id]')].map((node) => node.id);
    expect(new Set(seen).size).toBe(seen.length);
  });
});
