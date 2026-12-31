// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import type { Editor } from '@tiptap/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Article, ArticleContent, PublishedArticle, Topic } from '@tasuke/sdk';
import es from '../../../../i18n/locales/es.json';
import { besideAnswer } from '../../../test-support/exam';
import type { ArticleAccess } from '../../../utils/article-access';
import { articleForm } from '../../../utils/articles';
import type { ArticleActions } from '../../../utils/articles';
import { VideoRefusal } from '../../../utils/article-videos';
import type { VideoOriginal } from '../../../utils/article-videos';
import { contentOfPlainText } from '../../../utils/rich-text';
import { toasts } from '../../../utils/toasts';
import RichTextEditor from '../../editor/RichTextEditor.vue';
import ArticleEditor from '../ArticleEditor.vue';
import ArticleText from '../ArticleText.vue';
import EditorFrame from '../EditorFrame.vue';

const { openVideo, openSound } = vi.hoisted(() => ({ openVideo: vi.fn<(file: File) => Promise<unknown>>(), openSound: vi.fn<(file: File, watched: () => Promise<unknown>) => Promise<unknown>>() }));
vi.mock('../../../utils/article-video-converter', () => ({ openVideo, openSound })); // no browser of the tests converts a video

const copy = es.dojo.article;
const TOPICS: Topic[] = [
  { id: 't1', productId: 'p1', name: 'Cuenta', parentTopicId: null, depth: 1, archived: false },
  { id: 't2', productId: 'p1', name: 'Viejo', parentTopicId: null, depth: 1, archived: true },
];
const ANA = { agentId: 'a1', displayName: 'Ana' };
const VIDEO = '0195f3a8-7c1e-7b2a-9d4e-1a2b3c4d5e70';
const content = (overrides: Partial<ArticleContent> = {}): ArticleContent => ({ title: 'Cambiar la clave', summary: 'Los pasos', text: 'Entra a tu perfil.', topicIds: ['t1'], language: 'es', video: null, videos: [], captions: null, audio: null, screen: null, ...overrides });
/** What the API is asked to keep of a content. */
const sent = (overrides: Partial<ArticleContent> = {}) => articleForm(content(overrides));
const published = (overrides: Partial<ArticleContent> = {}): PublishedArticle => ({ number: 1, content: content(overrides), publishedAt: '2026-12-20T12:00:00.000Z', publishedBy: ANA });
const article = (overrides: Partial<Article> = {}): Article => ({ id: 'x1', productId: 'p1', status: 'DRAFT', version: 3, draft: content(), published: null, updatedAt: '2026-12-24T12:00:00.000Z', updatedBy: ANA, review: { owner: ANA, on: null, state: null }, places: null, translations: [], ...overrides });

let calls: { [K in keyof ArticleActions]: ReturnType<typeof vi.fn<ArticleActions[K]>> };
beforeEach(() => {
  toasts.value = [];
  calls = {
    read: vi.fn(() => Promise.resolve(article({ version: 4 }))),
    versions: vi.fn(() => Promise.resolve([])),
    version: vi.fn(() => Promise.resolve(published())),
    create: vi.fn(() => Promise.resolve({ ok: true as const, id: 'x9', version: 1 })),
    saveDraft: vi.fn(() => Promise.resolve({ ok: true as const, version: 4 })),
    publish: vi.fn(() => Promise.resolve({ ok: true as const, version: 5 })),
    change: vi.fn(() => Promise.resolve({ ok: true as const, version: 5 })),
    completedBy: vi.fn(() => Promise.resolve(0)),
    saveTranslation: vi.fn(),
    discardTranslation: vi.fn(),
    publishTranslation: vi.fn(),
    withdrawTranslation: vi.fn(),
    confirmTranslation: vi.fn(),
    renew: vi.fn(() => Promise.resolve({ ok: true as const, version: 4 })),
    changeReview: vi.fn(() => Promise.resolve({ ok: true as const, version: 4 })),
    authors: vi.fn(() => Promise.resolve([ANA])),
    uploadImage: vi.fn(() => Promise.resolve({ ok: true as const, id: 'i1' })),
    watchVideo: vi.fn(),
    startVideo: vi.fn(() => Promise.resolve({ ok: true as const, id: VIDEO })),
    videoAddress: vi.fn(() => Promise.resolve({ ok: true as const, method: 'PUT' as const, url: 'https://store.example.test/v', headers: {}, expiresAt: '2026-12-25T13:00:00.000Z' })),
    completeVideo: vi.fn(() => Promise.resolve({ ok: true as const })),
    addCaptions: vi.fn(),
    readCaptions: vi.fn(),
    captionGeneration: vi.fn(() => Promise.resolve(null)),
    generateCaptions: vi.fn(),
    discardCaptionGeneration: vi.fn(),
    announce: vi.fn(() => Promise.resolve([])),
    leave: vi.fn(() => Promise.resolve()),
  };
  vi.stubGlobal('useApi', () => (url: string) => Promise.resolve(besideAnswer(url)));
});
let mounted: Array<{ unmount: () => void }> = [];
afterEach(() => {
  for (const wrapper of mounted) wrapper.unmount();
  mounted = [];
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function make(options: { article?: Article; access?: ArticleAccess; topics?: Topic[]; videos?: boolean } = {}) {
  const wrapper = mount(ArticleEditor, {
    props: { article: options.article, productId: 'p1', productName: 'Mesa de ayuda', access: options.access ?? 'EDITOR', topics: options.topics ?? TOPICS, videos: options.videos ?? false, actions: calls },
    global: { stubs: { NuxtLink: { props: ['to'], template: '<a :href="String(to)"><slot /></a>' } } },
    attachTo: document.body,
  });
  mounted.push(wrapper);
  await settle();
  return wrapper;
}
type W = Awaited<ReturnType<typeof make>>;
/** The visual editor opens on the next task. */
const settle = async (): Promise<void> => {
  await new Promise((resolve) => setTimeout(resolve, 0));
  await flushPromises();
};
const field = (wrapper: W, part: string) => wrapper.get<HTMLInputElement>(`[data-part="${part}"] input, [data-part="${part}"] textarea, [data-part="${part}"] select`);
const press = async (wrapper: W, part: string): Promise<void> => {
  await wrapper.get(`[data-part="${part}"]`).trigger('click');
  await settle();
};
const submit = async (wrapper: W): Promise<void> => {
  await wrapper.get('form').trigger('submit');
  await settle();
};
/** The tabs beside the sheet: what is in one is there, and asked for, only while it is open. */
const tab = async (wrapper: W, name: 'details' | 'exam' | 'activity'): Promise<void> => {
  await wrapper.get(`[role="tab"][id$="-tab-${name}"]`).trigger('click');
  await settle();
};
const chooseTopics = async (wrapper: W): Promise<void> => void (await press(wrapper, 'article-topics-open'));
const chips = (wrapper: W): string[] => wrapper.findAll('[data-part="article-topic-chip"]').map((chip) => chip.text());
const view = async (wrapper: W, name: 'write' | 'read' | 'details'): Promise<void> => void (await press(wrapper, `article-view-${name}`));
/** There is no room for the details beside the sheet: they are a view of their own. */
const narrowed = async (wrapper: W): Promise<void> => {
  (wrapper.findComponent(EditorFrame).vm as unknown as { $emit: (event: string, narrow: boolean) => void }).$emit('narrow', true);
  await settle();
};
const write = async (wrapper: W, text: string): Promise<void> => {
  const { editor } = wrapper.findComponent(RichTextEditor).vm as unknown as { editor: Editor };
  editor.commands.setContent(contentOfPlainText(text), { emitUpdate: true });
  await flushPromises();
};
const textOf = (wrapper: W): string => (wrapper.findComponent(RichTextEditor).vm as unknown as { state: { markdown: string } }).state.markdown;
const menu = async (wrapper: W, part: string): Promise<void> => {
  await wrapper.get('[data-part="article-more"]').trigger('click');
  await press(wrapper, part);
};

describe('the screen it explains (ADR-0189)', () => {
  const SCREEN = { name: 'Documentos', url: 'https://app.example.test/documents' };
  const focused = (): string | undefined => document.activeElement?.closest<HTMLElement>('[data-part]')?.dataset['part'];

  it('is saved with the draft, and taken away when both are left blank', async () => {
    const wrapper = await make({ article: article() });
    await field(wrapper, 'article-screen-name').setValue(SCREEN.name);
    await field(wrapper, 'article-screen-url').setValue(SCREEN.url);
    await submit(wrapper);
    expect(calls.saveDraft).toHaveBeenLastCalledWith('x1', 3, sent({ screen: SCREEN }));
    calls.read.mockResolvedValue(article({ version: 4, draft: content({ screen: SCREEN }) }));
    for (const part of ['article-screen-name', 'article-screen-url']) await field(wrapper, part).setValue('');
    await submit(wrapper);
    expect(calls.saveDraft).toHaveBeenLastCalledWith('x1', expect.any(Number), sent({ screen: null }));
  });

  it('says what is wrong where it is written, and takes the agent to it, on a phone too', async () => {
    const wrapper = await make({ article: article({ draft: content({ screen: SCREEN }) }) });
    await narrowed(wrapper);
    await view(wrapper, 'details');
    await field(wrapper, 'article-screen-url').setValue('app.example.test');
    await view(wrapper, 'write');
    await submit(wrapper);
    expect(calls.saveDraft).not.toHaveBeenCalled();
    expect(wrapper.get('[data-part="article-screen"]').text()).toContain(copy.screen.reasons.url.INVALID);
    expect([wrapper.get('[data-part="article-view-details"]').attributes('aria-pressed'), focused()]).toEqual(['true', 'article-screen-url']);
  });

  it('shows the refusal of the API beside the field it names', async () => {
    calls.saveDraft.mockResolvedValue({ ok: false, code: 'INVALID_ARTICLE', field: 'screen.name', reason: 'REQUIRED' });
    const wrapper = await make({ article: article() });
    await field(wrapper, 'article-title').setValue('Otra');
    await submit(wrapper);
    expect(wrapper.get('[data-part="article-screen-name"]').text()).toContain(copy.screen.reasons.name.REQUIRED);
  });

  it('is of each language: the one on screen is the one written', async () => {
    const wrapper = await make({ article: article({ draft: content({ screen: SCREEN }), translations: [{ language: 'en', draft: { title: 'Change it', summary: '', text: '', videos: [], captions: null, audio: null, screen: null }, published: null, outdated: false }] }) });
    calls.saveTranslation.mockResolvedValue({ ok: true, version: 4 });
    expect([field(wrapper, 'article-screen-name').element.value, wrapper.get('[data-part="article-screen"] h2').text()]).toEqual(['Documentos', 'Hazlo ahora, en español']);
    await wrapper.get('[data-part="language-tabs"] [role="tab"][id$="-tab-en"]').trigger('click');
    await settle();
    expect([field(wrapper, 'article-screen-name').element.value, wrapper.get('[data-part="article-screen"] h2').text()]).toEqual(['', 'Hazlo ahora, en inglés']);
    await field(wrapper, 'article-screen-name').setValue('Documents');
    await field(wrapper, 'article-screen-url').setValue('https://app.example.test/en');
    await submit(wrapper);
    expect(calls.saveTranslation).toHaveBeenCalledExactlyOnceWith('x1', 'en', 3, { title: 'Change it', summary: '', text: '', captions: null, audio: null, screen: { name: 'Documents', url: 'https://app.example.test/en' } });
    expect(calls.saveDraft).not.toHaveBeenCalled();
  });
});

describe('writing a new article (ADR-0170 §1)', () => {
  it('saves a draft with only a title, and tells the page where it is', async () => {
    const wrapper = await make();
    expect(wrapper.emitted('dirty')).toEqual([[false]]);
    await submit(wrapper);
    expect(calls.create).not.toHaveBeenCalled();
    expect(wrapper.get('[data-part="article-title"]').text()).toContain(copy.reasons.REQUIRED);
    expect(document.activeElement).toBe(field(wrapper, 'article-title').element);
    await field(wrapper, 'article-title').setValue('Cambiar la clave');
    expect(wrapper.emitted('dirty')!.at(-1)).toEqual([true]);
    await submit(wrapper);
    expect(calls.create).toHaveBeenCalledExactlyOnceWith('p1', { title: 'Cambiar la clave', summary: '', text: '', topicIds: [], language: 'es', video: null, captions: null, screen: null });
    expect(wrapper.emitted('dirty')!.at(-1)).toEqual([false]);
    expect(wrapper.emitted('created')).toEqual([['x9']]);
  });

  it('is published at once when it is whole, and says what is missing when it is not', async () => {
    const wrapper = await make();
    await field(wrapper, 'article-title').setValue('Cambiar la clave');
    await press(wrapper, 'article-publish');
    expect(calls.create).not.toHaveBeenCalled();
    expect(wrapper.get('[data-part="article-topics-error"]').text()).toContain(copy.topicsReasons.REQUIRED);
    expect(wrapper.get('[data-part="article-text-error"]').text()).toContain(copy.reasons.REQUIRED);
    await field(wrapper, 'article-summary').setValue('Los pasos');
    await write(wrapper, 'Entra a tu perfil.');
    await chooseTopics(wrapper);
    await wrapper.get('[data-part="article-topics"] input[type="checkbox"]').setValue(true);
    await press(wrapper, 'article-publish');
    expect(calls.create).toHaveBeenCalledExactlyOnceWith('p1', sent());
    expect(calls.publish).toHaveBeenCalledExactlyOnceWith('x9', 1, false);
    expect(wrapper.emitted('created')).toEqual([['x9']]);
  });

  it('closes the list of topics with Escape, from the button that opened it too', async () => {
    const wrapper = await make();
    await chooseTopics(wrapper);
    const opener = wrapper.get<HTMLElement>('[data-part="article-topics-open"]');
    opener.element.focus();
    await opener.trigger('keydown', { key: 'Escape' });
    expect([wrapper.find('[data-part="article-topics-done"]').exists(), opener.attributes('aria-expanded'), document.activeElement === opener.element]).toEqual([false, 'false', true]);
  });

  it('keeps the draft that was saved when it could not be published, and says why', async () => {
    calls.publish.mockResolvedValue({ ok: false, code: 'ARTICLE_NOT_ALLOWED' });
    const wrapper = await make();
    await field(wrapper, 'article-title').setValue('Cambiar la clave');
    await field(wrapper, 'article-summary').setValue('Los pasos');
    await write(wrapper, 'Entra a tu perfil.');
    await chooseTopics(wrapper);
    await wrapper.get('[data-part="article-topics"] input[type="checkbox"]').setValue(true);
    await press(wrapper, 'article-publish');
    expect(toasts.value.map((toast) => [toast.kind, toast.message])).toEqual([['error', es.errors.ARTICLE_NOT_ALLOWED]]);
    expect(wrapper.emitted('created')).toEqual([['x9']]);
  });
});

describe('editing an article', () => {
  it('opens with nothing to save, though the visual editor writes the text its own way', async () => {
    const wrapper = await make({ article: article({ draft: content({ text: '* uno\n* dos' }) }) });
    expect(textOf(wrapper)).not.toBe('* uno\n* dos');
    expect(wrapper.emitted('dirty')).toEqual([[false]]);
    expect(wrapper.get('[data-part="article-save-state"]').text()).toBe('');
  });

  it('saves over the version it read, and then over the one it saved', async () => {
    const wrapper = await make({ article: article() });
    await field(wrapper, 'article-title').setValue('Otro título');
    expect(wrapper.get('[data-part="article-save-state"]').text()).toBe(copy.unsaved);
    await submit(wrapper);
    expect(calls.saveDraft).toHaveBeenLastCalledWith('x1', 3, sent({ title: 'Otro título' }));
    expect(wrapper.get('[data-part="article-save-state"]').text()).toBe(copy.saved);
    expect(field(wrapper, 'article-title').element.value).toBe('Otro título');
    await submit(wrapper);
    expect(calls.saveDraft).toHaveBeenLastCalledWith('x1', 4, sent({ title: 'Otro título' }));
  });

  it('saves what was typed before publishing it, and shows the article as it became', async () => {
    calls.read.mockResolvedValue(article({ status: 'PUBLISHED', draft: null, published: published({ title: 'Otro título' }), version: 5 }));
    const wrapper = await make({ article: article() });
    await field(wrapper, 'article-title').setValue('Otro título');
    await press(wrapper, 'article-publish');
    expect(calls.saveDraft).toHaveBeenCalledExactlyOnceWith('x1', 3, sent({ title: 'Otro título' }));
    expect(calls.publish).toHaveBeenCalledExactlyOnceWith('x1', 4, false);
    expect(wrapper.get('[data-part="article-status"]').text()).toBe(es.dojo.articles.status.PUBLISHED);
    expect(toasts.value.map((toast) => toast.message)).toEqual([copy.done.publish]);
    expect(wrapper.emitted('changed')!.at(-1)).toMatchObject([{ version: 5, status: 'PUBLISHED' }]);
    const publish = wrapper.get('[data-part="article-publish"]');
    expect(publish.attributes('aria-disabled')).toBe('true');
    expect(wrapper.get('[data-part="article-save-state"]').text()).toMatch(/^Sin cambios desde /);
    await press(wrapper, 'article-publish');
    expect(calls.publish).toHaveBeenCalledOnce();
  });

  it('keeps what was typed while it was being published, still to be saved', async () => {
    calls.read.mockResolvedValue(article({ status: 'PUBLISHED', draft: null, published: published(), version: 5 }));
    const answer = Promise.withResolvers<{ ok: true; version: number }>();
    calls.publish.mockReturnValue(answer.promise);
    const wrapper = await make({ article: article() });
    await press(wrapper, 'article-publish');
    await field(wrapper, 'article-title').setValue('Cambiar la clave del banco');
    await write(wrapper, 'Entra a tu banco.');
    answer.resolve({ ok: true, version: 5 });
    await settle();
    expect([field(wrapper, 'article-title').element.value, textOf(wrapper)]).toEqual(['Cambiar la clave del banco', 'Entra a tu banco.']);
    expect(wrapper.emitted('dirty')!.at(-1)).toEqual([true]);
    await submit(wrapper);
    expect(calls.saveDraft).toHaveBeenCalledExactlyOnceWith('x1', 5, sent({ title: 'Cambiar la clave del banco', text: 'Entra a tu banco.' }));
  });

  it('shows what is saved of an article that was archived while it was being published, never what was typed meanwhile', async () => {
    calls.read.mockResolvedValue(article({ status: 'ARCHIVED', draft: null, published: published(), version: 6 }));
    const answer = Promise.withResolvers<{ ok: true; version: number }>();
    calls.publish.mockReturnValue(answer.promise);
    const wrapper = await make({ article: article() });
    await press(wrapper, 'article-publish');
    await field(wrapper, 'article-title').setValue('Nunca guardado');
    answer.resolve({ ok: true, version: 5 });
    await settle();
    expect(wrapper.get('[data-part="article-read"] h2').text()).toBe('Cambiar la clave');
  });

  it('says that an image did not get here to whoever is not looking at the sheet, where it is said', async () => {
    const answer = Promise.withResolvers<{ ok: false; code: string }>();
    calls.uploadImage.mockReturnValueOnce(answer.promise);
    const wrapper = await make({ article: article() });
    const bring = async (): Promise<void> => {
      const input = wrapper.get<HTMLInputElement>('[data-part="rich-image-input"]');
      Object.defineProperty(input.element, 'files', { value: [new File(['x'], 'a.png', { type: 'image/png' })], configurable: true });
      await input.trigger('change');
      await settle();
    };
    await bring();
    await view(wrapper, 'read');
    answer.resolve({ ok: false, code: 'ARTICLE_IMAGE_TOO_LARGE' });
    await settle();
    const told = [['error', es.errors.ARTICLE_IMAGE_TOO_LARGE]];
    expect(toasts.value.map((toast) => [toast.kind, toast.message])).toEqual(told);
    await view(wrapper, 'write');
    expect(wrapper.get('[data-part="article-file-error"]').text()).toBe(es.errors.ARTICLE_IMAGE_TOO_LARGE);
    calls.uploadImage.mockResolvedValueOnce({ ok: false, code: 'ARTICLE_IMAGE_TOO_LARGE' });
    await bring();
    expect(toasts.value.map((toast) => [toast.kind, toast.message])).toEqual(told); // on the sheet, its own words are enough
  });

  it('writes the summary in one line, whatever is typed or pasted', async () => {
    const wrapper = await make({ article: article() });
    await field(wrapper, 'article-summary').setValue('Primero esto.\nLuego esto.');
    expect(field(wrapper, 'article-summary').element.value).toBe('Primero esto. Luego esto.');
  });

  it('says on its field what the API refused, in words', async () => {
    calls.saveDraft.mockResolvedValue({ ok: false, code: 'INVALID_ARTICLE', field: 'text', reason: 'TABLE_NOT_ALLOWED' });
    const wrapper = await make({ article: article() });
    await submit(wrapper);
    expect(wrapper.get('[data-part="article-text-error"]').text()).toContain(copy.reasons.TABLE_NOT_ALLOWED);
    calls.saveDraft.mockResolvedValue({ ok: false, code: 'INVALID_ARTICLE', field: 'text', reason: 'HTML_NOT_ALLOWED' });
    await submit(wrapper);
    expect(wrapper.get('[data-part="article-text-error"]').text()).toContain(es.tickets.editor.reasons.HTML_NOT_ALLOWED);
    calls.saveDraft.mockResolvedValue({ ok: false, code: 'INVALID_ARTICLE', field: 'topicIds', reason: 'INVALID' });
    await submit(wrapper);
    expect(wrapper.get('[data-part="article-topics-error"]').text()).toContain(copy.topicsReasons.INVALID);
    calls.saveDraft.mockResolvedValue({ ok: false, code: 'API_UNREACHABLE' });
    await submit(wrapper);
    expect(wrapper.get('[data-part="article-error"]').text()).toContain(es.errors.API_UNREACHABLE);
    expect(wrapper.find('[data-part="article-topics-error"]').exists()).toBe(false);
  });

  it('offers a topic that was archived only to the article that has it', async () => {
    const labels = async (wrapper: W): Promise<string[]> => {
      await chooseTopics(wrapper);
      return wrapper.findAll('[data-part="article-topics"] .check').map((label) => label.text());
    };
    expect(await labels(await make({ article: article() }))).toEqual(['Cuenta']);
    expect(await labels(await make({ article: article({ draft: content({ topicIds: ['t2'] }) }) }))).toEqual(['Cuenta', 'Viejo']);
  });

  it('lets go of a topic that no longer exists once the API refuses it, so the next save passes', async () => {
    const wrapper = await make({ article: article({ draft: content({ topicIds: ['deleted', 't1'] }) }) });
    await field(wrapper, 'article-title').setValue('Otro título');
    calls.saveDraft.mockResolvedValueOnce({ ok: false, code: 'INVALID_ARTICLE', field: 'topicIds', reason: 'INVALID' });
    await submit(wrapper);
    expect(calls.saveDraft).toHaveBeenLastCalledWith('x1', 3, expect.objectContaining({ topicIds: ['deleted', 't1'] }));
    expect(wrapper.get('[data-part="article-topics-error"]').text()).toContain(copy.topicsReasons.INVALID);
    await submit(wrapper);
    expect(calls.saveDraft).toHaveBeenLastCalledWith('x1', 3, expect.objectContaining({ title: 'Otro título', topicIds: ['t1'] }));
  });
});

describe('what each role is offered (ADR-0170 §9)', () => {
  const pending = () => article({ status: 'PUBLISHED', published: published(), draft: content({ title: 'Nuevo título' }) });

  it('lets an author write and discard drafts, never publish or archive', async () => {
    const wrapper = await make({ article: { ...pending(), places: { widget: false, academy: true, courses: [] } }, access: 'AUTHOR' });
    expect(wrapper.find('[data-part="article-publish"]').exists()).toBe(false);
    expect(wrapper.get('[data-part="article-note"]').text()).toBe(`${copy.pendingNote} ${copy.editorPublishes}`);
    await wrapper.get('[data-part="article-more"]').trigger('click');
    expect(wrapper.find('[data-part="article-discard"]').exists()).toBe(true);
    expect(wrapper.find('[data-part="article-archive"]').exists()).toBe(false);
    const draft = await make({ article: article(), access: 'AUTHOR' });
    expect(draft.find('[data-part="article-more"]').exists()).toBe(false);
  });

  it('asks an editor before archiving, and says that the customers stop seeing it', async () => {
    calls.read.mockResolvedValue(article({ status: 'ARCHIVED', version: 6 }));
    const wrapper = await make({ article: pending() });
    await field(wrapper, 'article-title').setValue('Sin guardar');
    await menu(wrapper, 'article-archive');
    const said = wrapper.get('[data-part="article-archive-text"]').text();
    expect(said).toContain(copy.archiveDialog.published);
    expect(said).toContain(copy.losesUnsaved);
    expect(calls.change).not.toHaveBeenCalled();
    wrapper.get('[data-part="article-archive-text"]').element.closest('dialog')!.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
    await settle();
    expect(calls.change).toHaveBeenCalledExactlyOnceWith('x1', 'archive', 3);
    expect(wrapper.find('[data-part="article-save"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="article-title"]').exists()).toBe(false);
    expect(wrapper.get('[data-part="article-body"]').text()).toContain('Entra a tu perfil.');
    calls.read.mockResolvedValue(article({ version: 7 }));
    await press(wrapper, 'article-restore');
    expect(calls.change).toHaveBeenLastCalledWith('x1', 'restore', 6);
    expect(wrapper.find('[data-part="article-save"]').exists()).toBe(true);
  });

  it('says in which courses the customers stop seeing an article that is archived (ADR-0170 §5)', async () => {
    const courses = [{ id: 'r1', title: 'Cobros' }, { id: 'r2', title: 'Primeros pasos' }];
    calls.read.mockResolvedValue({ ...pending(), places: { widget: false, academy: true, courses } });
    const wrapper = await make({ article: pending() });
    expect(calls.read).not.toHaveBeenCalled();
    await menu(wrapper, 'article-archive');
    expect(calls.read).toHaveBeenCalledExactlyOnceWith('x1');
    expect(wrapper.get('[data-part="article-archive-text"]').text()).toContain('También deja de verse en 2 cursos: «Cobros» y «Primeros pasos».');
    calls.read.mockRejectedValue(new Error('offline'));
    const other = await make({ article: pending() });
    await menu(other, 'article-archive'); // it can be archived all the same
    expect(other.get('[data-part="article-archive-text"]').text()).not.toContain('También');
  });

  it('names who completed it to an editor, once it was published', async () => {
    const shows = async (options: Parameters<typeof make>[0]): Promise<boolean> => {
      const wrapper = await make(options);
      await tab(wrapper, 'activity');
      return wrapper.find('[data-part="completers"]').exists();
    };
    expect(await shows({ article: pending() })).toBe(true);
    expect(await shows({ article: article({ status: 'ARCHIVED' }) })).toBe(true);
    expect(await shows({ article: article() })).toBe(false);
    expect(await shows({ article: pending(), access: 'AUTHOR' })).toBe(false);
  });

  it('puts the published text back when the changes are discarded', async () => {
    calls.read.mockResolvedValue(article({ status: 'PUBLISHED', draft: null, published: published(), version: 5 }));
    const wrapper = await make({ article: pending() });
    expect(field(wrapper, 'article-title').element.value).toBe('Nuevo título');
    await menu(wrapper, 'article-discard');
    wrapper.get('[data-part="article-discard-text"]').element.closest('dialog')!.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
    await settle();
    expect(calls.change).toHaveBeenCalledExactlyOnceWith('x1', 'discard-draft', 3);
    expect(field(wrapper, 'article-title').element.value).toBe('Cambiar la clave');
    expect(wrapper.find('[data-part="article-pending"]').exists()).toBe(false);
  });
});

describe('publishing an article somebody completed (ADR-0170 §5)', () => {
  const pending = () => article({ status: 'PUBLISHED', published: published(), draft: content({ title: 'Nuevo título' }) });
  const dialog = (wrapper: W): HTMLDialogElement => wrapper.get('[data-part="article-publish-text"]').element.closest('dialog')!;
  const confirm = async (wrapper: W): Promise<void> => {
    dialog(wrapper).querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
    await settle();
  };

  it('asks whether the change matters, saying how many completed it, and changes nothing before the answer', async () => {
    calls.completedBy.mockResolvedValue(12);
    const wrapper = await make({ article: pending() });
    await field(wrapper, 'article-title').setValue('Sin guardar');
    await press(wrapper, 'article-publish');
    expect(calls.completedBy).toHaveBeenCalledExactlyOnceWith('x1');
    expect(dialog(wrapper).open).toBe(true);
    expect(wrapper.get('[data-part="article-publish-text"]').text()).toBe('12 personas ya completaron este artículo y conservan su avance.');
    expect(calls.saveDraft).not.toHaveBeenCalled();
    expect(calls.publish).not.toHaveBeenCalled();
    await wrapper.get('[data-part="article-matters"] input').setValue(true);
    await confirm(wrapper);
    expect(calls.saveDraft).toHaveBeenCalledExactlyOnceWith('x1', 3, sent({ title: 'Sin guardar' }));
    expect(calls.publish).toHaveBeenCalledExactlyOnceWith('x1', 4, true);
    expect(dialog(wrapper).open).toBe(false);
  });

  it('publishes without the mark when the change does not matter, and never keeps the answer for the next time', async () => {
    calls.completedBy.mockResolvedValue(1);
    calls.read.mockResolvedValue(pending());
    const wrapper = await make({ article: pending() });
    await press(wrapper, 'article-publish');
    await wrapper.get('[data-part="article-matters"] input').setValue(true);
    wrapper.get('[data-part="article-publish-text"]').element.closest('dialog')!.querySelector<HTMLElement>('[data-part="cancel"]')!.click();
    await settle();
    expect(calls.publish).not.toHaveBeenCalled();
    await press(wrapper, 'article-publish');
    await confirm(wrapper);
    expect(calls.publish).toHaveBeenCalledExactlyOnceWith('x1', 3, false);
  });

  it('publishes at once a new article, and one nobody completed', async () => {
    const wrapper = await make({ article: pending() });
    await press(wrapper, 'article-publish');
    expect(calls.publish).toHaveBeenCalledExactlyOnceWith('x1', 3, false);
    calls.completedBy.mockClear();
    const fresh = await make({ topics: [] });
    await field(fresh, 'article-title').setValue('Uno');
    await field(fresh, 'article-summary').setValue('Dos');
    await write(fresh, 'Tres');
    await press(fresh, 'article-publish');
    expect(calls.publish).toHaveBeenLastCalledWith('x9', 1, false);
    expect(calls.completedBy).not.toHaveBeenCalled();
  });

  it('publishes nothing while it cannot tell who completed it, and says why', async () => {
    calls.completedBy.mockRejectedValue(Object.assign(new Error('x'), { data: { data: { code: 'API_UNREACHABLE' } } }));
    const wrapper = await make({ article: pending() });
    await press(wrapper, 'article-publish');
    expect(calls.publish).not.toHaveBeenCalled();
    expect(wrapper.get('[data-part="article-error"]').text()).toContain(es.errors.API_UNREACHABLE);
  });

  it('takes the editor to what changed meanwhile, once the question is closed', async () => {
    calls.completedBy.mockResolvedValue(2);
    calls.publish.mockResolvedValue({ ok: false, code: 'CONCURRENT_MODIFICATION' });
    calls.read.mockResolvedValue(article({ version: 8, draft: content({ title: 'El de Ana' }) }));
    const wrapper = await make({ article: pending() });
    await narrowed(wrapper);
    await view(wrapper, 'details');
    await press(wrapper, 'article-publish');
    await confirm(wrapper);
    expect(dialog(wrapper).open).toBe(false);
    const notice = wrapper.get('[data-part="article-moved-on"]');
    expect([notice.isVisible(), document.activeElement === notice.element]).toEqual([true, true]);
  });

  it('says beside the form why the API refused it, once the question is closed', async () => {
    calls.completedBy.mockResolvedValue(2);
    calls.publish.mockResolvedValue({ ok: false, code: 'ARTICLE_WITHOUT_CHANGES' });
    const wrapper = await make({ article: pending() });
    await press(wrapper, 'article-publish');
    await confirm(wrapper);
    expect(dialog(wrapper).open).toBe(false);
    expect(wrapper.get('[data-part="article-error"]').text()).toContain(es.errors.ARTICLE_WITHOUT_CHANGES);
  });
});

describe('two people in one article (ADR-0170 §1)', () => {
  const theirs = () => article({ version: 8, draft: content({ title: 'El de Ana', text: 'Lo que escribió Ana.' }) });
  const stale = { ok: false as const, code: 'CONCURRENT_MODIFICATION' };

  it('says who else is editing it, and that it was left when the page closes', async () => {
    calls.announce.mockResolvedValue([ANA]);
    const wrapper = await make({ article: article() });
    expect(calls.announce).toHaveBeenCalledWith('x1');
    expect(wrapper.get('[data-part="article-editing"]').text()).toContain('Ana está editando este artículo.');
    calls.announce.mockResolvedValue([ANA, { agentId: 'a2', displayName: 'Luis' }]);
    expect((await make({ article: article() })).get('[data-part="article-editing"]').text()).toContain('Ana y Luis están editando este artículo.');
    wrapper.unmount();
    expect(calls.leave).toHaveBeenCalledWith('x1');
  });

  it('says nothing for an article that does not exist yet or is archived', async () => {
    await make();
    await make({ article: article({ status: 'ARCHIVED' }) });
    expect(calls.announce).not.toHaveBeenCalled();
  });

  it('keeps the text of the second to save, beside what is saved, and saves it over only when they say so', async () => {
    calls.saveDraft.mockResolvedValueOnce(stale);
    calls.read.mockResolvedValue(theirs());
    const wrapper = await make({ article: article() });
    await field(wrapper, 'article-title').setValue('El mío');
    await write(wrapper, 'Lo que escribí yo.');
    await submit(wrapper);
    const notice = wrapper.get('[data-part="article-conflict"]');
    expect(notice.text()).toContain(copy.conflict.title);
    expect(notice.text()).toMatch(/Última edición: 24 dic 2026, \d\d:\d\d, Ana/);
    expect(notice.text()).toContain('Lo que escribió Ana.');
    expect(field(wrapper, 'article-title').element.value).toBe('El mío');
    expect(textOf(wrapper)).toBe('Lo que escribí yo.');
    await press(wrapper, 'article-keep-mine');
    expect(calls.saveDraft).toHaveBeenLastCalledWith('x1', 8, sent({ title: 'El mío', text: 'Lo que escribí yo.' }));
    expect(wrapper.find('[data-part="article-conflict"]').exists()).toBe(false);
  });

  it('takes the agent to why nothing was saved, from the details of a narrow page too, where the text is out of sight', async () => {
    calls.saveDraft.mockResolvedValueOnce(stale);
    calls.read.mockResolvedValue(theirs());
    const wrapper = await make({ article: article() });
    await narrowed(wrapper);
    await field(wrapper, 'article-title').setValue('El mío');
    await view(wrapper, 'details');
    await submit(wrapper);
    const notice = wrapper.get('[data-part="article-conflict"]');
    expect([notice.isVisible(), document.activeElement === notice.element]).toEqual([true, true]);
  });

  it('puts what is saved in its place when they choose it', async () => {
    calls.saveDraft.mockResolvedValueOnce(stale);
    calls.read.mockResolvedValue(theirs());
    const wrapper = await make({ article: article() });
    await field(wrapper, 'article-title').setValue('El mío');
    await submit(wrapper);
    await press(wrapper, 'article-use-saved');
    expect(field(wrapper, 'article-title').element.value).toBe('El de Ana');
    expect(textOf(wrapper)).toBe('Lo que escribió Ana.');
    expect(wrapper.emitted('dirty')!.at(-1)).toEqual([false]);
  });

  it('never publishes a text the editor has not seen: it shows the latest and asks to look again', async () => {
    calls.publish.mockResolvedValueOnce(stale);
    calls.read.mockResolvedValue(theirs());
    const wrapper = await make({ article: article() });
    await press(wrapper, 'article-publish');
    expect(wrapper.get('[data-part="article-moved-on"]').text()).toContain(copy.conflict.updated);
    expect(field(wrapper, 'article-title').element.value).toBe('El de Ana');
    expect(toasts.value).toEqual([]);
    await press(wrapper, 'article-publish');
    expect(calls.publish).toHaveBeenLastCalledWith('x1', 8, false);
  });

  it('does not offer to save over an article that was archived meanwhile', async () => {
    calls.saveDraft.mockResolvedValueOnce(stale);
    calls.read.mockResolvedValue({ ...theirs(), status: 'ARCHIVED' });
    const wrapper = await make({ article: article() });
    await field(wrapper, 'article-title').setValue('El mío');
    await submit(wrapper);
    expect(wrapper.get('[data-part="article-conflict"]').text()).toContain(copy.conflict.archived);
    expect(wrapper.find('[data-part="article-keep-mine"]').exists()).toBe(false);
  });
});

describe('the published versions (ADR-0170 §1)', () => {
  it('lists them, marks the one the customers read, and opens one to read', async () => {
    calls.versions.mockResolvedValue([
      { number: 2, language: 'es' as const, title: 'Dos', publishedAt: '2026-12-22T12:00:00.000Z', publishedBy: ANA },
      { number: 1, language: 'es' as const, title: 'Uno', publishedAt: '2026-12-20T12:00:00.000Z', publishedBy: null },
    ]);
    calls.version.mockResolvedValue(published({ title: 'Como era', text: '# Antes' }));
    const wrapper = await make({ article: article({ status: 'PUBLISHED', draft: null, published: { ...published(), number: 2 } }) });
    await tab(wrapper, 'activity');
    const rows = wrapper.findAll('[data-part="article-version"]');
    expect(rows.map((row) => row.find('[data-part="article-version-current"]').exists())).toEqual([true, false]);
    await rows[1]!.get('button').trigger('click');
    await settle();
    expect(calls.version).toHaveBeenCalledExactlyOnceWith('x1', 1);
    const read = wrapper.get('[data-part="article-version-read"]');
    expect(read.get('h3').text()).toBe('Como era');
    expect(read.get('h4').text()).toBe('Antes');
  });
});

describe('the validity of the article on screen (ADR-0170 §3)', () => {
  const valid = (overrides: Partial<Article> = {}): Article => article({ status: 'PUBLISHED', draft: null, published: published(), review: { owner: ANA, on: '2027-01-02', state: 'DUE' }, ...overrides });

  it('renews it without touching what is being written, which is then saved over the version it left', async () => {
    const wrapper = await make({ article: valid() });
    await field(wrapper, 'article-title').setValue('Otro título');
    calls.read.mockResolvedValue(valid({ version: 4, review: { owner: ANA, on: '2027-06-24', state: 'CURRENT' } }));
    await press(wrapper, 'article-renew');
    expect(calls.renew).toHaveBeenCalledWith('x1', 3);
    expect(toasts.value.map((toast) => toast.message)).toEqual([copy.done.renew]);
    expect(wrapper.get('[data-part="article-review"]').text()).toBe('24 jun 2027');
    expect(field(wrapper, 'article-title').element.value).toBe('Otro título');
    calls.saveDraft.mockResolvedValue({ ok: true, version: 5 });
    await submit(wrapper);
    expect(calls.saveDraft).toHaveBeenCalledWith('x1', 4, expect.objectContaining({ title: 'Otro título' }));
  });

  it('saves again by itself when somebody only changed the validity meanwhile, and still asks when they wrote', async () => {
    const wrapper = await make({ article: valid() });
    await field(wrapper, 'article-title').setValue('Otro título');
    calls.saveDraft.mockResolvedValueOnce({ ok: false, code: 'CONCURRENT_MODIFICATION' });
    calls.read.mockResolvedValue(valid({ version: 7, review: { owner: ANA, on: '2027-06-24', state: 'CURRENT' } }));
    await submit(wrapper);
    expect(calls.saveDraft.mock.calls.map(([, version]) => version)).toEqual([3, 7]);
    expect(wrapper.find('[data-part="article-conflict"]').exists()).toBe(false);

    calls.saveDraft.mockReset().mockResolvedValue({ ok: false, code: 'CONCURRENT_MODIFICATION' });
    calls.read.mockResolvedValue(valid({ version: 9, draft: content({ title: 'De otra persona' }) }));
    await field(wrapper, 'article-title').setValue('Tercero');
    await submit(wrapper);
    expect(calls.saveDraft).toHaveBeenCalledOnce();
    expect(wrapper.find('[data-part="article-conflict"]').exists()).toBe(true);
  });

  it('has none for an article that is archived or not saved yet', async () => {
    expect((await make({ article: article({ status: 'ARCHIVED' }) })).find('[data-part="article-validity"]').exists()).toBe(false);
    expect((await make()).find('[data-part="article-validity"]').exists()).toBe(false);
  });
});

describe('the video of the article (ADR-0179 §1, §4)', () => {
  /** What the browser converts: each version waits until the test lets it go on. */
  let turns: Array<PromiseWithResolvers<File>>;
  const original = (overrides: Partial<VideoOriginal> = {}): VideoOriginal => ({
    duration: 90,
    versions: [{ quality: '480p', width: 640, height: 360 }],
    convert: vi.fn((_version: unknown, { progress }: { progress: (part: number) => void }) => {
      progress(0.45);
      const turn = Promise.withResolvers<File>();
      turns.push(turn);
      return turn.promise;
    }),
    cover: vi.fn(() => Promise.resolve(new File(['x'], 'cover.jpg', { type: 'image/jpeg' }))),
    close: vi.fn(() => Promise.resolve()),
    ...overrides,
  });
  class Arrives {
    status = 200;
    readonly upload = {};
    onload?: () => void;
    open(): void {
      this.status = 200;
    }
    setRequestHeader(): void {
      throw new Error('its address asks for no header');
    }
    send(): void {
      queueMicrotask(() => this.onload?.());
    }
    abort(): void {
      this.onload = undefined;
    }
  }
  beforeEach(() => {
    turns = [];
    openVideo.mockReset().mockImplementation(() => Promise.resolve(original()));
    vi.stubGlobal('XMLHttpRequest', Arrives);
  });
  const choose = async (wrapper: W, name = 'cambiar_la-clave.mov'): Promise<void> => {
    const input = wrapper.get<HTMLInputElement>('[data-part="article-video-input"]');
    Object.defineProperty(input.element, 'files', { value: [new File(['x'], name)], configurable: true });
    await input.trigger('change');
    await settle();
  };
  const converted = async (): Promise<void> => {
    turns.shift()!.resolve(new File(['xx'], '480p'));
    await settle();
    await settle();
  };
  const card = (wrapper: W) => wrapper.get('[data-part="article-video-card"]');
  /** One is on its way, or did not get here. */
  const coming = (wrapper: W): boolean => wrapper.find('[data-part="article-video-cancel"]').exists();
  /** The cover of the video there is, which says which one it is. */
  const cover = (wrapper: W): string | undefined => wrapper.findAll('[data-part="article-video-card"] img')[0]?.attributes('src')?.split('/').at(-1);
  const state = (wrapper: W): string => wrapper.get('[data-part="article-save-state"]').text();
  const blocked = (wrapper: W): string[] => ['article-save', 'article-publish'].filter((part) => wrapper.get(`[data-part="${part}"]`).attributes('disabled') !== undefined);
  const PENDING = () => article({ status: 'PUBLISHED', published: published(), draft: content({ title: 'Nuevo título' }) });
  const english = async (wrapper: W): Promise<void> => {
    await wrapper.get('[data-part="language-tabs"] [role="tab"][id$="-tab-en"]').trigger('click');
    await settle();
  };
  const ARRIVED = { id: VIDEO, duration: 90, coverId: 'i1' };
  const OLD = { id: '0195f3a8-7c1e-7b2a-9d4e-1a2b3c4d5e99', duration: 204, coverId: 'i0' };

  it('is converted here while the agent goes on writing, and takes its place over the text with its cover', async () => {
    const wrapper = await make({ article: PENDING(), videos: true });
    await choose(wrapper);
    expect(openVideo).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ name: 'cambiar_la-clave.mov' }));
    expect(card(wrapper).get('[role="status"]').text()).toBe('Convirtiendo el video…');
    expect(card(wrapper).get('progress').element.value).toBeCloseTo(0.45);
    expect([state(wrapper), blocked(wrapper), wrapper.emitted('dirty')!.at(-1)]).toEqual([copy.video.waiting, ['article-publish'], [true]]);
    await converted();
    expect([coming(wrapper), cover(wrapper), textOf(wrapper)]).toEqual([false, 'i1', 'Entra a tu perfil.']);
    expect(calls.startVideo).toHaveBeenCalledExactlyOnceWith('p1', { duration: 90, versions: [{ quality: '480p', width: 640, height: 360, size: 2 }] });
    expect(calls.uploadImage).toHaveBeenCalledExactlyOnceWith('p1', expect.objectContaining({ name: 'cover.jpg' }));
    expect(toasts.value.map((toast) => toast.message)).toEqual([copy.video.arrived]);
    expect([state(wrapper), blocked(wrapper)]).toEqual([copy.unsaved, []]);
    await submit(wrapper);
    expect(calls.saveDraft).toHaveBeenCalledExactlyOnceWith('x1', 3, sent({ title: 'Nuevo título', video: ARRIVED }));
  });

  it('is seen under the title and the summary as the customer will see it, saved or not (ADR-0181)', async () => {
    const wrapper = await make({ article: article(), videos: true });
    await choose(wrapper);
    await converted();
    await view(wrapper, 'read');
    const read = wrapper.get('[data-part="article-read"]');
    expect([...read.element.children].map((child) => child.getAttribute('data-part') ?? child.textContent?.trim())).toEqual(['Cambiar la clave', 'article-body']);
    expect([...read.get('[data-part="article-body"]').element.children].slice(0, 2).map((child) => child.getAttribute('data-part'))).toEqual(['article-summary', 'article-video']);
    expect(read.get('[data-part="article-video-play"]').attributes('aria-label')).toBe('Reproducir video 1:30');
    expect(wrapper.find('[data-part="article-video-card"]').exists()).toBe(false); // nothing plays where nobody sees it
  });

  it('is added on the sheet of the language that is written, between its summary and its text, and goes with the agent from one to the other', async () => {
    const wrapper = await make({ article: article(), videos: true });
    const sheetOf = (language: string) => wrapper.find(`[data-part="article-written"][data-language="${language}"]`);
    const follows = (before: Element, after: Element): boolean => (before.compareDocumentPosition(after) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
    const inPlace = (language: string): boolean[] => {
      const sheet = sheetOf(language);
      return [sheet.element.contains(card(wrapper).element), follows(sheet.get('[data-part="article-summary"]').element, card(wrapper).element), follows(card(wrapper).element, sheet.get('.rich__page').element)];
    };
    await flushPromises();
    expect(inPlace('es')).toEqual([true, true, true]);
    await choose(wrapper);
    await converted();
    const shown = card(wrapper).element;
    await english(wrapper);
    await flushPromises();
    expect([inPlace('en'), card(wrapper).element === shown]).toEqual([[true, true, true], true]); // the same one, with what it holds
  });

  it('stays while another takes its place, which the agent may give up, and is replaced or taken out in the draft only', async () => {
    const wrapper = await make({ article: article({ status: 'PUBLISHED', published: published({ video: OLD }), draft: null }), videos: true });
    expect(cover(wrapper)).toBe('i0');
    await choose(wrapper);
    await press(wrapper, 'article-video-cancel');
    expect([cover(wrapper), wrapper.emitted('dirty')!.at(-1)]).toEqual(['i0', [false]]);
    turns = [];
    await choose(wrapper);
    await converted();
    expect(cover(wrapper)).toBe('i1');
    await press(wrapper, 'article-video-remove');
    expect(card(wrapper).text()).toContain(copy.video.removed);
    await press(wrapper, 'article-video-restore');
    expect(cover(wrapper)).toBe('i1');
    await press(wrapper, 'article-video-remove');
    await submit(wrapper);
    expect(calls.saveDraft).toHaveBeenCalledExactlyOnceWith('x1', 3, sent({ video: null }));
    expect(calls.publish).not.toHaveBeenCalled();
  });

  describe('heard in the language of its translation (ADR-0179 §6)', () => {
    const TRANSLATED = { title: 'Change the password', summary: 'The steps', text: 'Open your profile.', captions: null, audio: null, screen: null };
    const filmed = () =>
      article({
        status: 'PUBLISHED',
        published: published({ video: OLD, captions: { id: 'c1', videoId: OLD.id, lines: 3 } }),
        draft: null,
        translations: [{ language: 'en', draft: { ...TRANSLATED, videos: [] }, published: null, outdated: false }],
      });
    const row = (wrapper: W) => wrapper.get('[data-part="audio-row"]');
    const upload = async (wrapper: W): Promise<void> => {
      const input = row(wrapper).get<HTMLInputElement>('[data-part="audio-input"]');
      Object.defineProperty(input.element, 'files', { value: [new File(['x'], 'demo-en.mp3')], configurable: true });
      await input.trigger('change');
      await settle();
    };
    beforeEach(() => {
      openSound.mockReset().mockImplementation(() => Promise.resolve(original({ cover: vi.fn(() => Promise.resolve(undefined)) })));
      calls.saveTranslation.mockResolvedValue({ ok: true, version: 4 });
    });

    it('takes only the sound, joined here to the video there is, and saves it with the text of that language', async () => {
      const wrapper = await make({ article: filmed(), videos: true });
      expect(wrapper.find('[data-part="audio-row"]').exists()).toBe(false); // the original has the sound of the video
      await english(wrapper);
      await upload(wrapper);
      const [file, watched] = openSound.mock.calls[0]!;
      await watched();
      expect([file.name, calls.watchVideo.mock.calls]).toEqual(['demo-en.mp3', [['p1', OLD.id]]]);
      expect([row(wrapper).get('[role="status"]').text(), state(wrapper), blocked(wrapper), wrapper.emitted('dirty')!.at(-1)]).toEqual([copy.audio.step.CONVERTING, copy.audio.waiting, ['article-publish'], [true]]);
      await converted();
      expect(calls.startVideo).toHaveBeenCalledExactlyOnceWith('p1', { duration: 90, versions: [{ quality: '480p', width: 640, height: 360, size: 2 }], pictureOf: OLD.id });
      expect([calls.uploadImage.mock.calls, toasts.value.map((toast) => toast.message), cover(wrapper)]).toEqual([[], [copy.audio.arrived], 'i0']);
      await submit(wrapper);
      expect(calls.saveTranslation).toHaveBeenCalledExactlyOnceWith('x1', 'en', 3, { ...TRANSLATED, audio: { id: VIDEO, videoId: OLD.id } });
    });

    it('leaves the original to be published meanwhile, and is given up with the video it was for, which is told before', async () => {
      const wrapper = await make({ article: filmed(), videos: true });
      await english(wrapper);
      await upload(wrapper);
      await wrapper.get('[data-part="language-tabs"] [role="tab"][id$="-tab-es"]').trigger('click');
      await settle();
      expect(blocked(wrapper)).toEqual([]);
      await choose(wrapper);
      expect(wrapper.get('[data-part="article-video-loses"]').text()).toBe('Con otro video, el cliente pierde los subtítulos en español y el audio en inglés: son de este.');
      await press(wrapper, 'article-video-remove');
      await press(wrapper, 'article-video-restore');
      await english(wrapper);
      expect(row(wrapper).text()).toContain('Falta. Mientras tanto se escucha el español.');
      await converted();
      expect(calls.startVideo).not.toHaveBeenCalled();
    });

    it('says in its row why the API does not take it', async () => {
      calls.saveTranslation.mockResolvedValue({ ok: false, code: 'INVALID_ARTICLE', field: 'audio', reason: 'AUDIO_NOT_FOUND' });
      const wrapper = await make({ article: filmed(), videos: true });
      await english(wrapper);
      await upload(wrapper);
      await converted();
      await submit(wrapper);
      expect([row(wrapper).get('[data-part="audio-failure"]').text(), document.activeElement === row(wrapper).element]).toEqual([copy.audio.reasons.AUDIO_NOT_FOUND, true]);
      await press(wrapper, 'audio-remove');
      expect(row(wrapper).find('[data-part="audio-failure"]').exists()).toBe(false);
    });
  });

  it('may be saved without it meanwhile, except a new article, whose page is left when it is saved', async () => {
    const wrapper = await make({ article: article(), access: 'AUTHOR', videos: true });
    await choose(wrapper);
    expect(wrapper.get('[data-part="article-save"]').attributes('disabled')).toBeUndefined();
    await submit(wrapper);
    expect(calls.saveDraft).toHaveBeenCalledOnce();
    expect([coming(wrapper), state(wrapper), wrapper.emitted('dirty')!.at(-1)]).toEqual([true, copy.saved, [true]]);
    const fresh = await make({ videos: true });
    await field(fresh, 'article-title').setValue('Uno');
    await choose(fresh);
    expect([state(fresh), blocked(fresh)]).toEqual([copy.video.waitingNew, ['article-save', 'article-publish']]);
    await field(fresh, 'article-title').trigger('keydown', { key: 'Enter' });
    expect([calls.create.mock.calls, fresh.emitted('created')]).toEqual([[], undefined]); // Enter saves too, and it waits as its button does
  });

  it('is not left behind by a new article when it failed and may still get there: the agent tries again or discards it', async () => {
    calls.completeVideo.mockResolvedValueOnce({ ok: false, code: 'ARTICLE_VIDEO_INCOMPLETE' });
    const wrapper = await make({ videos: true });
    await choose(wrapper);
    await converted();
    expect([state(wrapper), blocked(wrapper), wrapper.emitted('dirty')!.at(-1)]).toEqual([copy.video.failedNew, ['article-save', 'article-publish'], [true]]);
    await press(wrapper, 'article-video-cancel');
    expect([blocked(wrapper), wrapper.emitted('dirty')!.at(-1)]).toEqual([[], [false]]);
    openVideo.mockRejectedValue(new VideoRefusal('VIDEO_UNREADABLE'));
    await choose(wrapper, 'notas.pdf');
    expect(blocked(wrapper)).toEqual([]); // there is nothing of it to lose
  });

  it('says why it did not get here, and goes on when the agent tries again', async () => {
    calls.completeVideo.mockResolvedValueOnce({ ok: false, code: 'ARTICLE_VIDEO_INCOMPLETE' });
    const wrapper = await make({ article: article(), videos: true });
    await choose(wrapper);
    await converted();
    expect(card(wrapper).get('[role="alert"]').text()).toBe(es.errors.ARTICLE_VIDEO_INCOMPLETE);
    expect([blocked(wrapper), wrapper.emitted('dirty')!.at(-1)]).toEqual([[], [true]]); // it holds nothing up, and leaving would lose what was converted
    await press(wrapper, 'article-video-retry');
    await settle();
    expect(turns).toEqual([]);
    expect(cover(wrapper)).toBe('i1');
  });

  it('says that it did not get here to whoever is reading the article as the customer does, where its card is not', async () => {
    calls.completeVideo.mockResolvedValue({ ok: false, code: 'ARTICLE_VIDEO_INCOMPLETE' });
    const wrapper = await make({ article: article(), videos: true });
    await choose(wrapper);
    await view(wrapper, 'read');
    await converted();
    expect(toasts.value.map((toast) => [toast.kind, toast.message])).toEqual([['error', es.errors.ARTICLE_VIDEO_INCOMPLETE]]);
    await view(wrapper, 'write');
    expect(card(wrapper).get('[role="alert"]').text()).toBe(es.errors.ARTICLE_VIDEO_INCOMPLETE);
  });

  it('is given up with a button, or when the page is left, and leaves nothing behind', async () => {
    const chosen = [original(), original()];
    openVideo.mockResolvedValueOnce(chosen[0]).mockResolvedValueOnce(chosen[1]);
    const wrapper = await make({ article: article(), videos: true });
    await choose(wrapper);
    await press(wrapper, 'article-video-cancel');
    expect([coming(wrapper), wrapper.emitted('dirty')!.at(-1)]).toEqual([false, [false]]);
    expect(chosen[0]!.close).toHaveBeenCalledOnce();
    await converted();
    expect(cover(wrapper)).toBeUndefined();
    await choose(wrapper);
    wrapper.unmount();
    expect(chosen[1]!.close).toHaveBeenCalledOnce();
    expect(calls.startVideo).not.toHaveBeenCalled();
  });

  it('gets here all the same when what is saved took the place of what was written meanwhile', async () => {
    calls.saveDraft.mockResolvedValueOnce({ ok: false, code: 'CONCURRENT_MODIFICATION' });
    calls.read.mockResolvedValue(article({ version: 8, draft: content({ text: 'Lo que escribió Ana.' }) }));
    const wrapper = await make({ article: article(), videos: true });
    await choose(wrapper);
    await field(wrapper, 'article-title').setValue('El mío');
    await submit(wrapper);
    await press(wrapper, 'article-use-saved');
    await converted();
    expect([textOf(wrapper), cover(wrapper), wrapper.emitted('dirty')!.at(-1)]).toEqual(['Lo que escribió Ana.', 'i1', [true]]);
  });

  it('is taken from the text it was dropped on when there is none, and said why not when there is one', async () => {
    const text = (wrapper: W) => wrapper.findComponent(ArticleText) as unknown as { props: () => { noVideo?: string }; vm: { $emit: (event: string, file: File) => void } };
    const why = (wrapper: W): string | undefined => text(wrapper).props().noVideo;
    const wrapper = await make({ article: article(), videos: true });
    expect(why(wrapper)).toBeUndefined();
    text(wrapper).vm.$emit('video', new File(['x'], 'a.mp4'));
    await settle();
    expect([coming(wrapper), why(wrapper)]).toEqual([true, copy.video.one]);
    await converted();
    expect(why(wrapper)).toBe(copy.video.taken);
  });

  it('says in its card why the API does not take it, and takes the agent there', async () => {
    calls.saveDraft.mockResolvedValueOnce({ ok: false, code: 'INVALID_ARTICLE', field: 'video', reason: 'VIDEO_NOT_FOUND' });
    const wrapper = await make({ article: article({ draft: content({ video: OLD }) }), videos: true });
    await field(wrapper, 'article-title').setValue('Otro');
    await submit(wrapper);
    expect(card(wrapper).get('[role="alert"]').text()).toBe(copy.videoReasons.VIDEO_NOT_FOUND);
    expect(document.activeElement).toBe(card(wrapper).element);
    await press(wrapper, 'article-video-remove');
    expect(card(wrapper).find('[role="alert"]').exists()).toBe(false);
  });

  it('is of the article, whatever language is on screen, and changed from its own', async () => {
    const wrapper = await make({ article: article({ draft: content({ video: OLD }) }), videos: true });
    await english(wrapper);
    expect(cover(wrapper)).toBe('i0');
    expect(card(wrapper).text()).toContain('El mismo video del español');
    expect(wrapper.find('[data-part="article-video-remove"]').exists()).toBe(false);
    await view(wrapper, 'read');
    expect(wrapper.find('[data-part="article-read"] [data-part="article-video"]').exists()).toBe(true);
    const none = await make({ article: article(), videos: true });
    await english(none);
    expect(none.find('[data-part="article-video-card"]').exists()).toBe(false); // there is nothing to see nor to change
  });

  it('is not offered where the installation keeps none, and one there was is still seen, archived too', async () => {
    expect((await make({ article: article() })).find('[data-part="article-video-card"]').exists()).toBe(false);
    expect(cover(await make({ article: article({ draft: content({ video: OLD }) }) }))).toBe('i0');
    const archived = await make({ article: article({ status: 'ARCHIVED', draft: content({ video: OLD }) }), videos: true });
    expect(archived.find('[data-part="article-video-card"]').exists()).toBe(false);
    expect(archived.find('[data-part="article-read"] [data-part="article-video"]').exists()).toBe(true);
  });
});

describe('the sheet as the customer reads it (board Editor-B)', () => {
  it('shows what is written now, saved or not, and keeps the field that was being written in', async () => {
    const wrapper = await make({ article: article() });
    const switcher = wrapper.get('[role="group"][aria-label="' + copy.view.label + '"]');
    const pressed = (): string[] => switcher.findAll('button').map((button) => button.attributes('aria-pressed')!);
    expect(switcher.findAll('button').map((button) => button.text())).toEqual([copy.view.write, copy.view.read]);
    expect(pressed()).toEqual(['true', 'false']);
    const field_ = wrapper.findComponent(RichTextEditor).vm.$el as HTMLElement;
    await field(wrapper, 'article-title').setValue('Sin guardar');
    await write(wrapper, 'Lo nuevo.');
    await view(wrapper, 'read');
    expect(pressed()).toEqual(['false', 'true']);
    const read = wrapper.get('[data-part="article-read"]');
    expect(read.get('h2').text()).toBe('Sin guardar');
    expect(read.get('[data-part="article-body"]').text()).toContain('Lo nuevo.');
    expect(wrapper.get('[data-part="article-written"]').isVisible()).toBe(false);
    await view(wrapper, 'write');
    expect(wrapper.find('[data-part="article-read"]').exists()).toBe(false);
    expect(wrapper.findComponent(RichTextEditor).vm.$el).toBe(field_);
    expect(textOf(wrapper)).toBe('Lo nuevo.');
    expect(wrapper.get('h1').text()).toBe('Cambiar la clave'); // the page is named by what is saved
  });

  it('takes whoever tries to publish to the field that is wrong, wherever it is', async () => {
    const wrapper = await make({ article: article({ draft: content({ summary: '' }) }) });
    await view(wrapper, 'read');
    await press(wrapper, 'article-publish');
    expect(wrapper.find('[data-part="article-read"]').exists()).toBe(false);
    expect(document.activeElement).toBe(field(wrapper, 'article-summary').element);
    const untopical = await make({ article: article({ draft: content({ topicIds: [] }) }) });
    await tab(untopical, 'activity');
    await press(untopical, 'article-publish');
    expect(untopical.get('[data-part="article-topics"]').isVisible()).toBe(true);
    expect(document.activeElement).toBe(untopical.get('[data-part="article-topics-open"]').element);
  });

  it('has the details as a third view where there is no room for them at the side', async () => {
    const wrapper = await make({ article: article() });
    expect(wrapper.find('[data-part="article-view-details"]').exists()).toBe(false);
    await narrowed(wrapper);
    const page = () => wrapper.get('[data-part="editor-page"]').isVisible();
    const side = () => wrapper.get('[data-part="editor-side"]').isVisible();
    expect([page(), side()]).toEqual([true, false]);
    await view(wrapper, 'details');
    expect([page(), side()]).toEqual([false, true]);
    await field(wrapper, 'article-title').setValue('');
    await submit(wrapper);
    expect([page(), side()]).toEqual([true, false]);
    expect(document.activeElement).toBe(field(wrapper, 'article-title').element);
  });

  it('keeps the switch in sight on a phone, where it goes with the page, whichever view is chosen', async () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener: () => undefined, removeEventListener: () => undefined }));
    const wrapper = await make({ article: article() });
    await narrowed(wrapper);
    expect(wrapper.find('[data-part="editor-actions"] [data-part="article-view-write"]').exists()).toBe(false);
    await view(wrapper, 'details');
    expect(wrapper.get('[data-part="article-view-write"]').isVisible()).toBe(true);
  });

  it('is only read while the article is archived, with no switch', async () => {
    const wrapper = await make({ article: article({ status: 'ARCHIVED' }) });
    expect(wrapper.find('[data-part="article-view-write"]').exists()).toBe(false);
    expect(wrapper.get('[data-part="article-read"] h2').text()).toBe('Cambiar la clave');
  });
});

describe('what is beside the sheet (board Editor-B)', () => {
  it('has only the details for a new article, and asks for the exam and the activity when their tab opens', async () => {
    expect((await make()).find('[role="tab"]').exists()).toBe(false);
    const asked: string[] = [];
    vi.stubGlobal('useApi', () => (url: string) => {
      asked.push(url);
      return Promise.resolve(besideAnswer(url));
    });
    const wrapper = await make({ article: article({ status: 'PUBLISHED', published: published(), draft: null }) });
    expect(wrapper.findAll('[data-part="editor-side"] [role="tab"]').map((button) => button.text())).toEqual([copy.tabs.details, copy.tabs.exam, copy.tabs.activity]);
    expect([asked, calls.versions.mock.calls]).toEqual([[], []]);
    await tab(wrapper, 'exam');
    expect(wrapper.find('[data-part="exam-card"]').exists()).toBe(true);
    expect(asked).toEqual(['/api/knowledge/exams/article/x1']);
    await tab(wrapper, 'activity');
    expect(asked.at(-1)).toContain('/completions');
    expect(calls.versions).toHaveBeenCalledExactlyOnceWith('x1');
    expect(wrapper.findAll('[data-part="article-fact"]').map((line) => line.text())).toEqual([expect.stringMatching(/^Publicado: /), expect.stringMatching(/^Última edición: /)]);
    const author_ = await make({ article: article(), access: 'AUTHOR' });
    expect(author_.findAll('[data-part="editor-side"] [role="tab"]').map((button) => button.text())).toEqual([copy.tabs.details, copy.tabs.activity]);
  });

  describe('where the customer finds it', () => {
    const TREE: Topic[] = [
      { id: 't1', productId: 'p1', name: 'Acceso', parentTopicId: null, depth: 1, archived: false },
      { id: 't3', productId: 'p1', name: 'Login', parentTopicId: 't1', depth: 2, archived: false },
      { id: 't4', productId: 'p1', name: 'Cobros', parentTopicId: null, depth: 1, archived: false },
    ];
    const live = (places: NonNullable<Article['places']>, topicIds = ['t1', 't3'], overrides: Partial<Article> = {}) => article({ status: 'PUBLISHED', draft: null, published: published({ topicIds }), places, ...overrides });
    const lines = (wrapper: W): string[] => wrapper.findAll('[data-part="article-places"] p').map((line) => line.text());
    const shown = async (value: Article, access: ArticleAccess = 'EDITOR'): Promise<string[]> => lines(await make({ article: value, access, topics: TREE }));
    const nowhere = { widget: false, academy: false, courses: [] };

    it('is the widget, the academy and each course, by the topics of what is published', async () => {
      const places = { widget: true, academy: true, courses: [{ id: 'r1', title: 'Primeros pasos en la obra' }] };
      expect(await shown(live(places))).toEqual(['En el widget, al escribir sobre «Acceso».', 'En la academia, en «Acceso».', 'En el curso «Primeros pasos en la obra».']);
      expect(await shown(live({ widget: true, academy: false, courses: [{ id: 'r1', title: 'Uno' }, { id: 'r2', title: 'Dos' }] }, ['t3', 't4'], { draft: content({ topicIds: ['t1'] }) }))).toEqual([
        'En el widget, al escribir sobre «Acceso › Login» y «Cobros».',
        'En los cursos «Uno» y «Dos».',
        copy.pendingNote,
      ]);
    });

    it('is nowhere for a draft, an archived one and a published one the product shows in no place', async () => {
      expect(await shown(article())).toEqual([copy.places.draft]);
      expect(await shown(article(), 'AUTHOR')).toEqual([`${copy.places.draft} ${copy.editorPublishes}`]);
      expect(await shown(article({ status: 'ARCHIVED' }))).toEqual([copy.archivedNote]);
      expect(await shown(live(nowhere))).toEqual(['Aún no tiene dónde aparecer: quien administra Mesa de ayuda enciende las sugerencias del widget o abre la academia en «Configuración».']);
    });
  });

  it('keeps the topics as chips, with the focus on the next one when one is taken away', async () => {
    const topics: Topic[] = [...TOPICS.slice(0, 1), { id: 't4', productId: 'p1', name: 'Cobros', parentTopicId: 't1', depth: 2, archived: false }];
    const wrapper = await make({ article: article({ draft: content({ topicIds: ['t1', 't4'] }) }), topics });
    expect(chips(wrapper)).toEqual(['Cuenta', 'Cuenta › Cobros']);
    const open = wrapper.get('[data-part="article-topics-open"]');
    expect(open.attributes('aria-expanded')).toBe('false');
    expect(wrapper.find('[data-part="article-topics"] input').exists()).toBe(false);
    await chooseTopics(wrapper);
    expect(open.attributes('aria-expanded')).toBe('true');
    expect(wrapper.findAll('[data-part="article-topics"] input[type="checkbox"]')).toHaveLength(2);
    await press(wrapper, 'article-topics-done');
    expect(document.activeElement).toBe(open.element);
    await wrapper.get('button[aria-label="Quitar Cuenta"]').trigger('click');
    await settle();
    expect(chips(wrapper)).toEqual(['Cuenta › Cobros']);
    expect(document.activeElement).toBe(wrapper.get('button[aria-label="Quitar Cuenta › Cobros"]').element);
    await wrapper.get('button[aria-label="Quitar Cuenta › Cobros"]').trigger('click');
    await settle();
    expect(document.activeElement).toBe(open.element);
    expect(wrapper.emitted('dirty')!.at(-1)).toEqual([true]);
  });
});
