// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { reactive, ref } from 'vue';
import type { Ref } from 'vue';
import es from '../../../i18n/locales/es.json';
import AgentsPage from '../platform/agents.vue';

/** The agents page outside Nuxt: what it wires between the sign-in providers it reads and the form that links an identity. */
const problem = (code: string) => Object.assign(new Error(code), { statusCode: 500, data: { data: { code } } });

let providers: { data: Ref<unknown>; error: Ref<unknown>; status: Ref<string>; refresh: ReturnType<typeof vi.fn> };
let api: ReturnType<typeof vi.fn>;
let list: { loadMore: ReturnType<typeof vi.fn>; reload: ReturnType<typeof vi.fn> };

beforeEach(() => {
  api = vi.fn((url: string) =>
    Promise.resolve(
      url === '/api/identity-providers'
        ? { items: [{ slug: 'google', displayName: 'Google', kind: 'GOOGLE', enabled: true }, { slug: 'backoffice', displayName: 'Backoffice', kind: 'BRIDGE', enabled: true }] }
        : { link: 'https://desk.example.com/invitation?provider=google#v', expiresAt: '2026-10-22T12:00:00.000Z' },
    ),
  );
  providers = { data: ref(undefined), error: ref(undefined), status: ref('pending'), refresh: vi.fn(() => Promise.resolve()) };
  list = reactive({ state: { items: [{ id: 'a2', displayName: 'Barbara', active: true, platformAdmin: false, identities: [], memberships: [], invitation: null }], nextCursor: null, loadingMore: false, stale: false }, loadMore: vi.fn(), reload: vi.fn() });
  Object.assign(globalThis, {
    useHead: () => undefined,
    useApi: () => api,
    usePlatformScreen: () => ({
      agent: ref({ id: 'me', platformAdmin: true }),
      list,
      filter: ref(''),
      products: ref([]),
      screen: ref({ state: 'ready' }),
      submit: vi.fn(),
      retry: vi.fn(),
      loadMoreError: ref(undefined),
      stale: ref(false),
    }),
    useAsyncData: (key: string, handler: () => Promise<unknown>) => {
      if (key === 'platform-providers') return providers;
      const data = ref<unknown>(undefined);
      const status = ref('pending');
      void handler().then((value) => {
        data.value = value;
        status.value = 'success';
      });
      return { data, error: ref(undefined), status, refresh: vi.fn() };
    },
  });
});
afterEach(() => {
  document.body.innerHTML = '';
});

/** Barbara cannot sign in yet, so inviting her is in her row and linking an identity is in its "more actions" menu. */
const openLink = async (wrapper: ReturnType<typeof mount>) => {
  await wrapper.get('[data-part="menu-trigger"]').trigger('click');
  await wrapper.get('[data-part="link-identity"]').trigger('click');
  await flushPromises();
  return wrapper.findAll('dialog').find((d) => d.text().includes('Vincular una identidad a Barbara'))!;
};

describe('the sign-in providers of the agents page', () => {
  it('says they are loading while they are being read, never "no providers configured"', async () => {
    const wrapper = mount(AgentsPage, { attachTo: document.body });
    const dialog = await openLink(wrapper);
    expect(dialog.get('[data-part="providers-loading"]').text()).toBe(es.platform.agents.providersLoading);
    expect(dialog.find('[data-part="no-providers"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('says why they could not be read, with the code, and reads them again on retry', async () => {
    providers.status.value = 'error';
    providers.error.value = problem('API_UNREACHABLE');
    const wrapper = mount(AgentsPage, { attachTo: document.body });
    const dialog = await openLink(wrapper);
    expect(dialog.get('[data-part="providers-error"]').text()).toContain(es.errors.API_UNREACHABLE);
    await dialog.get('[data-part="retry-providers"]').trigger('click');
    expect(providers.refresh).toHaveBeenCalledOnce();
    wrapper.unmount();
  });

  it('offers them once they are read, and says there are none only when the panel has none', async () => {
    providers.status.value = 'success';
    providers.data.value = [{ name: 'dev-idp', label: 'Development' }];
    const wrapper = mount(AgentsPage, { attachTo: document.body });
    let dialog = await openLink(wrapper);
    expect(dialog.findAll('[data-part="provider"] option').map((o) => o.text())).toEqual([es.platform.agents.providerChoose, 'Development']);
    wrapper.unmount();
    providers.data.value = [];
    const empty = mount(AgentsPage, { attachTo: document.body });
    dialog = await openLink(empty);
    expect(dialog.get('[data-part="no-providers"]').text()).toBe(es.platform.agents.noProviders);
    await flushPromises();
    empty.unmount();
  });
});

describe('inviting an agent from the agents page (ADR-0069 §10)', () => {
  it('offers the providers of the code flow the organization configured, issues the invitation through the BFF, shows its link once and reads the agents again', async () => {
    const wrapper = mount(AgentsPage, { attachTo: document.body });
    await flushPromises();
    await wrapper.get('[data-part="invite"]').trigger('click');
    const dialog = wrapper.findAll('dialog').find((d) => d.text().includes('Invitar a Barbara a vincular su cuenta'))!;
    expect(api).toHaveBeenCalledWith('/api/identity-providers');
    expect(dialog.findAll('[data-part="invite-provider"] option').map((o) => o.text())).toEqual([es.platform.agents.providerChoose, 'Google']);
    await dialog.get('[data-part="invite-provider"] select').setValue('google');
    await dialog.get('form').trigger('submit');
    await flushPromises();
    expect(api).toHaveBeenCalledWith('/api/agents/a2/invitations', { method: 'POST', body: { provider: 'google' } });
    expect((wrapper.get('[data-part="invitation-link"] input').element as HTMLInputElement).value).toBe('https://desk.example.com/invitation?provider=google#v');
    expect(list.reload).toHaveBeenCalledOnce();
    wrapper.unmount();
  });
});

// ADR-0170 §9: Desk or Dojo is chosen under the title, where the choice stays while the list is read.
describe('the application of the people', () => {
  it('starts in Desk and shows the people of Dojo when it is chosen', async () => {
    const wrapper = mount(AgentsPage, { attachTo: document.body });
    await flushPromises();
    expect(wrapper.get('h1').text()).toBe('Personas');
    const tabs = wrapper.get('[data-part="controls"] [role="tablist"]');
    expect(tabs.findAll('[role="tab"]').map((tab) => [tab.text(), tab.attributes('aria-selected')])).toEqual([['Desk', 'true'], ['Dojo', 'false']]);
    await tabs.findAll('[role="tab"]')[1]!.trigger('click');
    expect(wrapper.get('[data-part="no-roles"]').text()).toBe(es.platform.agents.noRolesDojo);
    wrapper.unmount();
  });
});
