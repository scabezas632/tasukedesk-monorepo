// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CourseListItem, LearningPath } from '@tasuke/sdk';
import es from '../../../../i18n/locales/es.json';
import type { LearningPathActions } from '../../../utils/learning-paths';
import LearningPathEditor from '../LearningPathEditor.vue';

const copy = es.dojo.path;
const course = (id: string, title: string, status: CourseListItem['status'] = 'PUBLISHED'): CourseListItem => ({ id, title, status, languages: ['es'], articleIds: [], certificate: false, image: null, exam: null, finishers: 0, minutes: status === 'PUBLISHED' ? title.length - 2 : null, updatedAt: '', updatedBy: null });
const COURSES = [course('c1', 'Entrar'), course('c2', 'Tu perfil'), course('c3', 'Cobros', 'DRAFT'), course('c4', 'Vieja', 'ARCHIVED')];
const path = (overrides: Partial<LearningPath> = {}): LearningPath => ({ id: 'l1', productId: 'p1', status: 'DRAFT', title: 'Para administrar', description: 'En orden', courseIds: ['c1', 'c2'], certificate: false, language: 'es', translations: [], version: 3, updatedAt: '2026-12-24T12:00:00.000Z', updatedBy: null, ...overrides });

let calls: { [K in keyof LearningPathActions]: ReturnType<typeof vi.fn<LearningPathActions[K]>> };
const api = vi.fn<(url: string) => Promise<unknown>>();
beforeEach(() => {
  api.mockReset();
  api.mockResolvedValue({ total: 2, items: [], nextCursor: null });
  calls = {
    read: vi.fn(() => Promise.resolve(path({ version: 4 }))),
    create: vi.fn(() => Promise.resolve({ ok: true as const, id: 'l9', version: 1 })),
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
async function make(open?: LearningPath, courses: CourseListItem[] = COURSES, academyName: string | null = 'Academia') {
  const wrapper = mount(LearningPathEditor, { props: { path: open, productId: 'p1', productName: 'Mesa de ayuda', academyName, courses, actions: calls }, global: { stubs: { NuxtLink } }, attachTo: document.body });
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
const order = (wrapper: W): string[] => wrapper.findAll('[data-part="course-article-title"]').map((title) => title.text());
const on = async (wrapper: W, key: 'moveUp' | 'removeOf' | 'addOf', title: string): Promise<void> => {
  await wrapper.get(`button[aria-label="${copy[key].replace('{title}', title)}"]`).trigger('click');
  await flushPromises();
};
const add = async (wrapper: W, title: string): Promise<void> => {
  await wrapper.findAll('[data-part="course-insert"]').at(-1)!.trigger('click');
  await on(wrapper, 'addOf', title);
};
const focused = (): string | null | undefined => document.activeElement?.getAttribute('aria-label');
const has = (wrapper: W, part: string): boolean => wrapper.find(`[data-part="${part}"]`).exists();
const said = (wrapper: W): string => wrapper.get('[data-part="course-moved"]').text();

describe('the courses of a path (ADR-0177 §3)', () => {
  it('are added by their search, moved and taken away, each said to a screen reader, with the focus where the next change is made', async () => {
    const wrapper = await make(path());
    await wrapper.findAll('[data-part="course-insert"]').at(-1)!.trigger('click');
    // Neither an archived course nor one already there is offered.
    expect(wrapper.findAll('[data-part="course-candidate-title"]').map((one) => one.text())).toEqual(['Cobros']);
    await on(wrapper, 'addOf', 'Cobros');
    expect(order(wrapper)).toEqual(['Entrar', 'Tu perfil', 'Cobros']);
    expect(said(wrapper)).toBe('Se agregó «Cobros» en el lugar 3 de 3.');
    expect(document.activeElement?.textContent?.trim()).toBe('Cobros');
    await on(wrapper, 'moveUp', 'Cobros');
    expect(order(wrapper)).toEqual(['Entrar', 'Cobros', 'Tu perfil']);
    expect(said(wrapper)).toBe('«Cobros» quedó en el lugar 2 de 3.');
    expect(focused()).toBe('Subir «Cobros»');
    await on(wrapper, 'removeOf', 'Cobros');
    expect(order(wrapper)).toEqual(['Entrar', 'Tu perfil']);
    expect(said(wrapper)).toBe('«Cobros» ya no está en la ruta.');
    expect(focused()).toBe('Quitar «Tu perfil»');
    await submit(wrapper);
    expect(calls.save).toHaveBeenCalledExactlyOnceWith('l1', 3, { title: 'Para administrar', description: 'En orden', courseIds: ['c1', 'c2'], certificate: false, language: 'es', translations: [] });
    expect([has(wrapper, 'course-section-add'), has(wrapper, 'course-exam')]).toEqual([false, false]);
  });

  it('say when the customers do not see one, and at twenty no more can be added', async () => {
    const wrapper = await make(path({ courseIds: ['c3', 'c4'] }));
    const rows = wrapper.findAll('[data-part="course-article"]').map((row) => row.text());
    expect(rows[0]).toContain(es.dojo.courses.status.DRAFT);
    expect(rows[1]).toContain(es.dojo.courses.status.ARCHIVED);
    for (const row of rows) expect(row).toContain(copy.notSeen);
    const many = Array.from({ length: 21 }, (_, at) => course(`n${at}`, `Curso ${at}`));
    const full = await make(path({ courseIds: many.slice(0, 20).map(({ id }) => id) }), many);
    expect(has(full, 'course-insert')).toBe(false);
    expect(full.get('[data-part="course-full"]').text()).toBe('Una ruta tiene como máximo 20 cursos.');
  });
});

describe('the certificate of a path (ADR-0177 §3)', () => {
  it('is off by default, says that it is apart from those of its courses, and is saved with the rest', async () => {
    const wrapper = await make(path(), COURSES, null);
    const option = wrapper.get('[data-part="certificate"] [role="switch"]');
    expect(option.attributes('aria-checked')).toBe('false');
    expect(option.attributes('aria-label')).toBe(es.dojo.certificate.label.path);
    expect(wrapper.get('[data-part="certificate"]').text()).toContain(copy.certificateHint);
    expect(copy.certificateHint).toContain('aparte de los certificados de sus cursos');
    await option.trigger('click');
    expect(wrapper.get('[data-part="certificate-no-name"]').text()).toBe(es.dojo.certificate.noName);
    await submit(wrapper);
    expect(calls.save.mock.calls[0]?.[2].certificate).toBe(true);
  });
});

describe('the languages of a path (ADR-0177 §3)', () => {
  it('takes a title and a description per language, with the original as a hint and what is missing said', async () => {
    const wrapper = await make(path());
    await wrapper.findAll('[role="tab"]')[1]!.trigger('click');
    expect(wrapper.get('[data-part="path-original"]').text()).toBe('En español: Para administrar');
    expect(wrapper.get('[data-part="path-translation-note"]').text()).toContain('Quien lee en inglés ve la ruta en español');
    await field(wrapper, 'path-title').setValue('To manage');
    expect(wrapper.findAll('[role="tab"]')[1]!.text()).toContain(es.dojo.languages.partial);
    await field(wrapper, 'path-description').setValue('In order');
    expect(wrapper.get('[data-part="path-translation-note"]').text()).toContain('ve este título y esta descripción');
    await submit(wrapper);
    expect(calls.save.mock.calls[0]?.[2].translations).toEqual([{ language: 'en', title: 'To manage', description: 'In order' }]);
  });
});

describe('the path as the customer reads it (ADR-0177 §3)', () => {
  it('has its published courses numbered in order, and the certificate at the end when it gives one', async () => {
    const wrapper = await make(path({ courseIds: ['c2', 'c3', 'c1'], certificate: true }));
    const preview = wrapper.get('[data-part="course-preview"]');
    expect(preview.findAll('li').map((item) => item.text())).toEqual(['1Tu perfil7 min', '2Entrar4 min', copy.preview.certificateItem]);
    expect(preview.text()).toContain('2 cursos y certificado · unos 11 minutos'); // ADR-0178
    expect(preview.get('h2').text()).toBe('Como la ve el cliente');
  });
});

describe('the changes of a path (ADR-0177 §3)', () => {
  it('says beside the field what is missing before it is published', async () => {
    const wrapper = await make();
    await field(wrapper, 'path-title').setValue('Para administrar');
    expect(wrapper.emitted('dirty')!.at(-1)).toEqual([true]);
    await press(wrapper, 'path-publish');
    expect(wrapper.get('[data-part="path-description"]').text()).toContain(es.dojo.article.reasons.REQUIRED);
    expect(wrapper.get('[data-part="course-articles-error"]').text()).toContain(copy.coursesReasons.REQUIRED);
    expect(calls.create).not.toHaveBeenCalled();
    calls.change.mockResolvedValue({ ok: false, code: 'INVALID_LEARNING_PATH', field: 'courseIds', reason: 'NONE_PUBLISHED' });
    await field(wrapper, 'path-description').setValue('En orden');
    await add(wrapper, 'Cobros');
    await press(wrapper, 'path-publish');
    expect(calls.change).toHaveBeenCalledExactlyOnceWith('l9', 'publish', 1);
    expect(wrapper.get('[data-part="course-articles-error"]').text()).toContain(copy.coursesReasons.NONE_PUBLISHED);
    expect(wrapper.emitted('created')).toEqual([['l9']]);
    expect(wrapper.emitted('dirty')!.at(-1)).toEqual([false]);
  });

  it('is archived after asking, is then only read, and comes back', async () => {
    const wrapper = await make(path({ status: 'PUBLISHED' }));
    expect(wrapper.get('[data-part="path-finishers"]').text()).toBe('2 personas la completaron');
    expect(api).toHaveBeenCalledWith('/api/knowledge/learning-paths/l1/completions?limit=1');
    expect(api).toHaveBeenCalledWith('/api/knowledge/learning-paths/l1/completions?limit=20');
    calls.read.mockResolvedValue(path({ status: 'ARCHIVED', version: 5 }));
    await press(wrapper, 'path-archive');
    expect(wrapper.get('dialog[open]').text()).toContain(copy.archiveDialog.text);
    await wrapper.get('dialog[open] form').trigger('submit');
    await flushPromises();
    expect(calls.change).toHaveBeenCalledExactlyOnceWith('l1', 'archive', 3);
    expect([has(wrapper, 'path-save'), has(wrapper, 'path-title'), has(wrapper, 'course-insert'), has(wrapper, 'path-restore')]).toEqual([false, false, false, true]);
    calls.read.mockResolvedValue(path({ version: 6 }));
    await press(wrapper, 'path-restore');
    expect(calls.change).toHaveBeenLastCalledWith('l1', 'restore', 5);
    expect(has(wrapper, 'path-save')).toBe(true);
  });

  it('keeps what was changed when somebody else saved meanwhile, beside what is saved', async () => {
    calls.save.mockResolvedValue({ ok: false, code: 'CONCURRENT_MODIFICATION' });
    calls.read.mockResolvedValue(path({ title: 'De otra persona', courseIds: ['c2'], version: 7 }));
    const wrapper = await make(path());
    await field(wrapper, 'path-title').setValue('Mío');
    await submit(wrapper);
    const conflict = wrapper.get('[data-part="path-conflict"]');
    expect(conflict.text()).toContain('De otra persona');
    expect(conflict.findAll('li').map((item) => item.text())).toEqual(['Tu perfil']);
    expect(field(wrapper, 'path-title').element.value).toBe('Mío');
  });
});
