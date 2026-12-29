import { afterEach, describe, expect, it, vi } from 'vitest';
import '../academy.js';
import '../new-ticket.js';
import type { TasukeAcademy } from '../academy.js';
import type { TasukeNewTicket } from '../new-ticket.js';
import { click, focused, held, ids, mount, part, parts, respond, settle, shadow, stubApi, text } from './support.js';
import type { StubbedCall } from './support.js';

const id = (last: string) => `0198f0c1-7b2e-7c3a-9d41-5a6e2f8b${last}`;
const [KEY, OTHER, ACCESS, COURSE] = [id('1e01'), id('1e02'), id('2a01'), id('3a01')];
const listed = (articleId: string, title: string, language = 'es') => ({ id: articleId, title, summary: `Sobre ${title}.`, language, minutes: 2, completion: null });
const inSpanish = { ...listed(KEY, 'Recuperar la clave'), text: 'Abre tu perfil.', number: 4, languages: ['es', 'en'], exam: null, givesCertificate: false, videos: [], section: { id: ACCESS, label: 'Acceso' } };
const inEnglish = { ...inSpanish, title: 'Recover your password', language: 'en', text: 'Open your profile.', number: 6 };
const byLanguage = (es: unknown, en: unknown) => (call: StubbedCall) => respond.json(call.path.includes('language=en') ? en : es);
const home = { name: 'Academia', courses: [], current: null, sections: [{ id: ACCESS, label: 'Acceso', articleCount: 2 }], learningPaths: [], certificateCount: 0, companyProgress: false };
const section = { id: ACCESS, label: 'Acceso', articles: [listed(KEY, 'Recuperar la clave'), listed(OTHER, 'Invite someone', 'en')], topics: [] };
const nothingSaid = () => new Response(null, { status: 204 });
const routes = (overrides: Parameters<typeof stubApi>[0] = {}) => ({
  'GET /v1/me/academy': respond.json(home),
  [`GET /v1/me/academy/sections/${ACCESS}`]: respond.json(section),
  [`GET /v1/me/articles/${KEY}`]: byLanguage(inSpanish, inEnglish),
  [`PUT /v1/me/articles/${KEY}/reading`]: nothingSaid,
  [`POST /v1/me/articles/${KEY}/completion`]: respond.json({ completedAt: '2027-01-03T15:00:00.000Z', updated: false }),
  ...overrides,
});

const readings = (calls: readonly StubbedCall[]) => calls.filter((call) => call.path.endsWith('/reading')).map((call) => call.body);
const choices = (element: Element) => parts(element, 'article-language');
const pressed = (element: Element) => choices(element).map((button) => [text(button), button.getAttribute('aria-pressed'), button.getAttribute('lang')]);
/** The selector as it is while nobody touches it: the language on screen, which opens the list of the others. */
const current = (element: Element) => part(element, 'article-language-current') as HTMLElement;
const listShown = (element: Element) => [part(element, 'article-language-list')?.hasAttribute('hidden') === false, current(element).getAttribute('aria-expanded')];
const key = async (element: TasukeAcademy, name: string): Promise<KeyboardEvent> => {
  const event = new KeyboardEvent('keydown', { key: name, bubbles: true, composed: true, cancelable: true });
  focused(element)?.dispatchEvent(event);
  await settle(element);
  return event;
};
const title = (element: Element) => text(shadow(element).querySelector('#article-title'));

afterEach(() => {
  document.body.replaceChildren();
  localStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** ADR-0172 §2, §3, §5: the article in the academy, its selector and its mark. */
describe('an article of the academy in several languages', () => {
  const open = async (overrides: Parameters<typeof stubApi>[0] = {}, attributes: Record<string, string> = {}) => {
    const api = stubApi(routes(overrides));
    const element = await mount<TasukeAcademy>('tasuke-academy', { 'article-id': KEY, ...attributes });
    return { api, element };
  };

  it('asks for the reading language in what it reads', async () => {
    const { api, element } = await open({}, { lang: 'en' });
    expect(api.urls).toContain('GET /v1/me/academy?language=en');
    expect(api.urls).toContain(`GET /v1/me/articles/${KEY}?language=en`);
    expect(title(element)).toBe('Recover your password');
  });

  it('offers each version with its own name and a decorative flag, the one being read marked', async () => {
    const { element } = await open();
    expect(pressed(element)).toEqual([['Español', 'true', 'es'], ['English', 'false', 'en']]);
    expect(part(element, 'article-language-list')?.getAttribute('aria-label')).toBe('Idioma del artículo');
    expect(choices(element).map((button) => button.querySelector('svg')?.getAttribute('aria-hidden'))).toEqual(['true', 'true']);
    expect(part(element, 'article')?.querySelector('[part~="article-language-mark"]')).toBeNull();
  });

  it('is one control with the language on screen, which opens the list and gives the focus back (ADR-0172 §3)', async () => {
    const { element } = await open();
    expect([text(current(element)), listShown(element)]).toEqual(['Idioma del artículo: Español', [false, 'false']]);
    expect(current(element).querySelector('[lang="es"]')?.textContent).toBe('Español');
    await click(element, current(element));
    expect([listShown(element), focused(element)]).toEqual([[true, 'true'], choices(element)[0]]);
    await key(element, 'ArrowDown');
    expect(focused(element)).toBe(choices(element)[1]);
    await key(element, 'ArrowDown'); // the last one
    expect(focused(element)).toBe(choices(element)[1]);
    await key(element, 'ArrowUp');
    expect(focused(element)).toBe(choices(element)[0]);
    const outside = vi.fn();
    document.body.addEventListener('keydown', outside);
    expect((await key(element, 'Escape')).defaultPrevented).toBe(true); // it closes the list, never the panel around it
    expect([listShown(element), focused(element), outside.mock.calls]).toEqual([[false, 'false'], current(element), []]);
    document.body.removeEventListener('keydown', outside);
    expect((await key(element, 'Escape')).defaultPrevented).toBe(false);
  });

  it('folds the list once the customer goes on with something else, and keeps it while they are in it', async () => {
    const { element } = await open();
    await click(element, current(element));
    const leave = async (to: Element | null) => {
      focused(element)?.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: to }));
      await settle(element);
    };
    await leave(choices(element)[1] ?? null);
    expect(listShown(element)).toEqual([true, 'true']);
    await leave(part(element, 'complete'));
    expect(listShown(element)).toEqual([false, 'false']);
  });

  it('offers none for a single version, and marks it when it is not the reading one', async () => {
    const { element } = await open({ [`GET /v1/me/articles/${KEY}`]: respond.json({ ...inSpanish, languages: ['es'] }) }, { lang: 'en' });
    expect(choices(element)).toEqual([]);
    expect(text(part(element, 'article-language-mark'))).toBe('In Spanish');
    expect(part(element, 'article')?.getAttribute('lang')).toBe('es');
  });

  it('reads the same article in the chosen language, in place, without another reading nor losing the answer', async () => {
    const { api, element } = await open();
    await click(element, part(element, 'article-resolved'));
    await click(element, current(element));
    await click(element, choices(element)[1]);
    expect([title(element), text(part(element, 'article-body'))]).toEqual(['Recover your password', 'Open your profile.']);
    expect(pressed(element).map(([, on]) => on)).toEqual(['false', 'true']);
    expect([listShown(element), focused(element), text(current(element))]).toEqual([[false, 'false'], current(element), 'Idioma del artículo: English']);
    expect(element.getAttribute('article-id')).toBe(KEY);
    expect(part(element, 'article-resolved')?.getAttribute('aria-pressed')).toBe('true');
    expect(readings(api.calls)).toEqual([
      { place: 'ACADEMY', language: 'es' },
      { place: 'ACADEMY', resolved: true, language: 'es' },
    ]);
    expect(localStorage.getItem('tasuke.widget.article-language:prod-1')).toBe('en');
    // The interface stays as it was.
    expect(text(part(element, 'complete'))).toBe('Marcar como leído');
  });

  it('completes the publication on screen, in its language', async () => {
    const { api, element } = await open();
    await click(element, choices(element)[1]);
    await click(element, part(element, 'complete'));
    expect(api.calls.find((call) => call.path.endsWith('/completion'))?.body).toEqual({ number: 6, language: 'en' });
  });

  it('goes back to lists read in the chosen language', async () => {
    const { api, element } = await open();
    api.urls.length = 0;
    await click(element, choices(element)[1]);
    expect(api.urls).toContain('GET /v1/me/academy?language=en');
  });

  it('keeps the article on screen, says why and keeps no choice when the read fails', async () => {
    const { element } = await open({ [`GET /v1/me/articles/${KEY}`]: [respond.json(inSpanish), respond.problem(500, 'INTERNAL_ERROR')] });
    await click(element, choices(element)[1]);
    expect(title(element)).toBe('Recuperar la clave');
    expect(part(element, 'article-language-error')?.getAttribute('role')).toBe('alert');
    expect(text(part(element, 'article-language-error'))).not.toBe('');
    expect(pressed(element).map(([, on]) => on)).toEqual(['true', 'false']);
    expect(localStorage.getItem('tasuke.widget.article-language:prod-1')).toBeNull();
  });

  it('never lets a late answer replace a newer choice', async () => {
    const later = held();
    const { element } = await open({ [`GET /v1/me/articles/${KEY}`]: [respond.json(inSpanish), later.answer] });
    await click(element, choices(element)[1]);
    await click(element, choices(element)[0]);
    later.waiting[0]?.(respond.json(inEnglish));
    await settle(element);
    expect(title(element)).toBe('Recuperar la clave');
    expect(localStorage.getItem('tasuke.widget.article-language:prod-1')).toBe('es');
  });

  it('marks in a list what comes in another language than the reading one, and only that', async () => {
    stubApi(routes());
    const element = await mount<TasukeAcademy>('tasuke-academy');
    await click(element, part(element, 'topic-button'));
    expect(parts(element, 'article-button').map(text)).toEqual(['Recuperar la clave 2 min', 'Invite someone En inglés 2 min']);
    expect(parts(element, 'article-language-mark').map((mark) => mark.querySelector('svg.flag')?.getAttribute('aria-hidden'))).toEqual(['true']);
  });
});

/** ADR-0172 §2, §3: the article over the new ticket form, and those suggested. */
describe('the new ticket form with articles in several languages', () => {
  const offered = [
    { id: KEY, title: 'Recuperar la clave', summary: 'Pasos.', language: 'es' },
    { id: OTHER, title: 'Invite someone', summary: 'Steps.', language: 'en' },
  ];
  const form = async (overrides: Parameters<typeof stubApi>[0] = {}, attributes: Record<string, string> = {}) => {
    const api = stubApi({
      'GET /v1/me/topics': respond.json({ items: [{ id: ids.a, name: 'Acceso', parentTopicId: null, depth: 1 }] }),
      'GET /v1/me/form': respond.json({ fields: [], topics: [], suggestsArticles: true }),
      'POST /v1/me/article-suggestions': respond.json({ items: offered }),
      'POST /v1/me/article-suggestions/shown': nothingSaid,
      ...routes(),
      ...overrides,
    });
    const element = await mount<TasukeNewTicket>('tasuke-new-ticket', attributes);
    const select = shadow(element).querySelector<HTMLSelectElement>('#topic-1') as HTMLSelectElement;
    select.value = ids.a;
    select.dispatchEvent(new Event('change'));
    await settle(element);
    await click(element, part(element, 'articles-toggle'));
    return { api, element };
  };

  it('asks for suggestions in the reading language and marks the ones in another', async () => {
    localStorage.setItem('tasuke.widget.article-language:prod-1', 'en');
    const { api, element } = await form({}, { lang: 'es' });
    expect(api.calls.find((call) => call.path.endsWith('/article-suggestions'))?.body).toMatchObject({ language: 'en' });
    expect(parts(element, 'article-button').map((row) => text(row.querySelector('[part~="article-language-mark"]')))).toEqual(['En español', '']);
    expect(part(element, 'article-language-mark')?.querySelector('svg.flag')?.getAttribute('aria-hidden')).toBe('true');
  });

  it('switches the open article, and the choice reaches another element of the page at once', async () => {
    stubApi(routes());
    const academy = await mount<TasukeAcademy>('tasuke-academy', { 'article-id': KEY });
    const { element } = await form();
    await click(element, parts(element, 'article-button')[0]);
    (shadow(element).activeElement as HTMLElement | null)?.blur(); // happy-dom breaks with a focus in another shadow root
    vi.spyOn(HTMLElement.prototype, 'focus').mockImplementation(() => undefined);
    await click(element, choices(element)[1]);
    await settle(academy);
    expect([title(element), title(academy)]).toEqual(['Recover your password', 'Recover your password']);
  });
});

/** ADR-0172 §5, §6: courses and the exam. */
describe('a course and an exam in another language', () => {
  const walk = {
    id: COURSE,
    title: 'Primeros pasos',
    description: 'Lo del primer día.',
    audience: null,
    minutes: 6,
    language: 'es',
    completedCount: 0,
    finishedAt: null,
    exam: { questionCount: 1, passMark: 100, passedAt: null },
    givesCertificate: false,
    certificateLook: null,
    sections: [],
    articles: [listed(KEY, 'Recover your password', 'en')],
  };
  const summary = { id: COURSE, title: walk.title, description: walk.description, audience: null, minutes: 6, language: 'es', articleCount: 1, completedCount: 0, finishedAt: null, exam: walk.exam, givesCertificate: false };
  const exam = (language: string, text_: string) => ({
    id: COURSE,
    kind: 'COURSE',
    title: walk.title,
    language,
    number: 2,
    attempt: 1,
    attemptsLeft: 3,
    attemptsPerDay: 3,
    needed: 1,
    questionCount: 1,
    passedAt: null,
    hasCertificate: false,
    nextAttemptAt: null,
    last: null,
    questions: [{ id: ids.m1, kind: 'TRUE_FALSE', text: text_, options: [] }],
  });
  const go = async (attributes: Record<string, string>, asked: unknown) => {
    const api = stubApi({
      'GET /v1/me/academy': respond.json({ ...home, courses: [summary] }),
      [`GET /v1/me/courses/${COURSE}`]: respond.json(walk),
      [`GET /v1/me/exams/${COURSE}`]: respond.json(asked),
      [`POST /v1/me/exams/${COURSE}/attempts`]: respond.json(asked),
    });
    const element = await mount<TasukeAcademy>('tasuke-academy', attributes);
    await click(element, parts(element, 'menu-item')[1]);
    return { api, element };
  };

  it('marks a course that comes in the original, on its row and on its page, with its language', async () => {
    const { element } = await go({ lang: 'en' }, exam('es', '¿Sí?'));
    const row = part(element, 'course-button') as HTMLElement;
    expect(text(row.querySelector('[part~="article-language-mark"]'))).toBe('In Spanish');
    expect(row.querySelector('.article-title')?.getAttribute('lang')).toBe('es');
    await click(element, row);
    expect(text(part(element, 'header'))).toContain('In Spanish');
    expect(shadow(element).querySelector('h2 [lang="es"]')?.textContent).toBe('Primeros pasos');
  });

  const answers = (element: Element) => parts(element, 'option').map(text);

  it('says «Verdadero» and «Falso» in the language the exam came in, marks it and sends it with the attempt', async () => {
    const { api, element } = await go({ lang: 'en' }, exam('es', '¿Sí?'));
    await click(element, part(element, 'course-button'));
    await click(element, part(element, 'course-exam'));
    expect(answers(element)).toEqual(['Verdadero', 'Falso']);
    expect(text(part(element, 'article-language-mark'))).toBe('In Spanish');
    shadow(element).querySelector<HTMLInputElement>('input[type="radio"]')?.click();
    await settle(element);
    await click(element, part(element, 'next-question'));
    await click(element, part(element, 'send-answers'));
    expect(api.calls.find((call) => call.method === 'POST')?.body).toMatchObject({ language: 'es' });
  });

  it('reads the course and the exam again when the reading language changes, keeping what was chosen', async () => {
    const api = stubApi({
      'GET /v1/me/academy': respond.json({ ...home, courses: [summary] }),
      [`GET /v1/me/courses/${COURSE}`]: byLanguage(walk, { ...walk, title: 'First steps', language: 'en' }),
      [`GET /v1/me/exams/${COURSE}`]: byLanguage(exam('es', '¿Sí?'), exam('en', 'Yes?')),
    });
    const element = await mount<TasukeAcademy>('tasuke-academy', { lang: 'es' });
    await click(element, parts(element, 'menu-item')[1]);
    await click(element, part(element, 'course-button'));
    await click(element, part(element, 'course-exam'));
    shadow(element).querySelector<HTMLInputElement>('input[type="radio"]')?.click();
    await settle(element);
    element.setAttribute('lang', 'en');
    await settle(element);
    expect(text(shadow(element).querySelector('#exam-step'))).toBe('Yes?');
    expect(parts(element, 'option').map(text)).toEqual(['True', 'False']);
    expect(shadow(element).querySelector<HTMLInputElement>('input[type="radio"]')?.checked).toBe(true);
    expect(api.urls).toContain(`GET /v1/me/courses/${COURSE}?language=en`);
    await click(element, part(element, 'back'));
    expect(text(shadow(element).querySelector('h2'))).toBe('First steps');
  });

  it('drops what was chosen when the exam changed and comes back in the original: nothing says that it asks the same', async () => {
    const api = stubApi({
      'GET /v1/me/academy': respond.json({ ...home, courses: [summary] }),
      [`GET /v1/me/courses/${COURSE}`]: respond.json(walk),
      [`GET /v1/me/exams/${COURSE}`]: [respond.json(exam('en', 'Does it expire?')), respond.json({ ...exam('es', '¿No vence?'), number: 3 })],
      [`POST /v1/me/exams/${COURSE}/attempts`]: respond.problem(409, 'EXAM_CHANGED'),
    });
    const element = await mount<TasukeAcademy>('tasuke-academy', { lang: 'en' });
    await click(element, parts(element, 'menu-item')[1]);
    await click(element, part(element, 'course-button'));
    await click(element, part(element, 'course-exam'));
    shadow(element).querySelector<HTMLInputElement>('input[type="radio"]')?.click();
    await settle(element);
    await click(element, part(element, 'next-question'));
    await click(element, part(element, 'send-answers'));
    expect(api.calls.filter((call) => call.method === 'POST')).toHaveLength(1);
    expect(text(shadow(element).querySelector('#exam-step'))).toBe('¿No vence?');
    expect(shadow(element).querySelector<HTMLInputElement>('input[type="radio"]')?.checked).toBe(false);
  });

  it('says True and False in an exam in English under a Spanish interface, with no mark for who reads in English', async () => {
    localStorage.setItem('tasuke.widget.article-language:prod-1', 'en');
    const { element } = await go({ lang: 'es' }, exam('en', 'Yes?'));
    await click(element, part(element, 'course-button'));
    await click(element, part(element, 'course-exam'));
    expect(answers(element)).toEqual(['True', 'False']);
    expect(part(element, 'article-language-mark')).toBeNull();
  });
});
