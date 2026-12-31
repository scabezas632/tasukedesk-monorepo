import { describe, expect, it, vi } from 'vitest';
import type { ArticleContent } from '@tasuke/sdk';
import { articleAccessAllows } from '../article-access';
import { articleActions, articleForm, articleFormErrors, articleVideoUrl, emptyArticleForm, reviewDays, sameArticleForm, sameTranslationForm, sameWriting, translationForm, writtenContent } from '../articles';
import type { ArticleForm, KnowledgeApi } from '../articles';

const form = (overrides: Partial<ArticleForm> = {}): ArticleForm => ({ title: 'Cambiar la clave', summary: 'Los pasos', text: 'Texto', topicIds: ['t1'], language: 'es', video: null, captions: null, screen: null, ...overrides });
const content = (overrides: Partial<ArticleContent> = {}): ArticleContent => ({ ...form(), language: 'es', videos: [], audio: null, ...overrides });
const VIDEO = { id: 'v1', duration: 90, coverId: 'i1' };
const CAPTIONS = { id: 'c1', videoId: 'v1', lines: 42 };

describe('the form of an article (ADR-0170 §1)', () => {
  it('needs a title to be saved, and a summary, a text and a topic to be published', () => {
    const empty = emptyArticleForm('es-CL');
    expect(empty.language).toBe('es');
    expect(emptyArticleForm('en').language).toBe('en');
    expect(articleFormErrors({ ...empty, title: '  ' }, { publishing: false, hasTopics: true })).toEqual({ title: 'REQUIRED' });
    expect(articleFormErrors({ ...empty, title: 'Uno' }, { publishing: false, hasTopics: true })).toEqual({});
    expect(articleFormErrors({ ...empty, title: 'Uno' }, { publishing: true, hasTopics: true })).toEqual({ summary: 'REQUIRED', text: 'REQUIRED', topicIds: 'REQUIRED' });
    expect(articleFormErrors(form({ topicIds: [] }), { publishing: true, hasTopics: false })).toEqual({});
  });

  it('counts characters as the API does', () => {
    expect(articleFormErrors(form({ title: '😀'.repeat(120) }), { publishing: false, hasTopics: true })).toEqual({});
    expect(articleFormErrors(form({ title: 'x'.repeat(121), summary: 'x'.repeat(301) }), { publishing: true, hasTopics: true })).toEqual({ title: 'TOO_LONG', summary: 'TOO_LONG' });
    expect([50_000, 50_001].map((size) => articleFormErrors(form({ text: 'x'.repeat(size) }), { publishing: true, hasTopics: true }))).toEqual([{}, { text: 'TOO_LONG' }]); // the transcript of half an hour fits
  });

  it('takes a screen with its name and an address that opens safely, or none (ADR-0189)', () => {
    const wrong = (name: string, url: string) => articleFormErrors(form({ screen: { name, url } }), { publishing: false, hasTopics: true });
    expect([wrong('Documentos', 'https://app.example.test/documents'), wrong(' ', '')]).toEqual([{}, {}]);
    expect([wrong('Documentos', ' '), wrong('', 'https://app.example.test')]).toEqual([{ 'screen.url': 'REQUIRED' }, { 'screen.name': 'REQUIRED' }]);
    for (const url of ['app.example.test', 'http://app.example.test', 'javascript:alert(1)', 'https://ana:clave@app.example.test']) expect(wrong('Documentos', url)).toEqual({ 'screen.url': 'INVALID' });
    expect(wrong('x'.repeat(41), `https://app.example.test/${'x'.repeat(500)}`)).toEqual({ 'screen.name': 'TOO_LONG', 'screen.url': 'TOO_LONG' });
  });

  it('changed when its screen did, in any language', () => {
    const [one, other] = [{ name: 'Documentos', url: 'https://app.example.test' }, { name: 'Archivos', url: 'https://app.example.test' }];
    expect([[one, { ...one }], [one, other], [one, null], [null, null]].map(([a, b]) => sameArticleForm(form({ screen: a ?? null }), form({ screen: b ?? null })))).toEqual([true, false, false, true]);
    expect([[one, { ...one }], [one, other]].map(([a, b]) => sameTranslationForm({ ...translationForm(), screen: a ?? null }, { ...translationForm(), screen: b ?? null }))).toEqual([true, false]);
  });

  it('is the same with its topics in another order', () => {
    expect(sameArticleForm(form({ topicIds: ['a', 'b'] }), form({ topicIds: ['b', 'a'] }))).toBe(true);
    for (const change of [{ title: 'x' }, { summary: 'x' }, { text: 'x' }, { language: 'en' as const }, { topicIds: [] }, { video: VIDEO }]) expect(sameArticleForm(form(), form(change))).toBe(false);
    for (const [video, same] of [[{ ...VIDEO }, true], [{ ...VIDEO, id: 'v2' }, false], [{ ...VIDEO, coverId: null }, false], [null, false]] as const) expect(sameArticleForm(form({ video: VIDEO }), form({ video }))).toBe(same);
  });

  it('starts from the draft, or from what is published without one', () => {
    const published = { number: 1, content: content({ title: 'Publicado' }), publishedAt: '', publishedBy: null };
    expect(writtenContent({ draft: content({ title: 'Borrador' }), published })?.title).toBe('Borrador');
    expect(writtenContent({ draft: null, published })?.title).toBe('Publicado');
    expect(articleForm(content({ video: VIDEO, videos: [{ id: 'v1', duration: 90 }] }))).toEqual(form({ video: VIDEO })); // what the API adds is not written back
  });
});

describe('the access to the articles (ADR-0170 §9)', () => {
  it('offers what the access of the agent includes', () => {
    expect([articleAccessAllows('READER', 'AUTHOR'), articleAccessAllows('AUTHOR', 'AUTHOR'), articleAccessAllows('AUTHOR', 'EDITOR'), articleAccessAllows('ADMIN', 'EDITOR'), articleAccessAllows(undefined, 'READER')]).toEqual([false, true, false, true, false]);
  });
});

describe('until when an article is valid (ADR-0170 §3)', () => {
  it('may be reviewed from tomorrow to two years ahead, in UTC', () => {
    expect(reviewDays(Date.parse('2026-12-24T23:30:00.000Z'))).toEqual({ first: '2026-12-25', last: '2028-12-24' });
    expect(reviewDays(Date.parse('2028-02-29T10:00:00.000Z'))).toEqual({ first: '2028-03-01', last: '2030-02-28' });
  });

  it('tells a change of its validity from one of what is written', () => {
    const published = { number: 2, content: content(), publishedAt: '', publishedBy: null };
    const read = { status: 'PUBLISHED' as const, draft: content({ title: 'Borrador' }), published };
    expect(sameWriting(read, { ...read, draft: content({ title: 'Borrador' }) })).toBe(true);
    for (const change of [{ draft: null }, { draft: content() }, { status: 'ARCHIVED' as const }, { published: { ...published, number: 3 } }]) expect(sameWriting(read, { ...read, ...change })).toBe(false);
  });
});

describe('the calls of an article', () => {
  it('renews it, changes its review, and reads who may be in charge', async () => {
    const api = vi.fn((url: string): Promise<unknown> => Promise.resolve(url.endsWith('/authors') ? { items: [{ agentId: 'a1', displayName: 'Ana' }] } : { version: 3 }));
    const actions = articleActions(api);
    expect(await actions.renew('x1', 2)).toMatchObject({ ok: true, version: 3 });
    expect(api).toHaveBeenLastCalledWith('/api/knowledge/articles/x1/renew', { method: 'POST', body: { expectedVersion: 2 } });
    expect(await actions.changeReview('x1', 3, { ownerId: 'a1', reviewOn: '2027-03-01' })).toMatchObject({ ok: true });
    expect(api).toHaveBeenLastCalledWith('/api/knowledge/articles/x1/review', { method: 'PUT', body: { ownerId: 'a1', reviewOn: '2027-03-01', expectedVersion: 3 } });
    expect(await actions.authors('p1')).toEqual([{ agentId: 'a1', displayName: 'Ana' }]);
    expect(api).toHaveBeenLastCalledWith('/api/knowledge/products/p1/authors');
  });

  it('names the version it changes, and answers a refusal with its field instead of rejecting', async () => {
    const api = vi.fn((url: string, options?: { method: string; body?: unknown }): Promise<unknown> => (url.endsWith('/publish') ? Promise.reject(Object.assign(new Error('refused'), { data: { data: { code: 'INVALID_ARTICLE', field: 'summary', reason: 'REQUIRED' } } })) : Promise.resolve({ version: 3, options })));
    const actions = articleActions(api);
    expect(await actions.saveDraft('a1', 2, form())).toMatchObject({ ok: true, version: 3 });
    expect(api).toHaveBeenLastCalledWith('/api/knowledge/articles/a1/draft', { method: 'PUT', body: { ...form(), expectedVersion: 2 } });
    expect(await actions.publish('a1', 3, false)).toEqual({ ok: false, code: 'INVALID_ARTICLE', field: 'summary', reason: 'REQUIRED' });
  });

  it('names its video and the cover of it, not how long it is, which the API knows (ADR-0179 §1)', async () => {
    const api = vi.fn<KnowledgeApi>(() => Promise.resolve({ id: 'x1', version: 1 }));
    const actions = articleActions(api);
    await actions.create('p1', form({ video: VIDEO }));
    await actions.saveDraft('x1', 1, form({ video: { ...VIDEO, coverId: null } }));
    await actions.saveDraft('x1', 2, form());
    expect(api.mock.calls.map(([, options]) => (options?.body as { video: unknown }).video)).toEqual([{ id: 'v1', coverId: 'i1' }, { id: 'v1', coverId: null }, null]);
  });

  it('names the subtitles of each language, not what the API knows of them, and says when they are what changed (ADR-0179 §5)', async () => {
    const api = vi.fn<KnowledgeApi>().mockResolvedValue({ id: 'x1', version: 1 });
    const actions = articleActions(api);
    await actions.saveDraft('x1', 1, form({ captions: CAPTIONS }));
    await actions.saveDraft('x1', 2, form());
    expect(api.mock.calls.map(([, options]) => (options?.body as { captions: unknown }).captions)).toEqual(['c1', null]);
    const words = translationForm({ ...form(), captions: CAPTIONS });
    expect([articleForm(content({ captions: CAPTIONS })).captions, words.captions, translationForm().captions]).toEqual([CAPTIONS, CAPTIONS, null]);
    for (const [captions, same] of [[{ ...CAPTIONS }, true], [{ ...CAPTIONS, id: 'c2' }, false], [null, false]] as const) {
      expect([sameArticleForm(form({ captions: CAPTIONS }), form({ captions })), sameTranslationForm(words, { ...words, captions })]).toEqual([same, same]);
    }
  });

  it('says that the video is what the API refused', async () => {
    const actions = articleActions(() => Promise.reject(Object.assign(new Error('refused'), { data: { data: { code: 'INVALID_ARTICLE', field: 'video', reason: 'VIDEO_NOT_FOUND' } } })));
    expect(await actions.saveDraft('a1', 2, form({ video: VIDEO }))).toEqual({ ok: false, code: 'INVALID_ARTICLE', field: 'video', reason: 'VIDEO_NOT_FOUND' });
  });

  it('publishes with the mark of a change that matters only when it is given (ADR-0170 §5)', async () => {
    const api = vi.fn<KnowledgeApi>(() => Promise.resolve({ version: 5 }));
    const actions = articleActions(api);
    await actions.publish('x1', 4, true);
    await actions.publish('x1', 4, false);
    expect(api.mock.calls.map(([url, options]) => [url, options?.body])).toEqual([
      ['/api/knowledge/articles/x1/publish', { expectedVersion: 4, changeMatters: true }],
      ['/api/knowledge/articles/x1/publish', { expectedVersion: 4 }],
    ]);
  });

  it('tells how many people completed it', async () => {
    const actions = articleActions((url) => Promise.resolve({ '/api/knowledge/articles/x1/completions?limit=1': { total: 12, items: [], nextCursor: null } }[url]));
    expect(await actions.completedBy('x1')).toBe(12);
  });

  it('sends each language of an article to its own routes, with the version and the publication of the original it was written over (ADR-0172 §4)', async () => {
    const api = vi.fn<KnowledgeApi>(() => Promise.resolve({ version: 2 }));
    const actions = articleActions(api);
    const url = '/api/knowledge/articles/x1/translations/en';
    await actions.saveTranslation('x1', 'en', 1, { title: 'T', summary: 'S', text: 'X', captions: CAPTIONS, audio: { id: 'a1', videoId: 'v1' }, screen: { name: 'Documents', url: 'https://app.example.test/documents' } });
    await actions.publishTranslation('x1', 'en', { expectedVersion: 1, original: 4 });
    await actions.publishTranslation('x1', 'en', { expectedVersion: 1, original: 4, changeMatters: true });
    await actions.discardTranslation('x1', 'en', 1);
    await actions.withdrawTranslation('x1', 'en', 1);
    await actions.confirmTranslation('x1', 'en', 1, 4);
    await actions.announce('x1', 'en');
    await actions.announce('x1');
    expect(api.mock.calls).toEqual([
      [`${url}/draft`, { method: 'PUT', body: { title: 'T', summary: 'S', text: 'X', captions: 'c1', audio: 'a1', screen: { name: 'Documents', url: 'https://app.example.test/documents' }, expectedVersion: 1 } }],
      [`${url}/publish`, { method: 'POST', body: { expectedVersion: 1, original: 4 } }],
      [`${url}/publish`, { method: 'POST', body: { expectedVersion: 1, original: 4, changeMatters: true } }],
      [`${url}/discard-draft`, { method: 'POST', body: { expectedVersion: 1 } }],
      [`${url}/withdraw`, { method: 'POST', body: { expectedVersion: 1 } }],
      [`${url}/confirm`, { method: 'POST', body: { expectedVersion: 1, original: 4 } }],
      ['/api/knowledge/articles/x1/editing?language=en', { method: 'PUT' }],
      ['/api/knowledge/articles/x1/editing', { method: 'PUT' }],
    ]);
  });

  it('announces a video, asks where each of its versions goes, and says that they were sent (ADR-0170 §1)', async () => {
    const address = { method: 'PUT', url: 'https://store.example/v', headers: {}, expiresAt: '' };
    const api = vi.fn<KnowledgeApi>((url) => (url.endsWith('/completion') ? Promise.reject(Object.assign(new Error('refused'), { data: { data: { code: 'ARTICLE_VIDEO_INCOMPLETE' } } })) : Promise.resolve(url.endsWith('/uploads') ? address : { id: 'v1' })));
    const actions = articleActions(api);
    const video = { duration: 90, versions: [{ quality: '480p' as const, width: 854, height: 480, size: 1000 }] };
    expect(await actions.startVideo('p/1', video)).toEqual({ ok: true, id: 'v1' });
    expect(await actions.videoAddress('p/1', 'v1', '480p')).toEqual({ ok: true, ...address });
    expect(await actions.completeVideo('p/1', 'v1')).toEqual({ ok: false, code: 'ARTICLE_VIDEO_INCOMPLETE' });
    expect(api.mock.calls).toEqual([
      ['/api/knowledge/products/p%2F1/videos', { method: 'POST', body: video }],
      ['/api/knowledge/products/p%2F1/videos/v1/uploads', { method: 'POST', body: { quality: '480p' } }],
      ['/api/knowledge/products/p%2F1/videos/v1/completion', { method: 'POST' }],
    ]);
    expect(articleVideoUrl('p/1', 'v1')).toBe('/api/knowledge/products/p%2F1/videos/v1');
  });

  it('asks a service for the subtitles of a video, how they are going, and to forget them (ADR-0179 §7)', async () => {
    const generation = { status: 'WRITING', language: 'en', captions: null, reason: null };
    const api = vi.fn<KnowledgeApi>((_url, options) => Promise.resolve(options === undefined ? { generation } : options.method === 'POST' ? generation : undefined));
    const actions = articleActions(api);
    expect(await actions.captionGeneration('p/1', 'v1')).toEqual(generation);
    expect(await actions.generateCaptions('p/1', 'v1', 'en')).toEqual({ ok: true, ...generation });
    expect(await actions.discardCaptionGeneration('p/1', 'v1')).toEqual({ ok: true });
    const url = '/api/knowledge/products/p%2F1/videos/v1/caption-generation';
    expect(api.mock.calls).toEqual([[url], [url, { method: 'POST', body: { language: 'en' } }], [url, { method: 'DELETE' }]]);
  });

  it('never fails for the notice of who else is editing', async () => {
    const actions = articleActions(() => Promise.reject(new Error('offline')));
    expect(await actions.announce('a1')).toEqual([]);
    await expect(actions.leave('a1')).resolves.toBeUndefined();
  });
});
