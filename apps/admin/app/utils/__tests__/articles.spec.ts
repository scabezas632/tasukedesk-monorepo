import { describe, expect, it, vi } from 'vitest';
import type { ArticleContent, ArticleListItem, ArticleReview, Topic } from '@tasuke/sdk';
import { articleAccessAllows } from '../article-access';
import { articleActions, articleForm, articleFormErrors, articleOwners, articleVideoUrl, emptyArticleForm, EVERY_ARTICLE, NO_OWNER, reviewDays, sameArticleForm, sameWriting, shownArticles, writtenContent } from '../articles';
import type { ArticleForm, KnowledgeApi } from '../articles';

const form = (overrides: Partial<ArticleForm> = {}): ArticleForm => ({ title: 'Cambiar la clave', summary: 'Los pasos', text: 'Texto', topicIds: ['t1'], language: 'es', ...overrides });
const content = (overrides: Partial<ArticleContent> = {}): ArticleContent => ({ ...form(), language: 'es', videos: [], ...overrides });
const topic = (id: string, parentTopicId: string | null = null): Topic => ({ id, productId: 'p', name: id, parentTopicId, depth: parentTopicId === null ? 1 : 2, archived: false });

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

  it('is the same with its topics in another order', () => {
    expect(sameArticleForm(form({ topicIds: ['a', 'b'] }), form({ topicIds: ['b', 'a'] }))).toBe(true);
    for (const change of [{ title: 'x' }, { summary: 'x' }, { text: 'x' }, { language: 'en' as const }, { topicIds: [] }]) expect(sameArticleForm(form(), form(change))).toBe(false);
  });

  it('starts from the draft, or from what is published without one', () => {
    const published = { number: 1, content: content({ title: 'Publicado' }), publishedAt: '', publishedBy: null };
    expect(writtenContent({ draft: content({ title: 'Borrador' }), published })?.title).toBe('Borrador');
    expect(writtenContent({ draft: null, published })?.title).toBe('Publicado');
    expect(articleForm(content({ videos: [{ id: 'v1', duration: 90 }] }))).toEqual(form()); // what the API adds is not written back
  });
});

describe('the list of articles (ADR-0170 §9)', () => {
  const item = (id: string, overrides: Partial<ArticleListItem> = {}): ArticleListItem => ({ id, status: 'PUBLISHED', title: id, topicIds: [], language: 'es', hasDraft: false, publishedAt: null, updatedAt: '', updatedBy: null, review: null, ...overrides });
  const all = [item('Contraseña', { topicIds: ['t2'] }), item('Factura', { status: 'DRAFT', topicIds: ['t1'] }), item('Vieja', { status: 'ARCHIVED', topicIds: ['t3'] })];
  const topics = [topic('t1'), topic('t2', 't1'), topic('t3')];
  const shown = (filters: object): string[] => shownArticles(all, topics, { ...EVERY_ARTICLE, ...filters }).map((article) => article.id);

  it('leaves the archived ones out unless they are asked for, and finds a title without its accents', () => {
    expect(shown({})).toEqual(['Contraseña', 'Factura']);
    expect(shown({ state: 'DRAFT' })).toEqual(['Factura']);
    expect(shown({ state: 'ARCHIVED' })).toEqual(['Vieja']);
    expect(shown({ query: ' CONTRASEÑA ' })).toEqual(['Contraseña']);
    expect(shown({ query: 'contrasena' })).toEqual(['Contraseña']);
  });

  it('takes the subtopics of a topic with it', () => {
    expect(shown({ topicId: 't1' })).toEqual(['Contraseña', 'Factura']);
    expect(shown({ topicId: 't2' })).toEqual(['Contraseña']);
  });

  it('finds those to review, the most overdue first, and those of a person or of nobody', () => {
    const ana = { agentId: 'a1', displayName: 'Ana' };
    const luis = { agentId: 'a2', displayName: 'Luis' };
    const of = (owner: ArticleReview['owner'], on: string, state: ArticleReview['state']) => ({ review: { owner, on, state } });
    const some = [item('due', of(luis, '2027-01-02', 'DUE')), item('late', of(ana, '2026-12-01', 'OVERDUE')), item('fine', of(null, '2027-06-24', 'CURRENT')), item('mine', of(ana, '2027-06-24', 'CURRENT'))];
    const found = (filters: object): string[] => shownArticles(some, [], { ...EVERY_ARTICLE, ...filters }).map((article) => article.id);
    expect(found({ state: 'REVIEW' })).toEqual(['late', 'due']);
    expect(found({ ownerId: 'a1' })).toEqual(['late', 'mine']);
    expect(found({ ownerId: NO_OWNER })).toEqual(['fine']);
    expect(articleOwners(some)).toEqual([ana, luis]);
  });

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

  it('tells how many people completed it and the paths the customers see it in, by their names', async () => {
    const path = (title: string, status: string, articleIds: string[]) => ({ id: title, title, status, articleIds });
    const answers: Record<string, unknown> = {
      '/api/knowledge/articles/x1/completions?limit=1': { total: 12, items: [], nextCursor: null },
      '/api/knowledge/learning-paths?productId=p1': { items: [path('Cobros', 'PUBLISHED', ['x2', 'x1']), path('Vieja', 'ARCHIVED', ['x1']), path('Por publicar', 'DRAFT', ['x1']), path('Otra', 'PUBLISHED', ['x2'])] },
    };
    const actions = articleActions((url) => Promise.resolve(answers[url]));
    expect(await actions.completedBy('x1')).toBe(12);
    expect(await actions.pathsOf('p1', 'x1')).toEqual(['Cobros']);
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

  it('never fails for the notice of who else is editing', async () => {
    const actions = articleActions(() => Promise.reject(new Error('offline')));
    expect(await actions.announce('a1')).toEqual([]);
    await expect(actions.leave('a1')).resolves.toBeUndefined();
  });
});
