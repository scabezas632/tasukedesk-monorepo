// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Exam } from '@tasuke/sdk';
import es from '../../../../i18n/locales/es.json';
import ExamCard from '../ExamCard.vue';

/** ADR-0170 §6: the exam of an article or of a path, told beside it, with the way to its page. */
const copy = es.dojo.exam;
const NuxtLink = { props: ['to'], template: '<a :href="String(to)"><slot /></a>' };
const asked = (id: string, reviewArticleId: string | null = null): Exam['questions'][number] => ({ id, kind: 'TRUE_FALSE', text: id, options: [], answer: true, reviewArticleId, asked: 0, missed: 0 });
const exam = (overrides: Partial<Exam> = {}): Exam => ({ id: 'x1', kind: 'ARTICLE', productId: 'p1', title: 'Entrar', version: 2, number: 1, enabled: true, passMark: 80, attemptsPerDay: 3, shuffled: true, certificate: false, questions: [asked('q1'), asked('q2')], articles: [], answered: 0, passed: 0, updatedAt: null, updatedBy: null, ...overrides });
let api: ReturnType<typeof vi.fn<(url: string) => Promise<Exam>>>;
beforeEach(() => {
  api = vi.fn((url: string) => Promise.resolve(url.endsWith('/article/x1') ? exam() : exam({ kind: 'PATH' })));
  vi.stubGlobal('useApi', () => api);
});
afterEach(() => vi.unstubAllGlobals());
async function make(props: { kind?: 'article' | 'path'; id?: string; version?: number } = {}) {
  const wrapper = mount(ExamCard, { props: { kind: 'article', id: 'x1', version: 1, ...props }, global: { stubs: { NuxtLink } } });
  await flushPromises();
  return wrapper;
}

describe('the exam beside its article or its path', () => {
  it('says whether it is asked for and what it takes, and leads to its page', async () => {
    const wrapper = await make();
    expect(wrapper.get('h2').text()).toBe(copy.title);
    expect(wrapper.get('[data-part="exam-status"]').text()).toBe(es.common.stateTag.on);
    expect(wrapper.text()).toContain('2 preguntas. Se aprueba con 80 %.');
    expect(wrapper.get('a').text()).toBe(copy.card.open);
    expect(wrapper.get('a').attributes('href')).toBe('/dojo/articles/x1/exam');
    expect((await make({ kind: 'path', id: 'r1' })).get('a').attributes('href')).toBe('/dojo/paths/r1/exam');
    expect(api.mock.calls.map(([url]) => url)).toEqual(['/api/knowledge/exams/article/x1', '/api/knowledge/exams/path/r1']);
  });

  it('says that it gives a certificate, while it is asked for (ADR-0170 §7)', async () => {
    expect((await make()).text()).not.toContain(copy.card.certificate);
    api.mockResolvedValue(exam({ certificate: true }));
    expect((await make()).text()).toContain(copy.card.certificate);
    api.mockResolvedValue(exam({ certificate: true, enabled: false }));
    expect((await make()).text()).not.toContain(copy.card.certificate);
  });

  it('offers to write the first one', async () => {
    api.mockResolvedValue(exam({ version: 0, enabled: false, questions: [] }));
    const wrapper = await make();
    expect(wrapper.get('[data-part="exam-status"]').text()).toBe(es.common.stateTag.off);
    expect(wrapper.text()).toContain(copy.card.none);
    expect(wrapper.get('a').text()).toBe(copy.card.create);
  });

  it('says when questions are left with nowhere to be reviewed, and reads it again when the path is saved', async () => {
    const path = (...ids: string[]): Exam => exam({ kind: 'PATH', questions: [asked('q1', 'a1'), asked('q2', 'a2'), asked('q3', 'a2')], articles: ids.map((id) => ({ id, title: id, published: true })) });
    api.mockResolvedValue(path('a1', 'a2'));
    const wrapper = await make({ kind: 'path', id: 'r1', version: 1 });
    expect(wrapper.find('[data-part="exam-unreviewed"]').exists()).toBe(false);
    api.mockResolvedValue(path('a1'));
    await wrapper.setProps({ version: 2 });
    await flushPromises();
    expect(wrapper.get('[data-part="exam-unreviewed"]').text()).toBe('2 preguntas se repasaban en un artículo que ya no está en la ruta: elige otro.');
  });

  it('says why it could not be read, still leads to its page, and reads it again', async () => {
    api.mockRejectedValueOnce(Object.assign(new Error('x'), { data: { data: { code: 'API_UNREACHABLE' } } }));
    const wrapper = await make();
    expect(wrapper.get('[role="alert"]').text()).toContain(es.errors.API_UNREACHABLE);
    await wrapper.get('[data-part="exam-retry"]').trigger('click');
    await flushPromises();
    expect(wrapper.find('[role="alert"]').exists()).toBe(false);
    expect(wrapper.text()).toContain('2 preguntas');
  });

  it('shows the one of the article on screen, whichever answer comes first', async () => {
    const slow = Promise.withResolvers<Exam>();
    api.mockImplementation((url) => (url.endsWith('/x1') ? slow.promise : Promise.resolve(exam({ id: 'x2', questions: [asked('q1')] }))));
    const wrapper = await make();
    await wrapper.setProps({ id: 'x2' });
    await flushPromises();
    slow.resolve(exam());
    await flushPromises();
    expect(wrapper.text()).toContain('1 pregunta.');
    expect(wrapper.get('a').attributes('href')).toBe('/dojo/articles/x2/exam');
  });
});
