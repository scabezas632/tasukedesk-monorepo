// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ref } from 'vue';
import es from '../../../../i18n/locales/es.json';
import { bulletin, catalog, draft, maintenance, person, prepared, summary } from '../../../components/shirase/__tests__/bulletin-fixtures';
import ClosedPage from '../bulletins/closed.vue';
import DetailPage from '../bulletins/[id].vue';
import ListPage from '../bulletins/index.vue';
import NewPage from '../bulletins/new.vue';

/** The pages outside Nuxt: what each asks of the BFF, what it shows, and where it sends the agent. */
let api = vi.fn<(url: string, options?: unknown) => Promise<unknown>>();
let me: { displayName?: string; platformAdmin: boolean; bulletinPublisher?: boolean; memberships: { productId: string; role: string }[] };
let query: Record<string, string>;
const push = vi.fn();
const replace = vi.fn();
const NuxtLink = { props: ['to'], template: '<a><slot /></a>' };
let answers: Record<string, unknown>;
/** Who is asking could not be read. */
let nobody: boolean;
const askWho = vi.fn();

beforeEach(() => {
  nobody = false;
  askWho.mockReset();
  me = { displayName: 'Grace Hopper', platformAdmin: false, bulletinPublisher: true, memberships: [] };
  query = {};
  push.mockReset();
  replace.mockReset();
  answers = {
    '/api/service-components': catalog,
    '/api/bulletins': { open: [summary()], drafts: [], closedCount: 1, discardedCount: 0 },
    '/api/bulletins/b1': bulletin(),
    '/api/bulletins/closed?limit=30': { items: [summary({ closedAt: '2026-12-26T11:00:00.000Z', title: 'Correos de compras' }), maintenance({ closedAt: '2026-12-20T11:00:00.000Z', stage: 'FINISHED' })], nextCursor: null },
  };
  api = vi.fn<(url: string, options?: unknown) => Promise<unknown>>((url) => Promise.resolve(answers[url]));
  Object.assign(globalThis, {
    useApi: () => api,
    useHead: () => undefined,
    definePageMeta: () => undefined,
    useWorkspace: () => ({ me: { error: ref(nobody ? new Error('offline') : undefined), refresh: askWho }, agent: ref(nobody ? undefined : me), productList: ref([]) }),
    useRoute: () => ({ params: { id: 'b1' }, query }),
    useRouter: () => ({ push, replace }),
  });
});
vi.mock('vue-router', () => ({ onBeforeRouteLeave: () => undefined, onBeforeRouteUpdate: () => undefined }));
afterEach(() => {
  document.body.innerHTML = '';
});

const open = async (page: object) => {
  const wrapper = mount(page as never, { global: { stubs: { NuxtLink } }, attachTo: document.body });
  await flushPromises();
  return wrapper;
};

describe('the pages of the bulletins', () => {
  it('reads the board and the catalog, and offers «Nuevo comunicado» to who may write one', async () => {
    const wrapper = await open(ListPage);
    expect(wrapper.get('h1').text()).toBe(es.shirase.bulletins.title);
    expect(wrapper.find('[data-part="open-card"]').exists()).toBe(true);
    expect(wrapper.find('[data-part="new-bulletin"]').exists()).toBe(true);
    me = { platformAdmin: false, memberships: [{ productId: 'p', role: 'VIEWER' }] };
    expect((await open(ListPage)).find('[data-part="new-bulletin"]').exists()).toBe(false);
  });

  it('says that who is asking could not be read, instead of loading for ever, and asks it again', async () => {
    nobody = true;
    for (const page of [ListPage, DetailPage, NewPage]) await (await open(page)).get('[role="alert"] button').trigger('click');
    expect(askWho).toHaveBeenCalledTimes(3);
  });

  it('says why the list could not be read and reads it again', async () => {
    api.mockRejectedValue({ data: { data: { code: 'BULLETIN_NOT_ALLOWED' } } });
    const wrapper = await open(ListPage);
    expect(wrapper.text()).toContain(es.errors.BULLETIN_NOT_ALLOWED);
    api.mockImplementation((url: string) => Promise.resolve(answers[url]));
    await wrapper.get('[role="alert"] button').trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-part="open-card"]').exists()).toBe(true);
  });

  it.each([['the list', ListPage], ['a published one', DetailPage]])('says that %s is not up to date when it cannot be read again, until it can', async (_, page) => {
    vi.useFakeTimers();
    try {
      const wrapper = await open(page);
      const title = wrapper.get('h1').text();
      const stale = () => wrapper.findAll('[data-part="stale"]').map((notice) => notice.text());
      expect(stale()).toEqual([]);
      api.mockRejectedValue(new Error('offline'));
      await vi.advanceTimersByTimeAsync(30_000);
      expect([stale(), wrapper.get('h1').text()]).toEqual([[es.inbox.stale], title]);
      api.mockImplementation((url) => Promise.resolve(answers[url]));
      await vi.advanceTimersByTimeAsync(30_000);
      expect(stale()).toEqual([]);
      wrapper.unmount();
    } finally {
      vi.useRealTimers();
    }
  });

  it('opens a published one as its page and a draft as the editor', async () => {
    expect((await open(DetailPage)).find('[data-part="composer"]').exists()).toBe(true);
    answers['/api/bulletins/b1'] = draft();
    const wrapper = await open(DetailPage);
    expect(wrapper.find('[data-part="save"]').exists()).toBe(true);
    me = { platformAdmin: false, memberships: [{ productId: 'p', role: 'VIEWER' }] };
    const read = await open(DetailPage);
    expect(read.find('[data-part="save"]').exists()).toBe(false);
    expect(read.text()).toContain('Borrador sin publicar.');
  });

  it('opens a discarded one to be read, also for who writes, and says how it ended', async () => {
    answers['/api/bulletins/b1'] = draft({ title: '', components: [], discarded: { at: '2026-12-21T16:02:00.000Z', by: person } });
    const wrapper = await open(DetailPage);
    expect(wrapper.find('[data-part="save"]').exists()).toBe(false);
    expect(wrapper.get('h1').text()).toBe('Sin componente');
    expect(wrapper.text()).toContain('Descartado por Grace Hopper el 21 dic 2026');
    expect(wrapper.text()).not.toContain('Borrador sin publicar.');
    expect(wrapper.find('[data-part="side-seen"]').exists()).toBe(false);
    expect(wrapper.text()).not.toContain('Investigando');
  });

  it('discards a draft from the list with the version it shows, and reads the list again', async () => {
    answers['/api/bulletins'] = { open: [], drafts: [prepared()], closedCount: 0, discardedCount: 0 };
    api.mockImplementation((url, options) => {
      if (options !== undefined) answers['/api/bulletins'] = { open: [], drafts: [], closedCount: 0, discardedCount: 1 };
      return Promise.resolve(answers[url]);
    });
    const wrapper = await open(ListPage);
    await wrapper.get('[data-part="discard"]').trigger('click');
    await wrapper.get('dialog form').trigger('submit');
    await flushPromises();
    expect(api).toHaveBeenCalledWith('/api/bulletins/d2/discard', { method: 'POST', body: { expectedVersion: 1 } });
    expect(wrapper.find('[data-part="to-review"]').exists()).toBe(false);
    expect(wrapper.text()).toContain('1 borrador descartado');
  });

  it('takes a new draft to its own address once saved, and nobody else to the form', async () => {
    api.mockImplementation((url: string, options?: unknown) => Promise.resolve(options === undefined ? answers[url] : { id: 'b9', version: 1 }));
    const wrapper = await open(NewPage);
    await wrapper.get('[data-part="title"] input').setValue('Algo falla');
    await wrapper.get('[data-part="save"]').trigger('click');
    await flushPromises();
    expect(replace).toHaveBeenCalledWith('/shirase/bulletins/b9');
    me = { platformAdmin: false, memberships: [{ productId: 'p', role: 'VIEWER' }] };
    const refused = await open(NewPage);
    expect(refused.find('[data-part="save"]').exists()).toBe(false);
    expect(refused.text()).toContain(es.errors.BULLETIN_NOT_ALLOWED);
  });

  it('tells who writes a maintenance that they are the one reminded', async () => {
    const wrapper = await open(NewPage);
    await wrapper.get('input[type="radio"][value="MAINTENANCE"]').setValue();
    expect(wrapper.text()).toContain('le recordamos a Grace Hopper');
  });

  it('reviews a new one before publishing, from its own screen', async () => {
    api.mockImplementation((url: string, options?: unknown) => Promise.resolve(options === undefined ? { ...answers, '/api/bulletins/b9': draft({ id: 'b9', version: 1 }) }[url] : { id: 'b9', version: 1 }));
    const wrapper = await open(NewPage);
    await wrapper.get('[data-part="title"] input').setValue('Algo falla');
    await wrapper.get('[data-part="message"] textarea').setValue('Buscamos la causa.');
    await wrapper.get('[data-part="add-component"]').trigger('click');
    await wrapper.findAll('[data-part="component-choice"]')[0]!.trigger('click');
    await wrapper.get('[data-part="review"]').trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-part="publish-widget"]').exists()).toBe(true);
    expect(replace).not.toHaveBeenCalled();
  });

  it('lists the closed ones page by page', async () => {
    const wrapper = await open(ClosedPage);
    expect(api).toHaveBeenCalledWith('/api/bulletins/closed?limit=30');
    expect(wrapper.text()).toContain('Correos de compras');
    expect(wrapper.text()).toContain('Resuelto el');
    expect(wrapper.text()).toContain('Terminada el');
  });
});
