import { describe, expect, it, vi } from 'vitest';
import type { CourseListItem } from '@tasuke/sdk';
import { emptyCourseForm, inItsLanguage, courseActions, courseForm, courseFormErrors, coursesShown, courseTranslationState, courseWordsIn, sameCourseForm, withCourseWords } from '../courses';
import { listedSteps } from '../ways';
import type { KnowledgeApi } from '../articles';
import type { CourseForm } from '../courses';

const form = (overrides: Partial<CourseForm> = {}): CourseForm => ({ title: 'Primeros pasos', description: 'Para empezar', audience: '', articleIds: ['x1', 'x2'], certificate: false, language: 'es', translations: [], sections: [], image: null, ...overrides });
const course = (id: string, overrides: Partial<CourseListItem> = {}): CourseListItem => ({ id, title: id, status: 'PUBLISHED', languages: ['es'], articleIds: ['x1'], certificate: false, exam: null, finishers: 0, minutes: 3, image: null, updatedAt: '', updatedBy: null, ...overrides });

describe('the form of a course (ADR-0170 §5)', () => {
  it('needs a title to be saved, and a description and an article for the customers to see it', () => {
    expect(courseFormErrors(emptyCourseForm(), false)).toEqual({ title: 'REQUIRED' });
    expect(courseFormErrors(form({ description: '', articleIds: [] }), false)).toEqual({});
    expect(courseFormErrors(form({ description: ' ', articleIds: [] }), true)).toEqual({ description: 'REQUIRED', articleIds: 'REQUIRED' });
    expect(courseFormErrors(form(), true)).toEqual({});
  });

  it('counts as the API does', () => {
    expect(courseFormErrors(form({ title: '😀'.repeat(120), description: 'x'.repeat(300) }), false)).toEqual({});
    const long = form({ title: 'x'.repeat(121), description: 'x'.repeat(301), articleIds: Array.from({ length: 51 }, (_, at) => `a${at}`) });
    expect(courseFormErrors(long, false)).toEqual({ title: 'TOO_LONG', description: 'TOO_LONG', articleIds: 'TOO_LONG' });
  });

  it('is another one with its articles in another order, or once it gives a certificate', () => {
    expect(sameCourseForm(form(), form())).toBe(true);
    for (const change of [{ title: 'x' }, { description: 'x' }, { articleIds: ['x2', 'x1'] }, { articleIds: ['x1'] }, { certificate: true }, { image: { kind: 'DRAWING' as const, drawing: 'TEAM' as const } }]) expect(sameCourseForm(form(), form(change))).toBe(false);
  });

  it('is another one with the same drawing in other colours (ADR-0184)', () => {
    const team = { kind: 'DRAWING', drawing: 'TEAM' } as const;
    expect(sameCourseForm(form({ image: team }), form({ image: { ...team, variant: 'FIRST' } }))).toBe(true);
    expect(sameCourseForm(form({ image: { ...team, variant: 'FIRST' } }), form({ image: { ...team, variant: 'SECOND' } }))).toBe(false);
  });
});

/** ADR-0172 §5: a course has a title and a description in each language, and one order of articles. */
describe('a course in two languages', () => {
  const english = { language: 'en' as const, title: 'First steps', description: 'To begin', audience: '' };

  it('keeps what it says in each, and is another one when either changes', () => {
    expect(courseWordsIn(form(), 'es')).toEqual({ title: 'Primeros pasos', description: 'Para empezar', audience: '' });
    expect(courseWordsIn(form(), 'en')).toEqual({ title: '', description: '', audience: '' });
    const both = withCourseWords(withCourseWords(form(), 'en', { title: 'First steps' }), 'en', { description: 'To begin' });
    expect(both).toEqual(form({ translations: [english] }));
    expect(withCourseWords(both, 'es', { title: 'Otra' })).toEqual(form({ title: 'Otra', translations: [english] }));
    expect([sameCourseForm(both, form({ translations: [english] })), sameCourseForm(both, form()), sameCourseForm(form(), withCourseWords(form(), 'en', { title: ' ' }))]).toEqual([true, false, true]);
    expect(courseForm({ ...form(), translations: [english] })).toEqual(both);
  });

  it('is told of in the other one once both are written', () => {
    const state = (translations: CourseForm['translations']) => courseTranslationState(form({ translations }), 'en');
    expect([state([]), state([{ ...english, description: ' ' }]), state([english])]).toEqual(['missing', 'partial', 'whole']);
  });

  it('is of the language it was written in, when nothing was written in the one it opened with', () => {
    const written = form({ title: ' ', description: '', translations: [english] });
    expect(inItsLanguage(written)).toEqual(form({ language: 'en', title: 'First steps', description: 'To begin' }));
    for (const same of [form(), form({ translations: [english] }), emptyCourseForm(), form({ title: '', translations: [english] })]) expect(inItsLanguage(same)).toBe(same);
  });

  it('is as short in each', () => {
    expect(courseFormErrors(form({ translations: [{ ...english, title: 'x'.repeat(121) }] }), false)).toEqual({ translations: 'TOO_LONG' });
    expect(courseFormErrors(form({ translations: [{ ...english, description: 'x'.repeat(301) }] }), true)).toEqual({ translations: 'TOO_LONG' });
    expect(courseFormErrors(form({ translations: [{ ...english, description: '' }] }), true)).toEqual({});
  });
});

/** ADR-0177 §2: the sections are part of what is written. */
describe('the sections of the form of a course', () => {
  const section = { title: 'Uno', translations: [], articleIds: ['x1', 'x2'] };

  it('makes it another one when a title, a translation or the place of an article changes', () => {
    const one = form({ sections: [section] });
    for (const sections of [[], [{ ...section, title: 'Otra' }], [{ ...section, translations: [{ language: 'en' as const, title: 'One' }] }], [section, { title: '', translations: [], articleIds: [] }]]) expect(sameCourseForm(one, form({ sections }))).toBe(false);
    expect([sameCourseForm(one, courseForm(one)), sameCourseForm(one, form({ sections: [{ ...section, translations: [{ language: 'en', title: ' ' }] }] }))]).toEqual([true, true]);
  });

  it('takes their titles along when it turns out to be of the other language', () => {
    const written = form({ title: '', description: '', translations: [{ language: 'en', title: 'First steps', description: '', audience: '' }], sections: [{ ...section, title: '', translations: [{ language: 'en', title: 'One' }] }] });
    expect(inItsLanguage(written)).toMatchObject({ language: 'en', sections: [{ title: 'One', translations: [] }] });
    const spanish = { ...written, sections: [section] };
    expect(inItsLanguage(spanish)).toBe(spanish);
  });
});

describe('the list of courses', () => {
  const all = [course('Cobros'), course('Facturación', { status: 'DRAFT' }), course('Vieja', { status: 'ARCHIVED' })];
  const names = (query: string) => Object.values(coursesShown(all, query)).map((list) => list.map(({ id }) => id));

  it('keeps the archived ones apart, and looks in all of them for a title, without its accents', () => {
    expect(names(' ')).toEqual([['Cobros', 'Facturación'], ['Vieja']]);
    expect(names(' facturacion')).toEqual([['Facturación'], []]);
    expect(names('vieja')).toEqual([['Vieja'], []]);
    expect(names('nada')).toEqual([[], []]);
  });

  it('gives each course six steps at most, the ones that end it counted', () => {
    const ids = ['a', 'b', 'c', 'd', 'e', 'f', 'g'];
    expect(listedSteps(ids.slice(0, 6), 0)).toEqual({ shown: ids.slice(0, 6), more: 0 });
    expect(listedSteps(ids, 0)).toEqual({ shown: ids.slice(0, 5), more: 2 });
    expect(listedSteps(ids.slice(0, 4), 2)).toEqual({ shown: ids.slice(0, 4), more: 0 });
    expect(listedSteps(ids.slice(0, 5), 2)).toEqual({ shown: ids.slice(0, 3), more: 2 });
  });
});

describe('the calls of a course', () => {
  it('creates, saves and changes it at the version it names', async () => {
    const api = vi.fn<KnowledgeApi>(() => Promise.resolve({ id: 'r/1', version: 4 }));
    const actions = courseActions(api);
    expect(await actions.create('p1', form())).toEqual({ ok: true, id: 'r/1', version: 4 });
    expect(await actions.save('r/1', 3, form())).toMatchObject({ ok: true, version: 4 });
    expect(await actions.change('r/1', 'archive', 4)).toMatchObject({ ok: true, version: 4 });
    await actions.read('r/1');
    expect(api.mock.calls).toEqual([
      ['/api/knowledge/courses', { method: 'POST', body: { productId: 'p1', ...form() } }],
      ['/api/knowledge/courses/r%2F1', { method: 'PUT', body: { ...form(), expectedVersion: 3 } }],
      ['/api/knowledge/courses/r%2F1/archive', { method: 'POST', body: { expectedVersion: 4 } }],
      ['/api/knowledge/courses/r%2F1'],
    ]);
  });

  it('answers a refusal with its field and its reason instead of rejecting', async () => {
    const actions = courseActions(() => Promise.reject(Object.assign(new Error('x'), { data: { data: { code: 'INVALID_COURSE', field: 'articleIds', reason: 'NONE_PUBLISHED' } } })));
    expect(await actions.change('r1', 'publish', 1)).toEqual({ ok: false, code: 'INVALID_COURSE', field: 'articleIds', reason: 'NONE_PUBLISHED' });
    await expect(actions.read('r1')).rejects.toThrow();
  });

  it('uploads an image for one as those of the articles, but never one that moves (ADR-0182 §2)', async () => {
    const api = vi.fn<KnowledgeApi>(() => Promise.resolve({ id: 'i1' }));
    const actions = courseActions(api);
    const file = (type: string, size = 1) => new File([new Uint8Array(size)], 'obra', { type });
    for (const type of ['image/png', 'image/jpeg', 'image/webp']) expect(await actions.uploadImage('p/1', file(type))).toEqual({ ok: true, id: 'i1' });
    expect(api).toHaveBeenLastCalledWith('/api/knowledge/products/p%2F1/images', { method: 'POST', body: expect.any(FormData) as FormData });
    api.mockClear();
    for (const type of ['image/gif', 'image/svg+xml', 'application/pdf']) expect(await actions.uploadImage('p1', file(type))).toEqual({ ok: false, code: 'UNSUPPORTED_ARTICLE_IMAGE_TYPE' });
    expect(await actions.uploadImage('p1', file('image/png', 5 * 1024 * 1024 + 1))).toEqual({ ok: false, code: 'ARTICLE_IMAGE_TOO_LARGE' });
    expect(api).not.toHaveBeenCalled();
  });
});

/** ADR-0178 §2: a line that is optional, in each language. */
describe('who a course is for', () => {
  const english = { language: 'en' as const, title: 'First steps', description: 'To begin', audience: '' };
  const FIELD = 'Para quien trabaja en terreno';

  it('can be left out, also of what the customers see, and is as long as a title', () => {
    expect(courseFormErrors(form({ audience: '' }), true)).toEqual({});
    expect(courseFormErrors(form({ audience: ` ${'😀'.repeat(120)} ` }), true)).toEqual({});
    expect(courseFormErrors(form({ audience: 'x'.repeat(121) }), false)).toEqual({ audience: 'TOO_LONG' });
    expect(courseFormErrors(form({ translations: [{ ...english, audience: 'x'.repeat(121) }] }), false)).toEqual({ translations: 'TOO_LONG' });
  });

  it('makes it another course, in either language, and stays when something else is written', () => {
    expect(sameCourseForm(form(), form({ audience: FIELD }))).toBe(false);
    const both = withCourseWords(form({ translations: [english] }), 'en', { audience: 'For the site' });
    expect([sameCourseForm(both, form({ translations: [english] })), sameCourseForm(form(), withCourseWords(form(), 'en', { audience: ' ' }))]).toEqual([false, true]);
    expect(courseWordsIn(withCourseWords(both, 'en', { title: 'Day one' }), 'en')).toEqual({ title: 'Day one', description: 'To begin', audience: 'For the site' });
    expect(courseForm({ ...both, audience: FIELD })).toEqual({ ...both, audience: FIELD });
  });

  it('is left to translate only when the original says it', () => {
    const state = (audience: string, said: string) => courseTranslationState(form({ audience, translations: [{ ...english, audience: said }] }), 'en');
    expect([state('', ''), state(FIELD, ' '), state(FIELD, 'For the site'), state('', 'For the site')]).toEqual(['whole', 'partial', 'whole', 'whole']);
    expect(courseTranslationState(form({ audience: FIELD }), 'en')).toBe('missing');
  });

  it('keeps a course in the language it was written in', () => {
    const written = form({ title: '', description: '', audience: FIELD, translations: [english] });
    expect(inItsLanguage(written)).toBe(written);
    expect(inItsLanguage(form({ title: '', description: '', translations: [{ ...english, audience: 'For the site' }] }))).toEqual(form({ language: 'en', title: 'First steps', description: 'To begin', audience: 'For the site' }));
  });
});
