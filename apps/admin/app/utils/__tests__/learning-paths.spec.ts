import { describe, expect, it, vi } from 'vitest';
import type { LearningPathListItem } from '@tasuke/sdk';
import { emptyPathForm, inItsLanguage, learningPathActions, listedSteps, pathForm, pathFormErrors, pathsShown, pathTranslationState, pathWordsIn, samePathForm, withPathWords } from '../learning-paths';
import type { KnowledgeApi } from '../articles';
import type { LearningPathForm } from '../learning-paths';

const form = (overrides: Partial<LearningPathForm> = {}): LearningPathForm => ({ title: 'Primeros pasos', description: 'Para empezar', articleIds: ['x1', 'x2'], certificate: false, language: 'es', translations: [], ...overrides });
const path = (id: string, overrides: Partial<LearningPathListItem> = {}): LearningPathListItem => ({ id, title: id, status: 'PUBLISHED', languages: ['es'], articleIds: ['x1'], certificate: false, exam: null, finishers: 0, updatedAt: '', updatedBy: null, ...overrides });

describe('the form of a learning path (ADR-0170 §5)', () => {
  it('needs a title to be saved, and a description and an article for the customers to see it', () => {
    expect(pathFormErrors(emptyPathForm(), false)).toEqual({ title: 'REQUIRED' });
    expect(pathFormErrors(form({ description: '', articleIds: [] }), false)).toEqual({});
    expect(pathFormErrors(form({ description: ' ', articleIds: [] }), true)).toEqual({ description: 'REQUIRED', articleIds: 'REQUIRED' });
    expect(pathFormErrors(form(), true)).toEqual({});
  });

  it('counts as the API does', () => {
    expect(pathFormErrors(form({ title: '😀'.repeat(120), description: 'x'.repeat(300) }), false)).toEqual({});
    const long = form({ title: 'x'.repeat(121), description: 'x'.repeat(301), articleIds: Array.from({ length: 51 }, (_, at) => `a${at}`) });
    expect(pathFormErrors(long, false)).toEqual({ title: 'TOO_LONG', description: 'TOO_LONG', articleIds: 'TOO_LONG' });
  });

  it('is another one with its articles in another order, or once it gives a certificate', () => {
    expect(samePathForm(form(), form())).toBe(true);
    for (const change of [{ title: 'x' }, { description: 'x' }, { articleIds: ['x2', 'x1'] }, { articleIds: ['x1'] }, { certificate: true }]) expect(samePathForm(form(), form(change))).toBe(false);
  });
});

/** ADR-0172 §5: a path has a title and a description in each language, and one order of articles. */
describe('a learning path in two languages', () => {
  const english = { language: 'en' as const, title: 'First steps', description: 'To begin' };

  it('keeps what it says in each, and is another one when either changes', () => {
    expect(pathWordsIn(form(), 'es')).toEqual({ title: 'Primeros pasos', description: 'Para empezar' });
    expect(pathWordsIn(form(), 'en')).toEqual({ title: '', description: '' });
    const both = withPathWords(withPathWords(form(), 'en', { title: 'First steps' }), 'en', { description: 'To begin' });
    expect(both).toEqual(form({ translations: [english] }));
    expect(withPathWords(both, 'es', { title: 'Otra' })).toEqual(form({ title: 'Otra', translations: [english] }));
    expect([samePathForm(both, form({ translations: [english] })), samePathForm(both, form()), samePathForm(form(), withPathWords(form(), 'en', { title: ' ' }))]).toEqual([true, false, true]);
    expect(pathForm({ ...form(), translations: [english] })).toEqual(both);
  });

  it('is told of in the other one once both are written', () => {
    const state = (translations: LearningPathForm['translations']) => pathTranslationState(form({ translations }), 'en');
    expect([state([]), state([{ ...english, description: ' ' }]), state([english])]).toEqual(['missing', 'partial', 'whole']);
  });

  it('is of the language it was written in, when nothing was written in the one it opened with', () => {
    const written = form({ title: ' ', description: '', translations: [english] });
    expect(inItsLanguage(written)).toEqual(form({ language: 'en', title: 'First steps', description: 'To begin' }));
    for (const same of [form(), form({ translations: [english] }), emptyPathForm(), form({ title: '', translations: [english] })]) expect(inItsLanguage(same)).toBe(same);
  });

  it('is as short in each', () => {
    expect(pathFormErrors(form({ translations: [{ ...english, title: 'x'.repeat(121) }] }), false)).toEqual({ translations: 'TOO_LONG' });
    expect(pathFormErrors(form({ translations: [{ ...english, description: 'x'.repeat(301) }] }), true)).toEqual({ translations: 'TOO_LONG' });
    expect(pathFormErrors(form({ translations: [{ ...english, description: '' }] }), true)).toEqual({});
  });
});

describe('the list of learning paths', () => {
  const all = [path('Cobros'), path('Facturación', { status: 'DRAFT' }), path('Vieja', { status: 'ARCHIVED' })];
  const names = (query: string) => Object.values(pathsShown(all, query)).map((list) => list.map(({ id }) => id));

  it('keeps the archived ones apart, and looks in all of them for a title, without its accents', () => {
    expect(names(' ')).toEqual([['Cobros', 'Facturación'], ['Vieja']]);
    expect(names(' facturacion')).toEqual([['Facturación'], []]);
    expect(names('vieja')).toEqual([['Vieja'], []]);
    expect(names('nada')).toEqual([[], []]);
  });

  it('gives each path six steps at most, the ones that end it counted', () => {
    const ids = ['a', 'b', 'c', 'd', 'e', 'f', 'g'];
    expect(listedSteps(ids.slice(0, 6), 0)).toEqual({ shown: ids.slice(0, 6), more: 0 });
    expect(listedSteps(ids, 0)).toEqual({ shown: ids.slice(0, 5), more: 2 });
    expect(listedSteps(ids.slice(0, 4), 2)).toEqual({ shown: ids.slice(0, 4), more: 0 });
    expect(listedSteps(ids.slice(0, 5), 2)).toEqual({ shown: ids.slice(0, 3), more: 2 });
  });
});

describe('the calls of a learning path', () => {
  it('creates, saves and changes it at the version it names', async () => {
    const api = vi.fn<KnowledgeApi>(() => Promise.resolve({ id: 'r/1', version: 4 }));
    const actions = learningPathActions(api);
    expect(await actions.create('p1', form())).toEqual({ ok: true, id: 'r/1', version: 4 });
    expect(await actions.save('r/1', 3, form())).toMatchObject({ ok: true, version: 4 });
    expect(await actions.change('r/1', 'archive', 4)).toMatchObject({ ok: true, version: 4 });
    await actions.read('r/1');
    expect(api.mock.calls).toEqual([
      ['/api/knowledge/learning-paths', { method: 'POST', body: { productId: 'p1', ...form() } }],
      ['/api/knowledge/learning-paths/r%2F1', { method: 'PUT', body: { ...form(), expectedVersion: 3 } }],
      ['/api/knowledge/learning-paths/r%2F1/archive', { method: 'POST', body: { expectedVersion: 4 } }],
      ['/api/knowledge/learning-paths/r%2F1'],
    ]);
  });

  it('answers a refusal with its field and its reason instead of rejecting', async () => {
    const actions = learningPathActions(() => Promise.reject(Object.assign(new Error('x'), { data: { data: { code: 'INVALID_LEARNING_PATH', field: 'articleIds', reason: 'NONE_PUBLISHED' } } })));
    expect(await actions.change('r1', 'publish', 1)).toEqual({ ok: false, code: 'INVALID_LEARNING_PATH', field: 'articleIds', reason: 'NONE_PUBLISHED' });
    await expect(actions.read('r1')).rejects.toThrow();
  });
});
