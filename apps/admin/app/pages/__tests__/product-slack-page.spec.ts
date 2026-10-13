// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { computed, ref, watch } from 'vue';
import type { Ref } from 'vue';
import SlackPage from '../product/slack.vue';

/** «Producto › Slack» outside Nuxt (docs/06, ADR-0054 §8): the product's channel and each team's, what it reads and what it says when a read fails. */
const PRODUCT = 'p1';
const TEAMS = [
  { id: 't1', name: 'Help desk' },
  { id: 't2', name: 'Technology' },
];
const CHANNELS = [{ id: 'C0SUPPORT', name: 'soporte', isPrivate: false, external: false }];
let api: ReturnType<typeof vi.fn>;
let connected: boolean;
let failingTeam: string | undefined;

beforeEach(() => {
  connected = true;
  failingTeam = undefined;
  api = vi.fn((url: string, options?: { method?: string }) => {
    if (options?.method === 'PUT') return Promise.resolve({ channel: { id: 'C0SUPPORT', name: 'soporte', external: false } });
    if (url === '/api/slack/channels') return Promise.resolve(connected ? { connected: true, channels: CHANNELS } : { connected: false, channels: [] });
    if (url === `/api/products/${PRODUCT}/slack-channel`) return Promise.resolve({ channel: null });
    const team = /^\/api\/teams\/(\w+)\/slack-channel$/.exec(url)?.[1];
    if (team !== undefined) {
      if (team === failingTeam) return Promise.reject(Object.assign(new Error('bad gateway'), { data: { code: 'API_UNREACHABLE' } }));
      return Promise.resolve({ channel: team === 't1' ? { id: 'C0SUPPORT', name: 'soporte', external: false } : null });
    }
    return Promise.reject(new Error(`unexpected ${url}`));
  });
  Object.assign(globalThis, {
    useApi: () => api,
    useHead: () => undefined,
    useConfigScreen: () => ({
      productId: ref(PRODUCT),
      productName: ref('Product A'),
      directory: computed(() => ({ teams: TEAMS })),
      state: ref('ready'),
      code: ref(undefined),
      retry: vi.fn(() => Promise.resolve()),
    }),
    useAsyncData: (key: unknown, handler: () => Promise<unknown>, options: { watch?: unknown[] } = {}) => {
      void key;
      const data = ref<unknown>(null);
      const error = ref<unknown>();
      const refresh = async (): Promise<void> => {
        try {
          data.value = await handler();
          error.value = undefined;
        } catch (failure) {
          error.value = failure;
        }
      };
      void refresh();
      if (options.watch !== undefined) watch(options.watch as Ref[], () => void refresh());
      return { data, error, refresh };
    },
  });
});
afterEach(() => {
  document.body.innerHTML = '';
});

const mountPage = () => mount(SlackPage, { attachTo: document.body });

describe('the «Slack» page of a product', () => {
  it('reads the product\'s channel and the channel of each of its teams', async () => {
    const wrapper = mountPage();
    await flushPromises();

    expect(wrapper.find('[data-part="product-channel"] [data-part="no-channel"]').exists()).toBe(true);
    expect(wrapper.get('[data-team="t1"] [data-part="current-channel"]').text()).toContain('soporte');
    expect(wrapper.find('[data-team="t2"] [data-part="no-channel"]').exists()).toBe(true);
    expect(api).toHaveBeenCalledWith('/api/teams/t1/slack-channel');
    expect(api).toHaveBeenCalledWith('/api/teams/t2/slack-channel');
    wrapper.unmount();
  });

  it('says Slack is not connected in every picker, and offers no channel', async () => {
    connected = false;
    const wrapper = mountPage();
    await flushPromises();

    expect(wrapper.findAll('[data-part="not-connected"]')).toHaveLength(3);
    expect(wrapper.find('[data-part="channel-select"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('shows the error of the page, with its code, when the channel of one team cannot be read', async () => {
    failingTeam = 't2';
    const wrapper = mountPage();
    await flushPromises();

    // One team's read failing puts the whole page in its error state (with a way to try again), never a page with a missing picker.
    expect(wrapper.find('[data-part="product-channel"]').exists()).toBe(false);
    expect(wrapper.text()).toContain('No se pudo contactar');
    wrapper.unmount();
  });

  it('reads again only the channel it chose: the team\'s after a team choice', async () => {
    const wrapper = mountPage();
    await flushPromises();
    api.mockClear();

    await wrapper.get('[data-team="t2"] select').setValue('C0SUPPORT');
    await wrapper.get('[data-team="t2"] form').trigger('submit');
    await flushPromises();

    expect(api).toHaveBeenCalledWith('/api/teams/t2/slack-channel', { method: 'PUT', body: { channelId: 'C0SUPPORT' } });
    expect(api).toHaveBeenCalledWith('/api/teams/t1/slack-channel');
    expect(api).not.toHaveBeenCalledWith(`/api/products/${PRODUCT}/slack-channel`);
    wrapper.unmount();
  });
});
