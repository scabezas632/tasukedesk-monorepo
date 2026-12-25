// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Completer, CompleterList as Page } from '@tasuke/sdk';
import es from '../../../../i18n/locales/es.json';
import CompleterList from '../CompleterList.vue';

/** ADR-0170 §9: who completed an article, or a learning path, for whoever publishes them. */
const copy = es.dojo.completers;
const NuxtLink = { props: ['to'], template: '<a :href="String(to)"><slot /></a>' };
const person = (contactId: string, name: string, company: string | null = null): Completer => ({ contactId, name, company, completedAt: '2026-12-24T12:00:00.000Z' });
let pages: Record<string, Page | Error>;
let api: ReturnType<typeof vi.fn>;
beforeEach(() => {
  pages = {};
  api = vi.fn((url: string) => (pages[url] instanceof Error ? Promise.reject(pages[url]) : pages[url] === undefined ? Promise.reject(new Error(`unexpected ${url}`)) : Promise.resolve(pages[url])));
  vi.stubGlobal('useApi', () => api);
});
afterEach(() => vi.unstubAllGlobals());

const FIRST = '/api/knowledge/articles/x1/completions?limit=20';
const NEXT = `${FIRST}&cursor=abc`;
async function make(props: { kind?: 'article' | 'path'; id?: string; exam?: boolean; contacts?: boolean } = {}) {
  const wrapper = mount(CompleterList, { props: { kind: 'article', id: 'x1', ...props }, global: { stubs: { NuxtLink } } });
  await flushPromises();
  return wrapper;
}
const names = (wrapper: Awaited<ReturnType<typeof make>>): string[] => wrapper.findAll('[data-part="completer-name"]').map((name) => name.text());

describe('who completed it', () => {
  it('counts them all and names the last ones, with their company and the day, and the next ones when asked', async () => {
    pages[FIRST] = { total: 3, items: [person('c1', 'Ana Rojas', 'Constructora Sur'), person('c2', 'Beto')], nextCursor: 'abc' };
    pages[NEXT] = { total: 3, items: [person('c3', 'Carla')], nextCursor: null };
    const wrapper = await make();
    expect(wrapper.get('h2').text()).toBe(copy.article.title);
    expect(wrapper.get('[data-part="completers-count"]').text()).toBe('3 personas lo completaron.');
    expect(wrapper.findAll('[data-part="completer"]').map((row) => row.text())).toEqual([expect.stringMatching(/^Ana Rojas\s*Constructora Sur, 24 dic 2026$/), expect.stringMatching(/^Beto\s*24 dic 2026$/)]);
    await wrapper.get('[data-part="completers-more"]').trigger('click');
    await flushPromises();
    expect(names(wrapper)).toEqual(['Ana Rojas', 'Beto', 'Carla']);
    expect(wrapper.find('[data-part="completers-more"]').exists()).toBe(false);
  });

  it('takes to the contact only whoever has a role in Desk', async () => {
    pages[FIRST] = { total: 1, items: [person('c1', 'Ana Rojas')], nextCursor: null };
    expect((await make()).find('a').exists()).toBe(false);
    expect((await make({ contacts: true })).get('a').attributes('href')).toBe('/contacts/c1');
  });

  it('says that nobody did yet, and speaks of a path as one', async () => {
    pages['/api/knowledge/learning-paths/r1/completions?limit=20'] = { total: 0, items: [], nextCursor: null };
    const wrapper = await make({ kind: 'path', id: 'r1' });
    expect(wrapper.get('h2').text()).toBe(copy.path.title);
    expect(wrapper.text()).toContain(copy.path.none);
  });

  it.each(['article', 'path'] as const)('says who passed the exam of an %s, in words of its own (ADR-0170 §6)', async (kind) => {
    const url = `/api/knowledge/exams/${kind}/x1/passes?limit=20`;
    pages[url] = { total: 0, items: [], nextCursor: null };
    expect((await make({ kind, exam: true })).text()).toContain(copy.exam.none);
    pages[url] = { total: 2, items: [person('c1', 'Ana Rojas')], nextCursor: null };
    const wrapper = await make({ kind, exam: true });
    expect([wrapper.get('h2').text(), wrapper.get('[data-part="completers-count"]').text(), names(wrapper)]).toEqual([copy.exam.title, '2 personas lo aprobaron.', ['Ana Rojas']]);
  });

  it('counts whoever the contacts no longer name, though the page says nothing of them', async () => {
    pages[FIRST] = { total: 1, items: [], nextCursor: null };
    const wrapper = await make();
    expect(wrapper.get('[data-part="completers-count"]').text()).toBe('1 persona lo completó.');
    expect(wrapper.text()).not.toContain(copy.article.none);
  });

  it('says why they could not be read and reads them again, and keeps those on screen when only the next ones fail', async () => {
    pages[FIRST] = Object.assign(new Error('x'), { data: { data: { code: 'API_UNREACHABLE' } } });
    const wrapper = await make();
    expect(wrapper.get('[role="alert"]').text()).toContain(es.errors.API_UNREACHABLE);
    pages[FIRST] = { total: 2, items: [person('c1', 'Ana Rojas')], nextCursor: 'abc' };
    pages[NEXT] = Object.assign(new Error('x'), { data: { data: { code: 'API_UNREACHABLE' } } });
    await wrapper.get('[data-part="completers-retry"]').trigger('click');
    await flushPromises();
    await wrapper.get('[data-part="completers-more"]').trigger('click');
    await flushPromises();
    expect(names(wrapper)).toEqual(['Ana Rojas']);
    expect(wrapper.get('[role="alert"]').text()).toContain(es.errors.API_UNREACHABLE);
    expect(wrapper.find('[data-part="completers-more"]').exists()).toBe(true);
  });

  it('reads those of another article when the page goes on to it', async () => {
    pages[FIRST] = { total: 1, items: [person('c1', 'Ana Rojas')], nextCursor: null };
    pages['/api/knowledge/articles/x2/completions?limit=20'] = { total: 0, items: [], nextCursor: null };
    const wrapper = await make();
    await wrapper.setProps({ id: 'x2' });
    await flushPromises();
    expect(wrapper.text()).toContain(copy.article.none);
  });
});
