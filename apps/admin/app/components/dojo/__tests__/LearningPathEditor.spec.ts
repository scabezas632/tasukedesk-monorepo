// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ArticleListItem, LearningPath } from '@tasuke/sdk';
import es from '../../../../i18n/locales/es.json';
import { besideAnswer } from '../../../test-support/exam';
import type { LearningPathActions } from '../../../utils/learning-paths';
import { toasts } from '../../../utils/toasts';
import LearningPathEditor from '../LearningPathEditor.vue';

const copy = es.dojo.path;
const ANA = { agentId: 'a1', displayName: 'Ana' };
const article = (id: string, title: string, status: ArticleListItem['status'] = 'PUBLISHED'): ArticleListItem => ({ id, title, status, topicIds: [], language: 'es', hasDraft: false, publishedAt: null, updatedAt: '', updatedBy: null, review: null });
const ARTICLES = [article('x1', 'Entrar'), article('x2', 'Tu perfil'), article('x3', 'Cobros', 'DRAFT'), article('x4', 'Vieja', 'ARCHIVED')];
const path = (overrides: Partial<LearningPath> = {}): LearningPath => ({ id: 'r1', productId: 'p1', status: 'DRAFT', title: 'Primeros pasos', description: 'Para empezar', articleIds: ['x1', 'x2'], certificate: false, version: 3, updatedAt: '2026-12-24T12:00:00.000Z', updatedBy: ANA, ...overrides });

let calls: { [K in keyof LearningPathActions]: ReturnType<typeof vi.fn<LearningPathActions[K]>> };
/** What the cards beside the path read by themselves: who completed it, and its exam. */
const api = vi.fn((url: string) => Promise.resolve(besideAnswer(url)));
beforeEach(() => {
  api.mockClear();
  toasts.value = [];
  calls = {
    read: vi.fn(() => Promise.resolve(path({ version: 4 }))),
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
async function make(open?: LearningPath, articles: ArticleListItem[] = ARTICLES, academyName: string | null = 'Academia') {
  const wrapper = mount(LearningPathEditor, { props: { path: open, productId: 'p1', productName: 'Mesa de ayuda', academyName, articles, actions: calls }, global: { stubs: { NuxtLink } }, attachTo: document.body });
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
/** The titles of the path, in its order. */
const order = (wrapper: W): string[] => wrapper.findAll('[data-part="path-article-title"]').map((title) => title.text());
/** Presses the button of an article by its accessible name, which has its title. */
const on = async (wrapper: W, key: 'moveUp' | 'moveDown' | 'removeOf' | 'addOf', title: string): Promise<void> => {
  await wrapper.get(`button[aria-label="${copy[key].replace('{title}', title)}"]`).trigger('click');
  await flushPromises();
};
const has = (wrapper: W, part: string): boolean => wrapper.find(`[data-part="${part}"]`).exists();

describe('building a new learning path (ADR-0170 §5)', () => {
  it('saves a draft with only a title, and tells the page where it is', async () => {
    const wrapper = await make();
    expect(wrapper.emitted('dirty')).toEqual([[false]]);
    await submit(wrapper);
    expect(calls.create).not.toHaveBeenCalled();
    expect(wrapper.get('[data-part="path-title"]').text()).toContain(es.dojo.article.reasons.REQUIRED);
    expect(document.activeElement).toBe(field(wrapper, 'path-title').element);
    await field(wrapper, 'path-title').setValue('Primeros pasos');
    expect(wrapper.emitted('dirty')!.at(-1)).toEqual([true]);
    await submit(wrapper);
    expect(calls.create).toHaveBeenCalledExactlyOnceWith('p1', { title: 'Primeros pasos', description: '', articleIds: [], certificate: false });
    expect(wrapper.emitted('dirty')!.at(-1)).toEqual([false]);
    expect(wrapper.emitted('created')).toEqual([['r9']]);
  });

  it('says what is missing before it is published, and publishes it whole', async () => {
    const wrapper = await make();
    await field(wrapper, 'path-title').setValue('Primeros pasos');
    await press(wrapper, 'path-publish');
    expect(wrapper.get('[data-part="path-description"]').text()).toContain(es.dojo.article.reasons.REQUIRED);
    expect(wrapper.get('[data-part="path-articles-error"]').text()).toContain(copy.articlesReasons.REQUIRED);
    expect(calls.create).not.toHaveBeenCalled();
    await field(wrapper, 'path-description').setValue('Para\nempezar');
    await on(wrapper, 'addOf', 'Cobros');
    await on(wrapper, 'addOf', 'Entrar');
    await press(wrapper, 'path-publish');
    expect(calls.create).toHaveBeenCalledExactlyOnceWith('p1', { title: 'Primeros pasos', description: 'Para empezar', articleIds: ['x3', 'x1'], certificate: false });
    expect(calls.change).toHaveBeenCalledExactlyOnceWith('r9', 'publish', 1);
    expect(wrapper.emitted('created')).toEqual([['r9']]);
  });

  it('keeps the draft that was saved when it could not be published, and says why', async () => {
    calls.change.mockResolvedValue({ ok: false, code: 'INVALID_LEARNING_PATH', field: 'articleIds', reason: 'NONE_PUBLISHED' });
    const wrapper = await make();
    await field(wrapper, 'path-title').setValue('Primeros pasos');
    await field(wrapper, 'path-description').setValue('Para empezar');
    await on(wrapper, 'addOf', 'Cobros');
    await press(wrapper, 'path-publish');
    expect(toasts.value.map((toast) => [toast.kind, toast.message])).toEqual([['error', copy.articlesReasons.NONE_PUBLISHED]]);
    expect(wrapper.emitted('created')).toEqual([['r9']]);
  });
});

describe('the certificate of whoever completes it (ADR-0170 §7)', () => {
  it('is offered with what it proves, and saved with the rest', async () => {
    const wrapper = await make(path());
    expect(field(wrapper, 'certificate').element.checked).toBe(false);
    expect(wrapper.get('[data-part="certificate"]').text()).toBe(es.dojo.certificate.label.path);
    expect(wrapper.get('[data-part="certificate-option"]').text()).toContain(es.dojo.certificate.hint.path);
    await field(wrapper, 'certificate').setValue(true);
    expect(wrapper.emitted('dirty')!.at(-1)).toEqual([true]);
    await submit(wrapper);
    expect(calls.save).toHaveBeenCalledExactlyOnceWith('r1', 3, { title: 'Primeros pasos', description: 'Para empezar', articleIds: ['x1', 'x2'], certificate: true });
  });

  it('says that nobody gets one while the academy has no name', async () => {
    const wrapper = await make(path({ certificate: true }), ARTICLES, null);
    expect(wrapper.get('[data-part="certificate-no-name"]').text()).toBe(es.dojo.certificate.noName);
    await field(wrapper, 'certificate').setValue(false);
    expect(has(wrapper, 'certificate-no-name')).toBe(false);
    expect(has(await make(path({ certificate: true })), 'certificate-no-name')).toBe(false);
  });
});

describe('the articles of a path, in their order', () => {
  it('moves them one place, says where each went, and keeps the focus on the article that moved', async () => {
    const wrapper = await make(path({ articleIds: ['x1', 'x2', 'x3'] }));
    expect(order(wrapper)).toEqual(['Entrar', 'Tu perfil', 'Cobros']);
    await on(wrapper, 'moveUp', 'Cobros');
    expect(order(wrapper)).toEqual(['Entrar', 'Cobros', 'Tu perfil']);
    expect(wrapper.get('[data-part="path-moved"]').text()).toBe('«Cobros» quedó en el lugar 2 de 3.');
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Subir «Cobros»');
    await on(wrapper, 'moveUp', 'Cobros'); // it is the first now, and has no way up
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Bajar «Cobros»');
    expect(wrapper.get('button[aria-label="Subir «Cobros»"]').attributes('disabled')).toBeDefined();
    expect(wrapper.get('button[aria-label="Bajar «Tu perfil»"]').attributes('disabled')).toBeDefined();
    await submit(wrapper);
    expect(calls.save).toHaveBeenCalledExactlyOnceWith('r1', 3, { title: 'Primeros pasos', description: 'Para empezar', articleIds: ['x3', 'x1', 'x2'], certificate: false });
  });

  it('removes one without losing the focus, and offers it again', async () => {
    const wrapper = await make(path());
    await on(wrapper, 'removeOf', 'Entrar');
    expect(order(wrapper)).toEqual(['Tu perfil']);
    expect(wrapper.get('[data-part="path-moved"]').text()).toBe('«Entrar» ya no está en la ruta.');
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Quitar «Tu perfil»');
    await on(wrapper, 'removeOf', 'Tu perfil');
    expect(wrapper.text()).toContain(copy.noArticles);
    expect(document.activeElement).toBe(field(wrapper, 'path-search').element);
    expect(wrapper.findAll('[data-part="path-candidate"]').map((row) => row.text())).toEqual([expect.stringContaining('Entrar'), expect.stringContaining('Tu perfil'), expect.stringContaining('Cobros')]);
  });

  it('finds what to add by its title, never an archived one nor one it has, and says how many more there are', async () => {
    const many = Array.from({ length: 11 }, (_, at) => article(`m${at}`, `Módulo ${at}`));
    const wrapper = await make(path(), [...ARTICLES, ...many]);
    const candidates = () => wrapper.findAll('[data-part="path-candidate"]').map((row) => row.get('[data-part="path-candidate-title"]').text());
    expect(candidates()).toHaveLength(8);
    expect(candidates()).not.toContain('Entrar');
    expect(wrapper.get('[data-part="path-candidates-more"]').text()).toBe('Hay 4 más: búscalos por su título.');
    await field(wrapper, 'path-search').setValue('vieja');
    expect(wrapper.text()).toContain(copy.noCandidates);
    await field(wrapper, 'path-search').setValue('MODULO 10');
    expect(candidates()).toEqual(['Módulo 10']);
    await on(wrapper, 'addOf', 'Módulo 10');
    expect(order(wrapper)).toEqual(['Entrar', 'Tu perfil', 'Módulo 10']);
    expect(wrapper.get('[data-part="path-moved"]').text()).toBe('«Módulo 10» se agregó al final.');
    expect(document.activeElement).toBe(field(wrapper, 'path-search').element);
  });

  it('goes on to the next one of a search, and never saves the path with the key that ends a search', async () => {
    const wrapper = await make(path({ articleIds: [] }), [article('m1', 'Módulo 1'), article('m2', 'Módulo 2'), article('m3', 'Módulo 3'), article('x1', 'Entrar')]);
    await field(wrapper, 'path-search').setValue('modulo');
    const enter = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
    field(wrapper, 'path-search').element.dispatchEvent(enter);
    expect(enter.defaultPrevented).toBe(true);
    await on(wrapper, 'addOf', 'Módulo 2');
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Agregar «Módulo 3»');
    await on(wrapper, 'addOf', 'Módulo 3');
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Agregar «Módulo 1»');
    await on(wrapper, 'addOf', 'Módulo 1'); // none is left of that search: the rest is offered again
    expect(field(wrapper, 'path-search').element.value).toBe('');
    expect(wrapper.findAll('[data-part="path-candidate-title"]').map((title) => title.text())).toEqual(['Entrar']);
  });

  it('offers none past the fifty a path may have', async () => {
    const many = Array.from({ length: 51 }, (_, at) => article(`m${at}`, `Módulo ${at}`));
    const wrapper = await make(path({ articleIds: many.slice(0, 49).map(({ id }) => id) }), many);
    expect(has(wrapper, 'path-full')).toBe(false);
    await on(wrapper, 'addOf', 'Módulo 49');
    expect(has(wrapper, 'path-search')).toBe(false);
    expect(wrapper.get('[data-part="path-full"]').text()).toBe('Una ruta tiene como máximo 50 artículos.');
  });

  it('says that the product has nothing to add', async () => {
    const none = await make(undefined, [article('x4', 'Vieja', 'ARCHIVED')]);
    expect(none.text()).toContain('Mesa de ayuda no tiene más artículos para agregar.');
    expect(has(none, 'path-search')).toBe(false);
    const last = await make(undefined, [article('x1', 'Entrar')]);
    await on(last, 'addOf', 'Entrar'); // the focus stays in the articles
    expect(document.activeElement).toBe(last.get('[data-part="path-articles"]').element);
  });

  it('says which ones the customers do not see, and keeps one that no longer exists so it can be removed', async () => {
    const wrapper = await make(path({ articleIds: ['x1', 'x3', 'x4', 'gone'] }));
    const rows = wrapper.findAll('[data-part="path-article"]').map((row) => row.text());
    expect(rows[0]).not.toContain(copy.notSeen);
    expect(rows[1]).toContain(es.dojo.articles.status.DRAFT);
    expect(rows[1]).toContain(copy.notSeen);
    expect(rows[2]).toContain(es.dojo.articles.status.ARCHIVED);
    expect(rows[3]).toContain(copy.unknownArticle);
    expect(wrapper.get('[data-part="path-article-title"]').attributes('href')).toBe('/dojo/articles/x1');
    await on(wrapper, 'removeOf', copy.unknownArticle);
    expect(order(wrapper)).toHaveLength(3);
  });

  it('asks its page for the articles again when somebody else added one it does not have', async () => {
    calls.read.mockResolvedValue(path({ status: 'PUBLISHED', version: 5, articleIds: ['x1', 'new'] }));
    const wrapper = await make(path());
    await press(wrapper, 'path-publish');
    expect(wrapper.emitted('outdated')).toHaveLength(1);
    await wrapper.setProps({ articles: [...ARTICLES, article('new', 'Recién publicado')] });
    expect(order(wrapper)).toEqual(['Entrar', 'Recién publicado']);
  });
});

describe('a learning path as it goes', () => {
  it('publishes a draft, and then what is saved applies at once', async () => {
    calls.read.mockResolvedValue(path({ status: 'PUBLISHED', version: 5 }));
    const wrapper = await make(path());
    expect(wrapper.get('[data-part="path-note"]').text()).toBe(copy.draftNote);
    expect(wrapper.get('[data-part="path-save"]').text()).toBe(copy.saveDraft);
    await press(wrapper, 'path-publish');
    expect(calls.save).not.toHaveBeenCalled(); // there was nothing to save
    expect(calls.change).toHaveBeenCalledExactlyOnceWith('r1', 'publish', 3);
    expect(toasts.value.map((toast) => toast.message)).toEqual([copy.done.publish]);
    expect(wrapper.get('[data-part="path-status"]').text()).toBe(es.dojo.paths.status.PUBLISHED);
    expect(wrapper.get('[data-part="path-note"]').text()).toBe(copy.publishedNote);
    expect(has(wrapper, 'path-publish')).toBe(false);
    expect(wrapper.get('[data-part="path-save"]').text()).toBe(copy.save);

    await field(wrapper, 'path-description').setValue('');
    await submit(wrapper); // what the customers see must stay whole
    expect(calls.save).not.toHaveBeenCalled();
    await field(wrapper, 'path-description').setValue('Otra');
    await submit(wrapper);
    expect(calls.save).toHaveBeenCalledExactlyOnceWith('r1', 5, { title: 'Primeros pasos', description: 'Otra', articleIds: ['x1', 'x2'], certificate: false });
    expect(wrapper.get('[data-part="path-save-state"]').text()).toBe(copy.savedLive);
  });

  it('saves what was written before publishing it', async () => {
    const wrapper = await make(path());
    await field(wrapper, 'path-title').setValue('Otro título');
    await press(wrapper, 'path-publish');
    expect(calls.save).toHaveBeenCalledExactlyOnceWith('r1', 3, { title: 'Otro título', description: 'Para empezar', articleIds: ['x1', 'x2'], certificate: false });
    expect(calls.change).toHaveBeenCalledExactlyOnceWith('r1', 'publish', 4);
  });

  it('keeps what was typed while it was being published, still to be saved', async () => {
    calls.read.mockResolvedValue(path({ status: 'PUBLISHED', version: 5 }));
    const answer = Promise.withResolvers<{ ok: true; version: number }>();
    calls.change.mockReturnValue(answer.promise);
    const wrapper = await make(path());
    await press(wrapper, 'path-publish');
    await field(wrapper, 'path-title').setValue('Primer día');
    await on(wrapper, 'removeOf', 'Entrar');
    answer.resolve({ ok: true, version: 5 });
    await flushPromises();
    expect([field(wrapper, 'path-title').element.value, order(wrapper)]).toEqual(['Primer día', ['Tu perfil']]);
    expect(wrapper.get('[data-part="path-status"]').text()).toBe(es.dojo.paths.status.PUBLISHED);
    expect(wrapper.emitted('dirty')!.at(-1)).toEqual([true]);
    await submit(wrapper);
    expect(calls.save).toHaveBeenCalledExactlyOnceWith('r1', 5, { title: 'Primer día', description: 'Para empezar', articleIds: ['x2'], certificate: false });
  });

  it('asks before archiving, and says that the customers stop seeing it and their progress stays', async () => {
    const wrapper = await make(path({ status: 'PUBLISHED' }));
    await press(wrapper, 'path-archive');
    expect(wrapper.get('dialog[open]').text()).toContain(copy.archiveDialog.published);
    expect(wrapper.get('dialog[open]').text()).toContain(copy.archiveDialog.text);
    expect(calls.change).not.toHaveBeenCalled();
    calls.read.mockResolvedValue(path({ status: 'ARCHIVED', version: 6 }));
    await wrapper.get('dialog[open] form').trigger('submit');
    await flushPromises();
    expect(calls.change).toHaveBeenCalledExactlyOnceWith('r1', 'archive', 3);
    expect(wrapper.find('dialog[open]').exists()).toBe(false);
    expect(wrapper.find('[data-part="path-title"] input').exists()).toBe(false);
    expect(wrapper.get('[data-part="path-note"]').text()).toBe(copy.archivedNote);
    expect(order(wrapper)).toEqual(['Entrar', 'Tu perfil']);
    calls.read.mockResolvedValue(path({ version: 7 }));
    await press(wrapper, 'path-restore');
    expect(calls.change).toHaveBeenLastCalledWith('r1', 'restore', 6);
    expect(field(wrapper, 'path-title').element.value).toBe('Primeros pasos');
  });

  it('names who completed it once it was published', async () => {
    expect(has(await make(path()), 'completers')).toBe(false);
    expect(has(await make(path({ status: 'PUBLISHED' })), 'completers')).toBe(true);
    expect(has(await make(path({ status: 'ARCHIVED' })), 'completers')).toBe(true);
  });

  it('says beside its field what the API refused, in words, and asks for the articles as they are now', async () => {
    calls.save.mockResolvedValue({ ok: false, code: 'INVALID_LEARNING_PATH', field: 'articleIds', reason: 'INVALID' });
    const wrapper = await make(path());
    await field(wrapper, 'path-title').setValue('Otro título');
    await submit(wrapper);
    expect(wrapper.get('[data-part="path-articles-error"]').text()).toContain(copy.articlesReasons.INVALID);
    expect(wrapper.emitted('outdated')).toHaveLength(1);
    calls.save.mockResolvedValue({ ok: false, code: 'LEARNING_PATH_ARCHIVED' });
    await submit(wrapper);
    expect(wrapper.get('[data-part="path-error"]').text()).toContain(es.errors.LEARNING_PATH_ARCHIVED);
  });
});

describe('two people in one path', () => {
  const theirs = () => path({ version: 9, title: 'El de ellos', articleIds: ['x2'], certificate: true, updatedBy: { agentId: 'a2', displayName: 'Luis' } });
  const stale = { ok: false as const, code: 'CONCURRENT_MODIFICATION' };

  it('keeps what the second one changed beside what is saved, and saves it over only when they say so', async () => {
    calls.save.mockResolvedValueOnce(stale);
    calls.read.mockResolvedValue(theirs());
    const wrapper = await make(path());
    await field(wrapper, 'path-title').setValue('El mío');
    await submit(wrapper);
    const notice = wrapper.get('[data-part="path-conflict"]');
    expect(notice.text()).toContain(copy.conflict.title);
    expect(notice.text()).toContain('Luis');
    expect(notice.get('details').text()).toContain('El de ellos');
    expect(notice.get('details').text()).toContain('Tu perfil');
    expect(notice.get('details').text()).toContain(copy.conflict.certificate);
    expect(field(wrapper, 'path-title').element.value).toBe('El mío');
    await press(wrapper, 'path-keep-mine');
    expect(calls.save).toHaveBeenLastCalledWith('r1', 9, { title: 'El mío', description: 'Para empezar', articleIds: ['x1', 'x2'], certificate: false });
    expect(has(wrapper, 'path-conflict')).toBe(false);
  });

  it('puts what is saved in its place when they choose it', async () => {
    calls.save.mockResolvedValueOnce(stale);
    calls.read.mockResolvedValue(theirs());
    const wrapper = await make(path());
    await field(wrapper, 'path-title').setValue('El mío');
    await submit(wrapper);
    await press(wrapper, 'path-use-saved');
    expect(field(wrapper, 'path-title').element.value).toBe('El de ellos');
    expect(order(wrapper)).toEqual(['Tu perfil']);
    expect(field(wrapper, 'certificate').element.checked).toBe(true);
    expect(wrapper.emitted('dirty')!.at(-1)).toEqual([false]);
  });

  it('never publishes a path the editor has not seen: it shows the latest and asks to look again', async () => {
    calls.change.mockResolvedValueOnce(stale);
    calls.read.mockResolvedValue(theirs());
    const wrapper = await make(path());
    await press(wrapper, 'path-publish');
    expect(calls.change).toHaveBeenCalledTimes(1);
    expect(wrapper.get('[data-part="path-moved-on"]').text()).toBe(copy.conflict.updated);
    expect(field(wrapper, 'path-title').element.value).toBe('El de ellos');
  });

  it('does not offer to save over a path that was archived meanwhile', async () => {
    calls.save.mockResolvedValueOnce(stale);
    calls.read.mockResolvedValue({ ...theirs(), status: 'ARCHIVED' });
    const wrapper = await make(path());
    await field(wrapper, 'path-title').setValue('El mío');
    await submit(wrapper);
    expect(wrapper.get('[data-part="path-conflict"]').text()).toContain(copy.conflict.archived);
    expect(has(wrapper, 'path-keep-mine')).toBe(false);
  });
});

describe('the exam of a learning path (ADR-0170 §6)', () => {
  it('is told beside it once it is saved, a draft too, and read again after each save', async () => {
    expect(has(await make(), 'exam-card')).toBe(false);
    const wrapper = await make(path());
    expect(wrapper.get('[data-part="exam-open"]').attributes('href')).toBe('/dojo/paths/r1/exam');
    const read = (): number => api.mock.calls.filter(([url]) => url === '/api/knowledge/exams/path/r1').length;
    expect(read()).toBe(1);
    await field(wrapper, 'path-title').setValue('Otro título');
    await submit(wrapper);
    expect(read()).toBe(2);
  });
});
