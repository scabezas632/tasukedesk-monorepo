import { describe, expect, it, vi } from 'vitest';
import type { ArticleListItem, Topic } from '@tasuke/sdk';
import { articleAccessAllows, articleActions, articleFormErrors, emptyArticleForm, sameArticleForm, shownArticles, writtenContent } from '../articles';
import type { ArticleForm } from '../articles';

const form = (overrides: Partial<ArticleForm> = {}): ArticleForm => ({ title: 'Cambiar la clave', summary: 'Los pasos', text: 'Texto', topicIds: ['t1'], language: 'es', ...overrides });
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
  });

  it('is the same with its topics in another order', () => {
    expect(sameArticleForm(form({ topicIds: ['a', 'b'] }), form({ topicIds: ['b', 'a'] }))).toBe(true);
    for (const change of [{ title: 'x' }, { summary: 'x' }, { text: 'x' }, { language: 'en' as const }, { topicIds: [] }]) expect(sameArticleForm(form(), form(change))).toBe(false);
  });

  it('starts from the draft, or from what is published without one', () => {
    const published = { number: 1, content: form({ title: 'Publicado' }), publishedAt: '', publishedBy: null };
    expect(writtenContent({ draft: form({ title: 'Borrador' }), published })?.title).toBe('Borrador');
    expect(writtenContent({ draft: null, published })?.title).toBe('Publicado');
  });
});

describe('the list of articles (ADR-0170 §9)', () => {
  const item = (id: string, overrides: Partial<ArticleListItem> = {}): ArticleListItem => ({ id, status: 'PUBLISHED', title: id, topicIds: [], language: 'es', hasDraft: false, publishedAt: null, updatedAt: '', updatedBy: null, ...overrides });
  const all = [item('Contraseña', { topicIds: ['t2'] }), item('Factura', { status: 'DRAFT', topicIds: ['t1'] }), item('Vieja', { status: 'ARCHIVED', topicIds: ['t3'] })];
  const topics = [topic('t1'), topic('t2', 't1'), topic('t3')];
  const shown = (filters: object): string[] => shownArticles(all, topics, { query: '', state: 'CURRENT', topicId: '', ...filters }).map((article) => article.id);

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

  it('offers what the access of the agent includes', () => {
    expect([articleAccessAllows('READER', 'AUTHOR'), articleAccessAllows('AUTHOR', 'AUTHOR'), articleAccessAllows('AUTHOR', 'EDITOR'), articleAccessAllows('ADMIN', 'EDITOR'), articleAccessAllows(undefined, 'READER')]).toEqual([false, true, false, true, false]);
  });
});

describe('the calls of an article', () => {
  it('names the version it changes, and answers a refusal with its field instead of rejecting', async () => {
    const api = vi.fn((url: string, options?: { method: string; body?: unknown }): Promise<unknown> => (url.endsWith('/publish') ? Promise.reject(Object.assign(new Error('refused'), { data: { data: { code: 'INVALID_ARTICLE', field: 'summary', reason: 'REQUIRED' } } })) : Promise.resolve({ version: 3, options })));
    const actions = articleActions(api);
    expect(await actions.saveDraft('a1', 2, form())).toMatchObject({ ok: true, version: 3 });
    expect(api).toHaveBeenLastCalledWith('/api/knowledge/articles/a1/draft', { method: 'PUT', body: { ...form(), expectedVersion: 2 } });
    expect(await actions.change('a1', 'publish', 3)).toEqual({ ok: false, code: 'INVALID_ARTICLE', field: 'summary', reason: 'REQUIRED' });
  });

  it('never fails for the notice of who else is editing', async () => {
    const actions = articleActions(() => Promise.reject(new Error('offline')));
    expect(await actions.announce('a1')).toEqual([]);
    await expect(actions.leave('a1')).resolves.toBeUndefined();
  });
});
