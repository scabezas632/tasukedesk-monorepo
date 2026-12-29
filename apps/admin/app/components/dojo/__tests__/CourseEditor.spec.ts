// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ArticleListItem, Course } from '@tasuke/sdk';
import es from '../../../../i18n/locales/es.json';
import { besideAnswer, noExam } from '../../../test-support/exam';
import type { CourseActions } from '../../../utils/courses';
import { toasts } from '../../../utils/toasts';
import CourseEditor from '../CourseEditor.vue';

const copy = es.dojo.course;
const ANA = { agentId: 'a1', displayName: 'Ana' };
const article = (id: string, title: string, status: ArticleListItem['status'] = 'PUBLISHED'): ArticleListItem => ({ id, title, status, topicIds: [], language: 'es', hasDraft: false, publishedAt: null, updatedAt: '', updatedBy: null, review: null, translations: [] });
const ARTICLES = [article('x1', 'Entrar'), article('x2', 'Tu perfil'), article('x3', 'Cobros', 'DRAFT'), article('x4', 'Vieja', 'ARCHIVED')];
const course = (overrides: Partial<Course> = {}): Course => ({ id: 'r1', productId: 'p1', status: 'DRAFT', title: 'Primeros pasos', description: 'Para empezar', articleIds: ['x1', 'x2'], certificate: false, language: 'es', translations: [], sections: [], version: 3, updatedAt: '2026-12-24T12:00:00.000Z', updatedBy: ANA, ...overrides });

let calls: { [K in keyof CourseActions]: ReturnType<typeof vi.fn<CourseActions[K]>> };
/** What the cards beside the course read by themselves: who completed it, and its exam. */
const api = vi.fn((url: string) => Promise.resolve(besideAnswer(url)));
beforeEach(() => {
  api.mockReset();
  api.mockImplementation((url: string) => Promise.resolve(besideAnswer(url)));
  toasts.value = [];
  calls = {
    read: vi.fn(() => Promise.resolve(course({ version: 4 }))),
    create: vi.fn(() => Promise.resolve({ ok: true as const, id: 'r9', version: 1 })),
    save: vi.fn(() => Promise.resolve({ ok: true as const, version: 4 })),
    change: vi.fn(() => Promise.resolve({ ok: true as const, version: 5 })),
  };
  vi.stubGlobal('useApi', () => api);
});
let mounted: Array<{ unmount: () => void }> = [];
afterEach(() => {
  for (const wrapper of mounted) wrapper.unmount();
  mounted = [];
  vi.unstubAllGlobals();
});

const NuxtLink = { props: ['to'], template: '<a :href="String(to)"><slot /></a>' };
const TOPICS = [{ id: 't1', productId: 'p1', name: 'Acceso', parentTopicId: null, depth: 1, archived: false }];
async function make(open?: Course, articles: ArticleListItem[] = ARTICLES, academyName: string | null = 'Academia', more: Record<string, unknown> = {}) {
  const wrapper = mount(CourseEditor, { props: { course: open, productId: 'p1', productName: 'Mesa de ayuda', academyName, articles, topics: TOPICS, actions: calls, ...more }, global: { stubs: { NuxtLink } }, attachTo: document.body });
  mounted.push(wrapper);
  await flushPromises();
  return wrapper;
}
type W = Awaited<ReturnType<typeof make>>;
const field = (wrapper: W, part: string) => wrapper.get<HTMLInputElement>(`[data-part="${part}"] input, [data-part="${part}"] textarea`);
const press = async (wrapper: W, part: string): Promise<void> => {
  await wrapper.get(`[data-part="${part}"]`).trigger('click');
  await flushPromises();
};
const submit = async (wrapper: W): Promise<void> => {
  await wrapper.get('form').trigger('submit');
  await flushPromises();
};
/** The titles of the course, in its order. */
const order = (wrapper: W): string[] => wrapper.findAll('[data-part="course-article-title"]').map((title) => title.text());
/** Presses the button of an article by its accessible name, which has its title. */
const on = async (wrapper: W, key: 'moveUp' | 'moveDown' | 'removeOf' | 'addOf', title: string): Promise<void> => {
  await wrapper.get(`button[aria-label="${copy[key].replace('{title}', title)}"]`).trigger('click');
  await flushPromises();
};
/** The buttons that open the search of articles, between the steps and after the last one. */
const inserts = (wrapper: W) => wrapper.findAll<HTMLButtonElement>('[data-part="course-insert"]');
/** Opens the search after the last article and picks one of it. */
const add = async (wrapper: W, title: string): Promise<void> => {
  await inserts(wrapper).at(-1)!.trigger('click');
  await on(wrapper, 'addOf', title);
};
const certificate = (wrapper: W) => wrapper.get('[data-part="certificate"] [role="switch"]');
const has = (wrapper: W, part: string): boolean => wrapper.find(`[data-part="${part}"]`).exists();

describe('building a new course (ADR-0170 §5)', () => {
  it('saves a draft with only a title, and tells the page where it is', async () => {
    const wrapper = await make();
    expect(wrapper.emitted('dirty')).toEqual([[false]]);
    await submit(wrapper);
    expect(calls.create).not.toHaveBeenCalled();
    expect(wrapper.get('[data-part="course-title"]').text()).toContain(es.dojo.article.reasons.REQUIRED);
    expect(document.activeElement).toBe(field(wrapper, 'course-title').element);
    await field(wrapper, 'course-title').setValue('Primeros pasos');
    expect(wrapper.emitted('dirty')!.at(-1)).toEqual([true]);
    await submit(wrapper);
    expect(calls.create).toHaveBeenCalledExactlyOnceWith('p1', { title: 'Primeros pasos', description: '', articleIds: [], certificate: false, language: 'es', translations: [] });
    expect(wrapper.emitted('dirty')!.at(-1)).toEqual([false]);
    expect(wrapper.emitted('created')).toEqual([['r9']]);
  });

  it('says what is missing before it is published, and publishes it whole', async () => {
    const wrapper = await make();
    await field(wrapper, 'course-title').setValue('Primeros pasos');
    await press(wrapper, 'course-publish');
    expect(wrapper.get('[data-part="course-description"]').text()).toContain(es.dojo.article.reasons.REQUIRED);
    expect(wrapper.get('[data-part="course-articles-error"]').text()).toContain(copy.articlesReasons.REQUIRED);
    expect(calls.create).not.toHaveBeenCalled();
    await field(wrapper, 'course-description').setValue('Para\nempezar');
    await add(wrapper, 'Cobros');
    await add(wrapper, 'Entrar');
    await press(wrapper, 'course-publish');
    expect(calls.create).toHaveBeenCalledExactlyOnceWith('p1', { title: 'Primeros pasos', description: 'Para empezar', articleIds: ['x3', 'x1'], certificate: false, language: 'es', translations: [] });
    expect(calls.change).toHaveBeenCalledExactlyOnceWith('r9', 'publish', 1);
    expect(wrapper.emitted('created')).toEqual([['r9']]);
  });

  it('keeps the draft that was saved when it could not be published, and says why', async () => {
    calls.change.mockResolvedValue({ ok: false, code: 'INVALID_COURSE', field: 'articleIds', reason: 'NONE_PUBLISHED' });
    const wrapper = await make();
    await field(wrapper, 'course-title').setValue('Primeros pasos');
    await field(wrapper, 'course-description').setValue('Para empezar');
    await add(wrapper, 'Cobros');
    await press(wrapper, 'course-publish');
    expect(toasts.value.map((toast) => [toast.kind, toast.message])).toEqual([['error', copy.articlesReasons.NONE_PUBLISHED]]);
    expect(wrapper.emitted('created')).toEqual([['r9']]);
  });
});

describe('the certificate of whoever completes it (ADR-0170 §7)', () => {
  it('is one more step, a switch that says to whom it goes, and is saved with the rest', async () => {
    const wrapper = await make(course());
    expect(certificate(wrapper).attributes('aria-checked')).toBe('false');
    expect(certificate(wrapper).attributes('aria-label')).toBe(es.dojo.certificate.label.course);
    expect(wrapper.get('[data-part="certificate"]').text()).toContain(copy.certificateStep);
    expect(wrapper.get('[data-part="certificate"]').text()).toContain(copy.certificateHint);
    // ADR-0170 §7: nobody watches who takes it, and the panel says so.
    expect(copy.certificateHint).toContain('no quién estaba frente a la pantalla');
    await certificate(wrapper).trigger('click');
    expect(wrapper.emitted('dirty')!.at(-1)).toEqual([true]);
    expect(calls.save).not.toHaveBeenCalled();
    await submit(wrapper);
    expect(calls.save).toHaveBeenCalledExactlyOnceWith('r1', 3, { title: 'Primeros pasos', description: 'Para empezar', articleIds: ['x1', 'x2'], certificate: true, language: 'es', translations: [] });
  });

  it('says that nobody gets one while the academy has no name', async () => {
    const wrapper = await make(course({ certificate: true }), ARTICLES, null);
    expect(wrapper.get('[data-part="certificate-no-name"]').text()).toBe(es.dojo.certificate.noName);
    await certificate(wrapper).trigger('click');
    expect(has(wrapper, 'certificate-no-name')).toBe(false);
    expect(has(await make(course({ certificate: true })), 'certificate-no-name')).toBe(false);
  });
});

describe('the articles of a course, in their order', () => {
  it('moves them one place, says where each went, and keeps the focus on the article that moved', async () => {
    const wrapper = await make(course({ articleIds: ['x1', 'x2', 'x3'] }));
    expect(order(wrapper)).toEqual(['Entrar', 'Tu perfil', 'Cobros']);
    await on(wrapper, 'moveUp', 'Cobros');
    expect(order(wrapper)).toEqual(['Entrar', 'Cobros', 'Tu perfil']);
    expect(wrapper.get('[data-part="course-moved"]').text()).toBe('«Cobros» quedó en el lugar 2 de 3.');
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Subir «Cobros»');
    await on(wrapper, 'moveUp', 'Cobros'); // it is the first now, and has no way up
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Bajar «Cobros»');
    expect(wrapper.get('button[aria-label="Subir «Cobros»"]').attributes('disabled')).toBeDefined();
    expect(wrapper.get('button[aria-label="Bajar «Tu perfil»"]').attributes('disabled')).toBeDefined();
    await submit(wrapper);
    expect(calls.save).toHaveBeenCalledExactlyOnceWith('r1', 3, { title: 'Primeros pasos', description: 'Para empezar', articleIds: ['x3', 'x1', 'x2'], certificate: false, language: 'es', translations: [] });
  });

  it('removes one without losing the focus, and offers it again', async () => {
    const wrapper = await make(course());
    await on(wrapper, 'removeOf', 'Entrar');
    expect(order(wrapper)).toEqual(['Tu perfil']);
    expect(wrapper.get('[data-part="course-moved"]').text()).toBe('«Entrar» ya no está en el curso.');
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Quitar «Tu perfil»');
    await on(wrapper, 'removeOf', 'Tu perfil');
    expect(wrapper.text()).toContain(copy.noArticles);
    expect(inserts(wrapper).map((button) => button.text())).toEqual([copy.insertFirst]);
    expect(document.activeElement).toBe(inserts(wrapper)[0]!.element);
    await inserts(wrapper)[0]!.trigger('click');
    expect(wrapper.findAll('[data-part="course-candidate-title"]').map((title) => title.text())).toEqual(['Entrar', 'Tu perfil', 'Cobros']);
  });

  it('adds between two steps at that place, says where, and takes the focus to the new one', async () => {
    const wrapper = await make(course());
    expect(inserts(wrapper).map((button) => button.text())).toEqual([copy.insertHere, copy.insertAnother]);
    const here = inserts(wrapper)[0]!;
    expect(here.attributes('aria-label')).toBe('Agregar aquí, después de «Entrar»');
    expect(here.attributes('aria-expanded')).toBe('false');
    expect(has(wrapper, 'course-search')).toBe(false);
    await here.trigger('click');
    await flushPromises();
    expect(here.attributes('aria-expanded')).toBe('true');
    expect(wrapper.find(`#${here.attributes('aria-controls')}`).exists()).toBe(true);
    expect(document.activeElement).toBe(field(wrapper, 'course-search').element);
    await on(wrapper, 'addOf', 'Cobros');
    expect(order(wrapper)).toEqual(['Entrar', 'Cobros', 'Tu perfil']);
    expect(has(wrapper, 'course-search')).toBe(false);
    expect(wrapper.get('[data-part="course-moved"]').text()).toBe('Se agregó «Cobros» en el lugar 2 de 3.');
    expect(document.activeElement?.textContent?.trim()).toBe('Cobros');
  });

  it('closes the search with Escape or its button, and gives the focus back to it', async () => {
    const wrapper = await make(course());
    const last = inserts(wrapper).at(-1)!;
    await last.trigger('click');
    await flushPromises();
    await field(wrapper, 'course-search').trigger('keydown', { key: 'Escape' });
    await flushPromises();
    expect(has(wrapper, 'course-search')).toBe(false);
    expect(document.activeElement).toBe(last.element);
    await last.trigger('click');
    await last.trigger('click');
    expect(has(wrapper, 'course-search')).toBe(false);
    expect(order(wrapper)).toEqual(['Entrar', 'Tu perfil']);
  });

  it('opens ready to choose one when the page asks for it', async () => {
    const wrapper = await make(course({ articleIds: [] }), ARTICLES, 'Academia', { adding: true });
    expect(document.activeElement).toBe(field(wrapper, 'course-search').element);
  });

  it('finds what to add by its title, never an archived one nor one it has, and says how many more there are', async () => {
    const many = Array.from({ length: 11 }, (_, at) => article(`m${at}`, `Módulo ${at}`));
    const wrapper = await make(course(), [...ARTICLES, ...many]);
    await inserts(wrapper).at(-1)!.trigger('click');
    const candidates = () => wrapper.findAll('[data-part="course-candidate"]').map((row) => row.get('[data-part="course-candidate-title"]').text());
    expect(candidates()).toHaveLength(8);
    expect(candidates()).not.toContain('Entrar');
    expect(wrapper.get('[data-part="course-candidates-more"]').text()).toBe('Hay 4 más: búscalos por su título.');
    await field(wrapper, 'course-search').setValue('vieja');
    expect(wrapper.text()).toContain(copy.noCandidates);
    await field(wrapper, 'course-search').setValue('MODULO 10');
    expect(candidates()).toEqual(['Módulo 10']);
    await on(wrapper, 'addOf', 'Módulo 10');
    expect(order(wrapper)).toEqual(['Entrar', 'Tu perfil', 'Módulo 10']);
  });

  it('never saves the course with the key that ends a search', async () => {
    const wrapper = await make(course());
    await inserts(wrapper).at(-1)!.trigger('click');
    const enter = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
    field(wrapper, 'course-search').element.dispatchEvent(enter);
    expect(enter.defaultPrevented).toBe(true);
  });

  it('offers none past the fifty a course may have', async () => {
    const many = Array.from({ length: 51 }, (_, at) => article(`m${at}`, `Módulo ${at}`));
    const wrapper = await make(course({ articleIds: many.slice(0, 49).map(({ id }) => id) }), many);
    expect(has(wrapper, 'course-full')).toBe(false);
    await add(wrapper, 'Módulo 49');
    expect(inserts(wrapper)).toHaveLength(0);
    expect(wrapper.get('[data-part="course-full"]').text()).toBe('Un curso tiene como máximo 50 artículos.');
  });

  it('says that the product has nothing to add', async () => {
    const none = await make(undefined, [article('x4', 'Vieja', 'ARCHIVED')]);
    expect(none.text()).toContain('Mesa de ayuda no tiene más artículos para agregar.');
    expect(inserts(none)).toHaveLength(0);
  });

  it('says of each step its topic and its state, with changes not yet published told', async () => {
    const changed = { ...article('x1', 'Entrar'), topicIds: ['t1'], hasDraft: true };
    const wrapper = await make(course(), [changed, article('x2', 'Tu perfil')]);
    const [first, second] = wrapper.findAll('[data-part="course-article"]');
    expect(first!.text()).toContain('Acceso');
    expect(first!.text()).toContain(es.dojo.articles.pending);
    expect(second!.text()).toContain(es.dojo.articles.status.PUBLISHED);
  });

  it('says which ones the customers do not see, and keeps one that no longer exists so it can be removed', async () => {
    const wrapper = await make(course({ articleIds: ['x1', 'x3', 'x4', 'gone'] }));
    const rows = wrapper.findAll('[data-part="course-article"]').map((row) => row.text());
    expect(rows[0]).not.toContain(copy.notSeen);
    expect(rows[1]).toContain(es.dojo.articles.status.DRAFT);
    expect(rows[1]).toContain(copy.notSeen);
    expect(rows[2]).toContain(es.dojo.articles.status.ARCHIVED);
    expect(rows[3]).toContain(copy.unknownArticle);
    expect(wrapper.get('[data-part="course-article-title"]').attributes('href')).toBe('/dojo/articles/x1');
    await on(wrapper, 'removeOf', copy.unknownArticle);
    expect(order(wrapper)).toHaveLength(3);
  });

  it('asks its page for the articles again when somebody else added one it does not have', async () => {
    calls.read.mockResolvedValue(course({ status: 'PUBLISHED', version: 5, articleIds: ['x1', 'new'] }));
    const wrapper = await make(course());
    await press(wrapper, 'course-publish');
    expect(wrapper.emitted('outdated')).toHaveLength(1);
    await wrapper.setProps({ articles: [...ARTICLES, article('new', 'Recién publicado')] });
    expect(order(wrapper)).toEqual(['Entrar', 'Recién publicado']);
  });
});

describe('a course as it goes', () => {
  it('publishes a draft, and then what is saved applies at once', async () => {
    calls.read.mockResolvedValue(course({ status: 'PUBLISHED', version: 5 }));
    const wrapper = await make(course());
    expect(wrapper.get('[data-part="course-note"]').text()).toBe(copy.draftNote);
    expect(wrapper.get('[data-part="course-save"]').text()).toBe(copy.saveDraft);
    await press(wrapper, 'course-publish');
    expect(calls.save).not.toHaveBeenCalled(); // there was nothing to save
    expect(calls.change).toHaveBeenCalledExactlyOnceWith('r1', 'publish', 3);
    expect(toasts.value.map((toast) => toast.message)).toEqual([copy.done.publish]);
    expect(wrapper.get('[data-part="course-status"]').text()).toBe(es.dojo.courses.status.PUBLISHED);
    expect(wrapper.get('[data-part="course-note"]').text()).toBe(copy.publishedNote);
    expect(has(wrapper, 'course-publish')).toBe(false);
    expect(wrapper.get('[data-part="course-save"]').text()).toBe(copy.save);

    await field(wrapper, 'course-description').setValue('');
    await submit(wrapper); // what the customers see must stay whole
    expect(calls.save).not.toHaveBeenCalled();
    await field(wrapper, 'course-description').setValue('Otra');
    await submit(wrapper);
    expect(calls.save).toHaveBeenCalledExactlyOnceWith('r1', 5, { title: 'Primeros pasos', description: 'Otra', articleIds: ['x1', 'x2'], certificate: false, language: 'es', translations: [] });
    expect(wrapper.get('[data-part="course-save-state"]').text()).toBe(copy.savedLive);
  });

  it('saves what was written before publishing it', async () => {
    const wrapper = await make(course());
    await field(wrapper, 'course-title').setValue('Otro título');
    await press(wrapper, 'course-publish');
    expect(calls.save).toHaveBeenCalledExactlyOnceWith('r1', 3, { title: 'Otro título', description: 'Para empezar', articleIds: ['x1', 'x2'], certificate: false, language: 'es', translations: [] });
    expect(calls.change).toHaveBeenCalledExactlyOnceWith('r1', 'publish', 4);
  });

  it('keeps what was typed while it was being published, still to be saved', async () => {
    calls.read.mockResolvedValue(course({ status: 'PUBLISHED', version: 5 }));
    const answer = Promise.withResolvers<{ ok: true; version: number }>();
    calls.change.mockReturnValue(answer.promise);
    const wrapper = await make(course());
    await press(wrapper, 'course-publish');
    await field(wrapper, 'course-title').setValue('Primer día');
    await on(wrapper, 'removeOf', 'Entrar');
    answer.resolve({ ok: true, version: 5 });
    await flushPromises();
    expect([field(wrapper, 'course-title').element.value, order(wrapper)]).toEqual(['Primer día', ['Tu perfil']]);
    expect(wrapper.get('[data-part="course-status"]').text()).toBe(es.dojo.courses.status.PUBLISHED);
    expect(wrapper.emitted('dirty')!.at(-1)).toEqual([true]);
    await submit(wrapper);
    expect(calls.save).toHaveBeenCalledExactlyOnceWith('r1', 5, { title: 'Primer día', description: 'Para empezar', articleIds: ['x2'], certificate: false, language: 'es', translations: [] });
  });

  it('asks before archiving, and says that the customers stop seeing it and their progress stays', async () => {
    const wrapper = await make(course({ status: 'PUBLISHED' }));
    await press(wrapper, 'course-archive');
    expect(wrapper.get('dialog[open]').text()).toContain(copy.archiveDialog.published);
    expect(wrapper.get('dialog[open]').text()).toContain(copy.archiveDialog.text);
    expect(calls.change).not.toHaveBeenCalled();
    calls.read.mockResolvedValue(course({ status: 'ARCHIVED', version: 6 }));
    await wrapper.get('dialog[open] form').trigger('submit');
    await flushPromises();
    expect(calls.change).toHaveBeenCalledExactlyOnceWith('r1', 'archive', 3);
    expect(wrapper.find('dialog[open]').exists()).toBe(false);
    expect(wrapper.find('[data-part="course-title"]').exists()).toBe(false);
    expect(wrapper.get('h1').text()).toBe('Primeros pasos');
    expect(certificate(wrapper).attributes('disabled')).toBeDefined();
    expect(inserts(wrapper)).toHaveLength(0);
    expect(wrapper.get('[data-part="course-note"]').text()).toBe(copy.archivedNote);
    expect(order(wrapper)).toEqual(['Entrar', 'Tu perfil']);
    calls.read.mockResolvedValue(course({ version: 7 }));
    await press(wrapper, 'course-restore');
    expect(calls.change).toHaveBeenLastCalledWith('r1', 'restore', 6);
    expect(field(wrapper, 'course-title').element.value).toBe('Primeros pasos');
  });

  it('names who completed it once it was published', async () => {
    expect(has(await make(course()), 'completers')).toBe(false);
    expect(has(await make(course({ status: 'PUBLISHED' })), 'completers')).toBe(true);
    expect(has(await make(course({ status: 'ARCHIVED' })), 'completers')).toBe(true);
  });

  it('says beside its field what the API refused, in words, and asks for the articles as they are now', async () => {
    calls.save.mockResolvedValue({ ok: false, code: 'INVALID_COURSE', field: 'articleIds', reason: 'INVALID' });
    const wrapper = await make(course());
    await field(wrapper, 'course-title').setValue('Otro título');
    await submit(wrapper);
    expect(wrapper.get('[data-part="course-articles-error"]').text()).toContain(copy.articlesReasons.INVALID);
    expect(wrapper.emitted('outdated')).toHaveLength(1);
    calls.save.mockResolvedValue({ ok: false, code: 'COURSE_ARCHIVED' });
    await submit(wrapper);
    expect(wrapper.get('[data-part="course-error"]').text()).toContain(es.errors.COURSE_ARCHIVED);
  });
});

describe('two people in one course', () => {
  const theirs = () => course({ version: 9, title: 'El de ellos', articleIds: ['x2'], certificate: true, updatedBy: { agentId: 'a2', displayName: 'Luis' } });
  const stale = { ok: false as const, code: 'CONCURRENT_MODIFICATION' };

  it('keeps what the second one changed beside what is saved, and saves it over only when they say so', async () => {
    calls.save.mockResolvedValueOnce(stale);
    calls.read.mockResolvedValue(theirs());
    const wrapper = await make(course());
    await field(wrapper, 'course-title').setValue('El mío');
    await submit(wrapper);
    const notice = wrapper.get('[data-part="course-conflict"]');
    expect(document.activeElement).toBe(notice.element); // a long list may have it out of sight
    expect(notice.text()).toContain(copy.conflict.title);
    expect(notice.text()).toContain('Luis');
    expect(notice.get('details').text()).toContain('El de ellos');
    expect(notice.get('details').text()).toContain('Tu perfil');
    expect(notice.get('details').text()).toContain(copy.conflict.certificate);
    expect(field(wrapper, 'course-title').element.value).toBe('El mío');
    await press(wrapper, 'course-keep-mine');
    expect(calls.save).toHaveBeenLastCalledWith('r1', 9, { title: 'El mío', description: 'Para empezar', articleIds: ['x1', 'x2'], certificate: false, language: 'es', translations: [] });
    expect(has(wrapper, 'course-conflict')).toBe(false);
  });

  it('puts what is saved in its place when they choose it', async () => {
    calls.save.mockResolvedValueOnce(stale);
    calls.read.mockResolvedValue(theirs());
    const wrapper = await make(course());
    await field(wrapper, 'course-title').setValue('El mío');
    await submit(wrapper);
    await press(wrapper, 'course-use-saved');
    expect(field(wrapper, 'course-title').element.value).toBe('El de ellos');
    expect(order(wrapper)).toEqual(['Tu perfil']);
    expect(certificate(wrapper).attributes('aria-checked')).toBe('true');
    expect(wrapper.emitted('dirty')!.at(-1)).toEqual([false]);
  });

  it('never publishes a course the editor has not seen: it shows the latest and asks to look again', async () => {
    calls.change.mockResolvedValueOnce(stale);
    calls.read.mockResolvedValue(theirs());
    const wrapper = await make(course());
    await press(wrapper, 'course-publish');
    expect(calls.change).toHaveBeenCalledTimes(1);
    expect(wrapper.get('[data-part="course-moved-on"]').text()).toBe(copy.conflict.updated);
    expect(document.activeElement).toBe(wrapper.get('[data-part="course-moved-on"]').element);
    expect(field(wrapper, 'course-title').element.value).toBe('El de ellos');
  });

  it('does not offer to save over a course that was archived meanwhile', async () => {
    calls.save.mockResolvedValueOnce(stale);
    calls.read.mockResolvedValue({ ...theirs(), status: 'ARCHIVED' });
    const wrapper = await make(course());
    await field(wrapper, 'course-title').setValue('El mío');
    await submit(wrapper);
    expect(wrapper.get('[data-part="course-conflict"]').text()).toContain(copy.conflict.archived);
    expect(has(wrapper, 'course-keep-mine')).toBe(false);
  });
});

describe('the exam of a course (ADR-0170 §6)', () => {
  const exam = (overrides: object = {}) => ({ ...noExam('COURSE', 'r1'), version: 2, enabled: true, passMark: 75, questions: Array.from({ length: 4 }, (_, at) => ({ id: `q${at}`, kind: 'TRUE_FALSE', text: 't', options: [], answer: true, reviewArticleId: 'x1', asked: 0, missed: 0 })), articles: [{ id: 'x1', title: 'Entrar', published: true }], ...overrides });
  const answering = (found: object) => api.mockImplementation((url: string) => Promise.resolve(url.includes('/exams/') ? (found as never) : besideAnswer(url)));
  const step = (wrapper: W) => wrapper.get('[data-part="exam-card"]');

  it('is a step after the articles, with how many right answers pass it, once the course is saved, and read again after each save', async () => {
    expect(has(await make(), 'exam-card')).toBe(false);
    answering(exam());
    const wrapper = await make(course());
    expect(step(wrapper).text()).toContain('4 preguntas, se aprueba con 3 correctas');
    const link = wrapper.get('[data-part="exam-open"]');
    expect([link.attributes('href'), link.text(), link.attributes('aria-label')]).toEqual(['/dojo/courses/r1/exam', es.dojo.exam.step.edit, es.dojo.exam.card.open]);
    const read = (): number => api.mock.calls.filter(([url]) => url === '/api/knowledge/exams/course/r1').length;
    expect(read()).toBe(1);
    await field(wrapper, 'course-title').setValue('Otro título');
    await submit(wrapper);
    expect(read()).toBe(2);
  });

  it('says that there is none, and offers to add it', async () => {
    const wrapper = await make(course());
    expect(step(wrapper).text()).toContain(es.dojo.exam.card.none);
    expect(wrapper.get('[data-part="exam-open"]').text()).toBe(es.dojo.exam.step.add);
  });

  it('says that it is off, and which questions are left with nowhere to be reviewed', async () => {
    answering(exam({ enabled: false, articles: [] }));
    const wrapper = await make(course());
    expect(step(wrapper).get('[data-part="exam-status"]').text()).toBe(es.common.stateTag.off);
    expect(step(wrapper).get('[data-part="exam-unreviewed"]').text()).toContain('4 preguntas se repasaban');
  });
});

describe('the bar of the editor', () => {
  it('leads back to the courses and says the state and how many completed it', async () => {
    api.mockImplementation((url: string) => Promise.resolve(url.includes('/completions') ? { total: 3, items: [], nextCursor: null } : besideAnswer(url)));
    const wrapper = await make(course({ status: 'PUBLISHED' }));
    expect(wrapper.get('[data-part="back"]').attributes('href')).toBe('/dojo/courses');
    expect(wrapper.get('[data-part="course-finishers"]').text()).toBe('3 personas lo completaron');
    expect(wrapper.get('h1').text()).toBe('Primeros pasos');
  });

  it('says that nobody completed a published one, and nothing for a draft', async () => {
    expect((await make(course({ status: 'PUBLISHED' }))).get('[data-part="course-finishers"]').text()).toBe(es.dojo.courses.nobody);
    expect(has(await make(course()), 'course-finishers')).toBe(false);
    expect(has(await make(), 'course-finishers')).toBe(false);
  });

  it('names the product only when it is told to', async () => {
    expect(has(await make(course()), 'context')).toBe(false);
    expect((await make(course(), ARTICLES, 'Academia', { context: 'Pagos' })).get('[data-part="context"]').text()).toBe('Pagos');
  });
});

describe('how the customer sees it', () => {
  const preview = (wrapper: W) => wrapper.get('[data-part="course-preview"]');
  const listed = (wrapper: W) => preview(wrapper).findAll('li').map((item) => item.get('[data-part="preview-title"]').text());

  it('shows what is written, with only what the customers read now, changing while it is edited', async () => {
    const wrapper = await make(course({ articleIds: ['x1', 'x3', 'x2'], certificate: true, language: 'es', translations: [] }));
    expect(listed(wrapper)).toEqual(['Entrar', 'Tu perfil']);
    expect(preview(wrapper).text()).toContain('2 artículos y certificado');
    await field(wrapper, 'course-title').setValue('Primer día');
    await on(wrapper, 'removeOf', 'Entrar');
    expect(preview(wrapper).text()).toContain('Primer día');
    expect(listed(wrapper)).toEqual(['Tu perfil']);
    expect(preview(wrapper).find('a, button, input, [tabindex]').exists()).toBe(false);
  });

  it('ends with the exam while it is asked for, and with no certificate while the academy has no name', async () => {
    api.mockImplementation((url: string) => Promise.resolve(url.includes('/exams/') ? ({ ...noExam('COURSE', 'r1'), enabled: true, questions: [{ id: 'q', kind: 'TRUE_FALSE', text: 't', options: [], answer: true, reviewArticleId: 'x1', translations: [], asked: 0, missed: 0 }] } as never) : besideAnswer(url)));
    const wrapper = await make(course({ certificate: true }), ARTICLES, null);
    expect(listed(wrapper)).toEqual(['Entrar', 'Tu perfil', es.dojo.courses.exam]);
    expect(preview(wrapper).text()).toContain('2 artículos y un examen');
  });
});

/** ADR-0172 §5: a title and a description in each language, over one order of articles. */
describe('a course in another language', () => {
  const english = { language: 'en' as const, title: 'First steps', description: 'To begin' };
  const tab = (wrapper: W, name: string) => wrapper.findAll('[role="tab"]').find((one) => one.text().includes(name))!;
  const go = async (wrapper: W, name: string): Promise<void> => {
    await tab(wrapper, name).trigger('click');
    await flushPromises();
  };
  const preview = (wrapper: W): string => wrapper.get('[data-part="course-preview"]').text();

  it('is written beside what it says in the original, and told of once both are there', async () => {
    const wrapper = await make(course({ status: 'PUBLISHED' }));
    expect([tab(wrapper, 'English').text(), has(wrapper, 'course-translation-note')]).toEqual([expect.stringContaining(es.dojo.languages.missing), false]);
    await go(wrapper, 'English');
    expect(field(wrapper, 'course-title').element.value).toBe('');
    expect(wrapper.get('[data-part="course-original"]').text()).toBe('En español: Primeros pasos');
    expect(wrapper.get('[data-part="course-translation-note"]').text()).toContain('ve el curso en español hasta que');
    await field(wrapper, 'course-title').setValue('First steps');
    expect(tab(wrapper, 'English').text()).toContain(es.dojo.languages.partial);
    await field(wrapper, 'course-description').setValue('To begin');
    expect([tab(wrapper, 'English').text(), wrapper.get('[data-part="course-translation-note"]').text()]).toEqual(['English', expect.stringContaining('ve este título y esta descripción')]);
    expect([preview(wrapper).includes('First steps'), order(wrapper)]).toEqual([true, ['Entrar', 'Tu perfil']]);
    await submit(wrapper);
    expect(calls.save).toHaveBeenLastCalledWith('r1', 3, { title: 'Primeros pasos', description: 'Para empezar', articleIds: ['x1', 'x2'], certificate: false, language: 'es', translations: [english] });
    expect(wrapper.emitted('dirty')!.at(-1)).toEqual([false]);
    await go(wrapper, 'Español');
    expect([field(wrapper, 'course-title').element.value, preview(wrapper).includes('Primeros pasos')]).toEqual(['Primeros pasos', true]);
  });

  it('that is new is of the language it is written in', async () => {
    const wrapper = await make();
    await go(wrapper, 'English');
    await field(wrapper, 'course-title').setValue('First steps');
    await submit(wrapper);
    expect(calls.create).toHaveBeenCalledExactlyOnceWith('p1', { title: 'First steps', description: '', articleIds: [], certificate: false, language: 'en', translations: [] });
  });

  it('takes the agent to the language of what is wrong', async () => {
    const wrapper = await make(course({ title: '', translations: [{ ...english, title: 'x'.repeat(121) }] }));
    await go(wrapper, 'English');
    await submit(wrapper);
    expect([tab(wrapper, 'Español').attributes('aria-selected'), document.activeElement === field(wrapper, 'course-title').element]).toEqual(['true', true]);
    await field(wrapper, 'course-title').setValue('Primeros pasos');
    await submit(wrapper);
    expect([tab(wrapper, 'English').attributes('aria-selected'), wrapper.get('[data-part="course-title"]').text(), calls.save.mock.calls.length]).toEqual(['true', expect.stringContaining(es.dojo.article.reasons.TOO_LONG), 0]);
  });

  it('says what the API refuses of it, and what somebody else wrote', async () => {
    calls.save.mockResolvedValueOnce({ ok: false, code: 'INVALID_COURSE', field: 'translations', reason: 'INVALID' });
    const wrapper = await make(course({ translations: [english] }));
    await field(wrapper, 'course-title').setValue('Otra');
    await submit(wrapper);
    expect(wrapper.get('[data-part="course-error"]').text()).toBe('Revisa el título y la descripción en inglés.');
    calls.save.mockResolvedValueOnce({ ok: false, code: 'CONCURRENT_MODIFICATION' });
    calls.read.mockResolvedValueOnce(course({ version: 9, translations: [{ ...english, title: 'First day' }] }));
    await submit(wrapper);
    expect(wrapper.get('[data-part="course-conflict"]').text()).toContain('First day');
  });

  it('is read in each when it is archived', async () => {
    const wrapper = await make(course({ status: 'ARCHIVED', translations: [english] }));
    await go(wrapper, 'English');
    expect(wrapper.get('h1').text()).toBe('First steps');
    expect((await make(course({ status: 'ARCHIVED' }))).find('[role="tablist"]').exists()).toBe(false);
  });
});
