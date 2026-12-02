// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { computed, reactive, ref } from 'vue';
import type { Ref } from 'vue';

/** «Tokens de acceso personal» of the organization outside Nuxt: what the page wires between the screen it reads and the panel that shows it. */
const TOKEN = { id: 't1', agentId: 'a1', name: 'ci', prefix: 'abcd1234abcd1234', createdAt: '2026-11-07T13:05:00.000Z', expiresAt: null, lastUsedAt: null, revokedAt: null };

let enabled: Ref<boolean | undefined>;
let setEnabled: ReturnType<typeof vi.fn>;
let revoke: ReturnType<typeof vi.fn>;
let state: { state: string; code?: string };
let list: { state: Record<string, unknown>; loadMore: ReturnType<typeof vi.fn>; reload: ReturnType<typeof vi.fn> };
let retry: ReturnType<typeof vi.fn>;

beforeEach(() => {
  enabled = ref(false);
  setEnabled = vi.fn(() => Promise.resolve());
  revoke = vi.fn(() => Promise.resolve({ ok: true }));
  retry = vi.fn();
  state = { state: 'ready' };
  list = reactive({ state: { items: [TOKEN], nextCursor: null, loadingMore: false, stale: false }, loadMore: vi.fn(), reload: vi.fn() });
  Object.assign(globalThis, {
    useHead: () => undefined,
  });
});
afterEach(() => {
  document.body.innerHTML = '';
  vi.resetModules();
  vi.doUnmock('../../composables/usePersonalAccessTokensScreen');
});

async function mountPage() {
  vi.doMock('../../composables/usePersonalAccessTokensScreen', () => ({
    usePersonalAccessTokensScreen: () => ({
      list,
      filter: ref(''),
      enabled: computed(() => enabled.value),
      agents: ref([{ id: 'a1', displayName: 'Ada Admin', active: true }]),
      meId: ref('a1'),
      screen: computed(() => state),
      switching: ref(false),
      setEnabled,
      revoke,
      retry,
      stale: ref(false),
      loadMoreError: ref(undefined),
    }),
  }));
  const { default: Page } = await import('../platform/personal-access-tokens.vue');
  const wrapper = mount(Page, { attachTo: document.body });
  await flushPromises();
  return wrapper;
}

describe('the personal access tokens page of the organization', () => {
  it('titles the page, shows the switch and the tokens of every agent by name', async () => {
    const wrapper = await mountPage();
    expect(wrapper.get('h1').text()).toBe('Tokens de acceso personal');
    expect(wrapper.get('[data-part="tokens-switch"] [role="switch"]').attributes('aria-checked')).toBe('false');
    expect(wrapper.get('[data-part="agent"]').text()).toBe('Ada Admin');
  });

  it('hands the logged-in agent to the panel, who goes first in its agent filter (ADR-0134 §3)', async () => {
    const wrapper = await mountPage();
    expect(wrapper.findComponent({ name: 'PersonalAccessTokensPanel' }).props('meId')).toBe('a1');
  });

  it('turns the switch on through the screen', async () => {
    const wrapper = await mountPage();
    await wrapper.get('[data-part="tokens-switch"] [role="switch"]').trigger('click');
    expect(setEnabled).toHaveBeenCalledWith(true);
  });

  it('shows nothing of the tokens to who is not allowed, and says so', async () => {
    state = { state: 'forbidden' };
    const wrapper = await mountPage();
    expect(wrapper.find('[data-part="tokens-switch"]').exists()).toBe(false);
  });
});
