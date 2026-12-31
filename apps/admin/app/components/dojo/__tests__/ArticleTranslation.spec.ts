// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import type { Editor } from '@tiptap/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Article, ArticleContent, ArticleTranslation, ArticleTranslationContent, Topic } from '@tasuke/sdk';
import es from '../../../../i18n/locales/es.json';
import { besideAnswer } from '../../../test-support/exam';
import type { ArticleAccess } from '../../../utils/article-access';
import type { ArticleActions } from '../../../utils/articles';
import { contentOfPlainText } from '../../../utils/rich-text';
import RichTextEditor from '../../editor/RichTextEditor.vue';
import ArticleEditor from '../ArticleEditor.vue';

/** ADR-0172 §1, §4: one article in two languages, each with its draft, its publication and the version it is written over. */
const copy = es.dojo.article;
const TOPICS: Topic[] = [{ id: 't1', productId: 'p1', name: 'Cuenta', parentTopicId: null, depth: 1, archived: false }];
const ANA = { agentId: 'a1', displayName: 'Ana' };
const content = (overrides: Partial<ArticleContent> = {}): ArticleContent => ({ title: 'Cambiar la clave', summary: 'Los pasos', text: 'Entra a tu perfil.', topicIds: ['t1'], language: 'es', video: null, videos: [], captions: null, audio: null, screen: null, ...overrides });
const translated = (overrides: Partial<ArticleTranslationContent> = {}): ArticleTranslationContent => ({ title: 'Change the password', summary: 'The steps', text: 'Open your profile.', videos: [], captions: null, audio: null, screen: null, ...overrides });
const publication = (number: number, what: ArticleTranslationContent) => ({ number, content: what, publishedAt: '2026-12-20T12:00:00.000Z', publishedBy: ANA });
const en = (overrides: Partial<ArticleTranslation> = {}): ArticleTranslation => ({ language: 'en', draft: translated(), published: null, outdated: false, ...overrides });
const article = (overrides: Partial<Article> = {}): Article => ({
  id: 'x1', productId: 'p1', status: 'PUBLISHED', version: 3, draft: null, published: { number: 1, content: content(), publishedAt: '2026-12-20T12:00:00.000Z', publishedBy: ANA },
  updatedAt: '2026-12-24T12:00:00.000Z', updatedBy: ANA, review: { owner: ANA, on: null, state: null }, places: null, translations: [], ...overrides,
});

let calls: { [K in keyof ArticleActions]: ReturnType<typeof vi.fn<ArticleActions[K]>> };
beforeEach(() => {
  const saved = (version: number) => vi.fn(() => Promise.resolve({ ok: true as const, version }));
  calls = {
    read: vi.fn(() => Promise.resolve(article({ version: 4, translations: [en()] }))),
    versions: vi.fn(() => Promise.resolve([])),
    version: vi.fn(),
    create: vi.fn(),
    saveDraft: saved(4),
    publish: saved(5),
    change: saved(5),
    saveTranslation: saved(4),
    discardTranslation: saved(5),
    publishTranslation: saved(5),
    withdrawTranslation: saved(5),
    confirmTranslation: saved(5),
    completedBy: vi.fn(() => Promise.resolve(0)),
    renew: saved(4),
    changeReview: saved(4),
    authors: vi.fn(() => Promise.resolve([ANA])),
    uploadImage: vi.fn(),
    watchVideo: vi.fn(),
    startVideo: vi.fn(),
    videoAddress: vi.fn(),
    completeVideo: vi.fn(),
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
  vi.unstubAllGlobals();
});

/** The visual editor opens on the next task. */
const settle = async (): Promise<void> => {
  await new Promise((resolve) => setTimeout(resolve, 0));
  await flushPromises();
};
async function make(options: { article?: Article; access?: ArticleAccess; captionGenerator?: boolean } = {}) {
  const wrapper = mount(ArticleEditor, {
    props: { article: options.article ?? article(), productId: 'p1', productName: 'Mesa de ayuda', access: options.access ?? 'EDITOR', topics: TOPICS, videos: false, captionGenerator: options.captionGenerator ?? false, actions: calls },
    global: { stubs: { NuxtLink: { props: ['to'], template: '<a :href="String(to)"><slot /></a>' } } },
    attachTo: document.body,
  });
  mounted.push(wrapper);
  await settle();
  return wrapper;
}
type W = Awaited<ReturnType<typeof make>>;
const language = async (wrapper: W, code: 'es' | 'en'): Promise<void> => {
  await wrapper.get(`[data-part="language-tabs"] [role="tab"][id$="-tab-${code}"]`).trigger('click');
  await settle();
};
const sheet = (wrapper: W, code: 'es' | 'en') => wrapper.get(`[data-part="article-written"][data-language="${code}"]`);
const field = (wrapper: W, code: 'es' | 'en', part: 'article-title' | 'article-summary') => sheet(wrapper, code).get<HTMLTextAreaElement>(`[data-part="${part}"] textarea`);
const write = async (wrapper: W, code: 'es' | 'en', text: string): Promise<void> => {
  const editor = wrapper.findAllComponents(RichTextEditor).find((candidate) => (candidate.element as Element).closest(`[data-language="${code}"]`) !== null)!;
  (editor.vm as unknown as { editor: Editor }).editor.commands.setContent(contentOfPlainText(text), { emitUpdate: true });
  await flushPromises();
};
const press = async (wrapper: W, part: string): Promise<void> => {
  await wrapper.get(`[data-part="${part}"]`).trigger('click');
  await settle();
};
const submit = async (wrapper: W): Promise<void> => {
  await wrapper.get('form').trigger('submit');
  await settle();
};
const answer = async (wrapper: W, part: string): Promise<void> => {
  wrapper.get(`[data-part="${part}"]`).element.closest('dialog')!.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
  await settle();
};
const mark = (wrapper: W): string => wrapper.find('[data-mark="en"]').exists() ? wrapper.get('[data-mark="en"]').text() : '';
const menu = async (wrapper: W, part: string): Promise<void> => {
  await wrapper.get('[data-part="article-more"]').trigger('click');
  await press(wrapper, part);
};

describe('going from one language to the other (ADR-0172 §1)', () => {
  it('has no tabs while the article does not exist yet', async () => {
    const wrapper = mount(ArticleEditor, { props: { productId: 'p1', productName: 'M', access: 'EDITOR', topics: TOPICS, actions: calls }, global: { stubs: { NuxtLink: true } } });
    mounted.push(wrapper);
    await settle();
    expect(wrapper.find('[data-part="language-tabs"]').exists()).toBe(false);
  });

  it('opens a translation nobody began empty, marked as such, and keeps what was typed in each when going back and forth', async () => {
    const wrapper = await make();
    expect(mark(wrapper)).toBe(es.dojo.languages.missing);
    await field(wrapper, 'es', 'article-title').setValue('Otro título');
    await language(wrapper, 'en');
    expect(field(wrapper, 'en', 'article-title').element.value).toBe('');
    await field(wrapper, 'en', 'article-title').setValue('Change it');
    await write(wrapper, 'en', 'Open your bank.');
    await language(wrapper, 'es');
    expect(field(wrapper, 'es', 'article-title').element.value).toBe('Otro título');
    expect(mark(wrapper)).toBe(copy.unsaved);
    await language(wrapper, 'en');
    expect(field(wrapper, 'en', 'article-title').element.value).toBe('Change it');
    expect(wrapper.emitted('dirty')!.at(-1)).toEqual([true]);
    await submit(wrapper);
    expect(calls.saveTranslation).toHaveBeenCalledExactlyOnceWith('x1', 'en', 3, { title: 'Change it', summary: '', text: 'Open your bank.', captions: null, audio: null, screen: null });
    expect(calls.saveDraft).not.toHaveBeenCalled();
    expect(wrapper.emitted('dirty')!.at(-1)).toEqual([true]); // the original is still to be saved
  });

  it('copies the original as it is on screen, without its subtitles, only while the translation is empty', async () => {
    const captioned = content({ video: { id: 'v1', duration: 90, coverId: null }, captions: { id: 'c1', videoId: 'v1', lines: 42 } });
    const wrapper = await make({ article: article({ published: { number: 1, content: captioned, publishedAt: '2026-12-20T12:00:00.000Z', publishedBy: ANA } }) });
    await field(wrapper, 'es', 'article-title').setValue('Sin guardar');
    await language(wrapper, 'en');
    await press(wrapper, 'article-copy-original');
    expect(field(wrapper, 'en', 'article-title').element.value).toBe('Sin guardar');
    expect(wrapper.find('[data-part="article-copy-original"]').exists()).toBe(false);
    await submit(wrapper);
    expect(calls.saveTranslation).toHaveBeenCalledExactlyOnceWith('x1', 'en', 3, { title: 'Sin guardar', summary: 'Los pasos', text: 'Entra a tu perfil.', captions: null, audio: null, screen: null });
  });

  it('gives each language the subtitles of the video, saved with its text (ADR-0179 §5)', async () => {
    const video = { id: 'v1', duration: 90, coverId: null };
    const row = (code: 'es' | 'en') => wrapper.get(`[data-part="captions-row"][data-language="${code}"]`);
    const upload = async (code: 'es' | 'en', id: string): Promise<void> => {
      calls.addCaptions.mockResolvedValueOnce({ ok: true, id, videoId: 'v1', lines: 1 });
      const input = row(code).get<HTMLInputElement>('[data-part="captions-input"]');
      Object.defineProperty(input.element, 'files', { value: [new File(['00:01.000 --> 00:02.000\nHola'], 'x.vtt')], configurable: true });
      await input.trigger('change');
      await settle();
    };
    const wrapper = await make({ article: article({ published: { number: 1, content: content({ video }), publishedAt: '2026-12-20T12:00:00.000Z', publishedBy: ANA } }) });
    await upload('es', 'c-es');
    expect(wrapper.emitted('dirty')!.at(-1)).toEqual([true]);
    await submit(wrapper);
    expect(calls.saveDraft).toHaveBeenCalledExactlyOnceWith('x1', 3, expect.objectContaining({ captions: { id: 'c-es', videoId: 'v1', lines: 1 } }));

    await language(wrapper, 'en');
    expect([row('es').isVisible(), row('en').isVisible()]).toEqual([false, true]);
    await field(wrapper, 'en', 'article-title').setValue('Change it');
    await upload('en', 'c-en');
    await submit(wrapper);
    expect(calls.saveTranslation).toHaveBeenCalledExactlyOnceWith('x1', 'en', expect.any(Number), expect.objectContaining({ captions: { id: 'c-en', videoId: 'v1', lines: 1 } }));
  });

  it('has a service write those of a language only from a sound where it is spoken (ADR-0179 §7)', async () => {
    const video = { id: 'v1', duration: 90, coverId: null };
    const asked = async (audio: ArticleTranslationContent['audio'], captionGenerator = true) => {
      calls.captionGeneration.mockClear();
      const original = article({ published: { number: 1, content: content({ video }), publishedAt: '2026-12-20T12:00:00.000Z', publishedBy: ANA }, translations: [en({ draft: translated({ audio }) })] });
      const wrapper = await make({ article: original, captionGenerator });
      await language(wrapper, 'en');
      const offers = (code: 'es' | 'en'): boolean => wrapper.find(`[data-part="captions-row"][data-language="${code}"] [data-part="captions-generate"]`).exists();
      return [offers('es'), offers('en'), calls.captionGeneration.mock.calls];
    };
    expect(await asked(null)).toEqual([true, false, [['p1', 'v1']]]);
    expect(await asked({ id: 'a1', videoId: 'v1' })).toEqual([true, true, [['p1', 'v1'], ['p1', 'a1']]]);
    expect(await asked({ id: 'a0', videoId: 'v0' })).toEqual([true, false, [['p1', 'v1']]]);
    expect(await asked({ id: 'a1', videoId: 'v1' }, false)).toEqual([false, false, []]);
  });

  it('says in its row why the API does not take the subtitles of a language', async () => {
    const captions = { id: 'c1', videoId: 'v1', lines: 42 };
    const captioned = content({ video: { id: 'v1', duration: 90, coverId: null }, captions });
    calls.saveDraft.mockResolvedValueOnce({ ok: false, code: 'INVALID_ARTICLE', field: 'captions', reason: 'CAPTIONS_NOT_FOUND' });
    const wrapper = await make({ article: article({ published: { number: 1, content: captioned, publishedAt: '2026-12-20T12:00:00.000Z', publishedBy: ANA } }) });
    await field(wrapper, 'es', 'article-title').setValue('Otro');
    await submit(wrapper);
    const row = wrapper.get('[data-part="captions-row"][data-language="es"]');
    expect(row.get('[data-part="captions-failure"]').text()).toBe(copy.captions.reasons.CAPTIONS_NOT_FOUND);
    expect(document.activeElement).toBe(row.element);
    await row.get('[data-part="captions-remove"]').trigger('click');
    expect(row.find('[data-part="captions-failure"]').exists()).toBe(false);
  });

  it('writes each language over the version it read, moved only by its own saves', async () => {
    calls.saveTranslation.mockResolvedValue({ ok: true, version: 4 });
    calls.saveDraft.mockResolvedValue({ ok: true, version: 5 });
    calls.read.mockResolvedValue(article({ version: 5, translations: [en({ draft: translated({ title: 'One' }) })] }));
    const wrapper = await make({ article: article({ translations: [en()] }) });
    await language(wrapper, 'en');
    await field(wrapper, 'en', 'article-title').setValue('One');
    await submit(wrapper);
    await language(wrapper, 'es');
    await field(wrapper, 'es', 'article-title').setValue('Uno');
    await submit(wrapper);
    expect(calls.saveDraft).toHaveBeenCalledWith('x1', 3, expect.objectContaining({ title: 'Uno' }));
    await language(wrapper, 'en');
    await field(wrapper, 'en', 'article-title').setValue('Two');
    await submit(wrapper);
    expect(calls.saveTranslation).toHaveBeenLastCalledWith('x1', 'en', 4, expect.objectContaining({ title: 'Two' }));
  });

  it('keeps what was typed when somebody else changed that language, and saves it over only when told', async () => {
    calls.saveTranslation.mockResolvedValueOnce({ ok: false, code: 'CONCURRENT_MODIFICATION' });
    calls.read.mockResolvedValue(article({ version: 9, translations: [en({ draft: translated({ title: 'Hers' }) })] }));
    const wrapper = await make({ article: article({ translations: [en()] }) });
    await language(wrapper, 'en');
    await field(wrapper, 'en', 'article-title').setValue('Mine');
    await submit(wrapper);
    expect(wrapper.get('[data-part="article-conflict"]').text()).toContain('Hers');
    expect(field(wrapper, 'en', 'article-title').element.value).toBe('Mine');
    await language(wrapper, 'es');
    expect(wrapper.find('[data-part="article-conflict"]').exists()).toBe(false);
    await language(wrapper, 'en');
    await press(wrapper, 'article-keep-mine');
    expect(calls.saveTranslation).toHaveBeenLastCalledWith('x1', 'en', 9, expect.objectContaining({ title: 'Mine' }));
  });

  it('never writes over what somebody else wrote in the original meanwhile, though it was read along with the translation', async () => {
    const wrapper = await make();
    await field(wrapper, 'es', 'article-title').setValue('Mi título');
    await language(wrapper, 'en');
    expect(wrapper.get('[data-mark="es"]').text()).toBe(copy.unsaved);
    await field(wrapper, 'en', 'article-title').setValue('Password');
    const theirs = article({ version: 5, draft: content({ title: 'El de Berta' }), translations: [en({ draft: translated({ title: 'Password', summary: '', text: '' }) })] });
    calls.read.mockResolvedValue(theirs);
    await submit(wrapper);
    await language(wrapper, 'es');
    calls.saveDraft.mockResolvedValue({ ok: false, code: 'CONCURRENT_MODIFICATION' });
    await submit(wrapper);
    expect(calls.saveDraft).toHaveBeenCalledExactlyOnceWith('x1', 3, expect.objectContaining({ title: 'Mi título' }));
    expect(wrapper.get('[data-part="article-conflict"]').text()).toContain('El de Berta');
    expect(field(wrapper, 'es', 'article-title').element.value).toBe('Mi título');
  });

  it('cannot change the original language of an article with a translation, written or being written', async () => {
    const select = (wrapper: W) => wrapper.get<HTMLSelectElement>('[data-part="article-language"] select').element.disabled;
    const wrapper = await make({ article: article() });
    expect(select(wrapper)).toBe(false);
    await language(wrapper, 'en');
    await field(wrapper, 'en', 'article-title').setValue('Change it');
    expect(select(wrapper)).toBe(true);
    expect(wrapper.get('[data-part="article-language-fixed"]').text()).toBe(copy.translation.languageFixed);
    expect(select(await make({ article: article({ translations: [en()] }) }))).toBe(true);
  });

  it('announces the language on screen', async () => {
    calls.announce.mockResolvedValue([ANA]);
    const wrapper = await make();
    expect(calls.announce).toHaveBeenCalledWith('x1');
    calls.announce.mockResolvedValue([]);
    await language(wrapper, 'en');
    expect(calls.announce).toHaveBeenLastCalledWith('x1', 'en');
    expect(wrapper.find('[data-part="article-editing"]').exists()).toBe(false);
  });
});

describe('what the bar says of the language on screen (ADR-0172 §4)', () => {
  const bar = (wrapper: W) => [wrapper.get('[data-part="article-status"]').text(), wrapper.get('[data-part="article-publish"]').text()];
  const [spanish, english] = [es.dojo.languages.name.es, es.dojo.languages.name.en];
  const says = (words: string, name: string): string => words.replace('{language}', name);

  it('is the article alone while it is written in one', async () => {
    const wrapper = await make();
    expect(bar(wrapper)).toEqual([es.dojo.articles.status.PUBLISHED, copy.publish]);
  });

  it.each([
    ['nobody began', [], copy.languageStatus.missing],
    ['is a draft', [en()], copy.languageStatus.DRAFT],
    ['is published', [en({ draft: null, published: publication(2, translated()) })], copy.languageStatus.PUBLISHED],
  ])('names the one on screen, with its own state, when the other %s', async (_, translations, state) => {
    const wrapper = await make({ article: article({ translations }) });
    await language(wrapper, 'en');
    expect(bar(wrapper)).toEqual([says(state, english), says(copy.publishIn, english)]);
    await field(wrapper, 'en', 'article-title').setValue('Sharper');
    await language(wrapper, 'es');
    expect(bar(wrapper)).toEqual([says(copy.languageStatus.PUBLISHED, spanish), says(copy.publishIn, spanish)]);
  });

  it('is archived whatever the language', async () => {
    const wrapper = await make({ article: article({ status: 'ARCHIVED', published: null, draft: content(), translations: [en()] }) });
    await language(wrapper, 'en');
    expect(wrapper.get('[data-part="article-status"]').text()).toBe(es.dojo.articles.status.ARCHIVED);
  });
});

describe('the actions of a translation (ADR-0172 §4, §5)', () => {
  const published = (overrides: Partial<ArticleTranslation> = {}) => article({ translations: [en({ draft: null, published: publication(2, translated()), ...overrides })] });

  it('publishes it saying which publication of the original was on screen, asking nothing the first time', async () => {
    calls.completedBy.mockResolvedValue(12);
    const wrapper = await make({ article: article({ translations: [en()] }) });
    await language(wrapper, 'en');
    await press(wrapper, 'article-publish');
    expect(calls.completedBy).not.toHaveBeenCalled();
    expect(calls.publishTranslation).toHaveBeenCalledExactlyOnceWith('x1', 'en', { expectedVersion: 3, original: 1 });
    expect(calls.publish).not.toHaveBeenCalled();
  });

  it('asks whether the change matters when it was published before', async () => {
    calls.completedBy.mockResolvedValue(12);
    const wrapper = await make({ article: published() });
    await language(wrapper, 'en');
    await field(wrapper, 'en', 'article-title').setValue('Sharper');
    await press(wrapper, 'article-publish');
    expect(calls.publishTranslation).not.toHaveBeenCalled();
    await wrapper.get('[data-part="article-matters"] input').setValue(true);
    await answer(wrapper, 'article-publish-text');
    expect(calls.saveTranslation).toHaveBeenCalledOnce();
    expect(calls.publishTranslation).toHaveBeenCalledExactlyOnceWith('x1', 'en', { expectedVersion: 4, original: 1, changeMatters: true });
  });

  it('does not publish one while the original is not published, and says why', async () => {
    const wrapper = await make({ article: article({ status: 'DRAFT', published: null, draft: content(), translations: [en()] }) });
    await language(wrapper, 'en');
    const button = wrapper.get('[data-part="article-publish"]');
    expect(button.attributes('aria-disabled')).toBe('true');
    expect(button.text()).toContain(copy.translation.originalFirst);
    await press(wrapper, 'article-publish');
    expect(calls.publishTranslation).not.toHaveBeenCalled();
  });

  it('lets an author write a translation, never publish or withdraw it', async () => {
    const wrapper = await make({ article: published({ draft: translated({ title: 'New' }) }), access: 'AUTHOR' });
    await language(wrapper, 'en');
    expect(wrapper.find('[data-part="article-publish"]').exists()).toBe(false);
    await wrapper.get('[data-part="article-more"]').trigger('click');
    expect(wrapper.find('[data-part="article-discard"]').exists()).toBe(true);
    expect(wrapper.find('[data-part="article-withdraw"]').exists()).toBe(false);
  });

  it('asks before withdrawing it, and keeps it as a draft', async () => {
    calls.read.mockResolvedValue(article({ version: 5, translations: [en()] }));
    const wrapper = await make({ article: published() });
    await language(wrapper, 'en');
    await menu(wrapper, 'article-withdraw');
    expect(calls.withdrawTranslation).not.toHaveBeenCalled();
    await answer(wrapper, 'article-withdraw-text');
    expect(calls.withdrawTranslation).toHaveBeenCalledExactlyOnceWith('x1', 'en', 3);
    expect(field(wrapper, 'en', 'article-title').element.value).toBe('Change the password');
  });

  it('discards its draft, and one never published goes away whole', async () => {
    calls.read.mockResolvedValue(article({ version: 5 }));
    const wrapper = await make({ article: article({ translations: [en()] }) });
    await language(wrapper, 'en');
    await menu(wrapper, 'article-discard');
    expect(wrapper.get('[data-part="article-discard-text"]').text()).toBe(copy.translation.discardNew);
    await answer(wrapper, 'article-discard-text');
    expect(calls.discardTranslation).toHaveBeenCalledExactlyOnceWith('x1', 'en', 3);
    expect(field(wrapper, 'en', 'article-title').element.value).toBe('');
  });

  it('says that it is behind the original, shows the original, and lets an editor keep it as it is', async () => {
    const wrapper = await make({ article: published({ outdated: true }) });
    expect(mark(wrapper)).toBe(es.dojo.languages.outdated);
    await language(wrapper, 'en');
    const notice = wrapper.get('[data-part="article-outdated"]');
    expect(notice.text()).toContain(copy.translation.outdated);
    expect(notice.get('details').text()).toContain('Entra a tu perfil.');
    calls.read.mockResolvedValue(published());
    await press(wrapper, 'article-confirm');
    expect(calls.confirmTranslation).toHaveBeenCalledExactlyOnceWith('x1', 'en', 3, 1);
    expect(wrapper.find('[data-part="article-outdated"]').exists()).toBe(false);
  });

  it('reads an archived article in either language, and writes in none', async () => {
    const wrapper = await make({ article: article({ status: 'ARCHIVED', published: null, draft: content(), translations: [en()] }) });
    await language(wrapper, 'en');
    expect(wrapper.find('[data-part="article-written"]').exists()).toBe(false);
    expect(wrapper.get('[data-part="article-read"] h2').attributes('lang')).toBe('en');
    expect(wrapper.get('[data-part="article-read"] h2').text()).toBe('Change the password');
    expect(wrapper.find('[data-part="article-save"]').exists()).toBe(false);
  });
});

describe('the published versions of an article in two languages (ADR-0172 §4)', () => {
  it('say their language, mark the ones read now, and are read in their own language', async () => {
    const when = { publishedAt: '2026-12-20T12:00:00.000Z', publishedBy: ANA };
    calls.versions.mockResolvedValue([{ number: 2, language: 'en', title: 'Change the password', ...when }, { number: 1, language: 'es', title: 'Cambiar la clave', ...when }]);
    calls.version.mockResolvedValue({ number: 2, content: content({ title: 'Change the password', language: 'en' }), ...when });
    const wrapper = await make({ article: article({ translations: [en({ draft: null, published: publication(2, translated()) })] }) });
    await wrapper.get('[data-part="editor-side"] [role="tab"][id$="-tab-activity"]').trigger('click');
    await settle();
    const versions = wrapper.findAll('[data-part="article-version"]');
    expect(versions.map((version) => version.get('[data-part="article-version-language"]').text())).toEqual([es.dojo.articles.language.en, es.dojo.articles.language.es]);
    expect(wrapper.findAll('[data-part="article-version-current"]')).toHaveLength(2);
    await versions[0]!.get('button').trigger('click');
    await settle();
    expect(wrapper.get('[data-part="article-version-read"] h3').attributes('lang')).toBe('en');
  });
});
