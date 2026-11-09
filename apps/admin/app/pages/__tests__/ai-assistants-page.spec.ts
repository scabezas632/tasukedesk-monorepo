// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ref, watch } from 'vue';
import type { Ref } from 'vue';
import { toasts } from '../../utils/toasts';
import AiAssistantsPage from '../platform/ai-assistants/index.vue';
import AiAssistantPage from '../platform/ai-assistants/[client].vue';

/** «Asistentes de IA» outside Nuxt (ADR-0103 §6): who sees it, what it asks of the BFF, and how a client is enabled and disabled from its page. */
type Standing = { client: string; enabled: boolean; available: boolean; unavailableReason: 'SLACK_NOT_CONNECTED' | 'SLACK_SIGNING_SECRET_MISSING' | null };
interface View {
  clients: { client: string }[];
  updatedAt: string | null;
  catalog: Standing[];
}
const viewOf = (enabled: boolean, available: boolean): View => ({
  clients: enabled ? [{ client: 'slackbot' }] : [],
  updatedAt: enabled ? '2026-11-07T10:00:00.000Z' : null,
  catalog: [{ client: 'slackbot', enabled, available, unavailableReason: available ? null : 'SLACK_NOT_CONNECTED' }],
});

let api: ReturnType<typeof vi.fn>;
let view: View;
let saveFails: string | undefined;
let agent: { platformAdmin: boolean; memberships: { productId: string; role: string }[] };
let selfHosted: boolean;
let route: { params: Record<string, string> };

beforeEach(() => {
  view = viewOf(false, true);
  saveFails = undefined;
  agent = { platformAdmin: true, memberships: [] };
  selfHosted = true;
  route = { params: { client: 'slackbot' } };
  toasts.value = [];
  api = vi.fn((url: string, options?: { method?: string; body?: { clients: { client: string }[] } }) => {
    if (url === '/api/mcp-clients' && options?.method === 'PUT') {
      if (saveFails !== undefined) return Promise.reject(Object.assign(new Error('refused'), { data: { data: { code: saveFails } } }));
      const enabled = (options.body?.clients ?? []).some((entry) => entry.client === 'slackbot');
      view = viewOf(enabled, view.catalog[0]?.available ?? true);
      return Promise.resolve(view);
    }
    if (url === '/api/mcp-clients') return Promise.resolve(view);
    return Promise.reject(new Error(`unexpected ${url}`));
  });
  Object.assign(globalThis, {
    useApi: () => api,
    useHead: () => undefined,
    useRoute: () => route,
    // The page reads what the BFF says of the panel through the workspace only: it never fetches it again under the shared key.
    useFetch: (url: string) => {
      throw new Error(`the page fetched ${url} itself`);
    },
    definePageMeta: () => undefined,
    useWorkspace: () => ({
      me: { status: ref('success'), error: ref(undefined), refresh: vi.fn(() => Promise.resolve()) },
      agent: ref(agent),
      selfHosted: ref(selfHosted),
      mcpUrl: ref('https://acme.desk.example/v1/mcp'),
      organizationPending: ref(false),
    }),
    useAsyncData: (_key: string, handler: () => Promise<unknown>, options: { watch?: unknown[] } = {}) => {
      const data = ref<unknown>(null);
      const error = ref<unknown>();
      const status = ref('pending');
      const refresh = async (): Promise<void> => {
        try {
          data.value = await handler();
          error.value = undefined;
        } catch (failure) {
          error.value = failure;
          data.value = null;
        }
        status.value = 'success';
      };
      void refresh();
      if (options.watch !== undefined) watch(options.watch as Ref[], () => void refresh());
      return { data, error, status, refresh };
    },
  });
});
afterEach(() => {
  document.body.innerHTML = '';
});

const stubs = { NuxtLink: { props: ['to'], template: '<a :href="to"><slot /></a>' } };
const mountCatalog = () => mount(AiAssistantsPage, { attachTo: document.body, global: { stubs } });
const mountClient = () => mount(AiAssistantPage, { attachTo: document.body, global: { stubs } });
const puts = () => api.mock.calls.filter(([, options]) => (options as { method?: string } | undefined)?.method === 'PUT');
const box = (wrapper: ReturnType<typeof mountClient>) => wrapper.get<HTMLInputElement>('[data-part="assistant-allow"] input[type="checkbox"]');

describe('the «Asistentes de IA» page', () => {
  it('shows the organization administrator one tile per client the API reports', async () => {
    const wrapper = mountCatalog();
    await flushPromises();

    expect(api).toHaveBeenCalledWith('/api/mcp-clients');
    expect(wrapper.get('h1').text()).toBe('Asistentes de IA');
    expect(wrapper.findAll('[data-part="assistant-tile"]').map((tile) => tile.attributes('href'))).toEqual(['/platform/ai-assistants/slackbot']);
    wrapper.unmount();
  });

  it.each([
    ['single', true],
    ['hosted', false],
  ])('is there in %s mode alike', async (_mode, hosted) => {
    selfHosted = hosted;
    const wrapper = mountCatalog();
    await flushPromises();

    expect(wrapper.find('[data-part="assistant-tile"]').exists()).toBe(true);
    wrapper.unmount();
  });

  it('asks nothing of the API for an agent without the platform mark, and says it is not for them', async () => {
    agent = { platformAdmin: false, memberships: [{ productId: 'p1', role: 'PRODUCT_ADMIN' }] };
    const wrapper = mountCatalog();
    await flushPromises();

    expect(api).not.toHaveBeenCalled();
    expect(wrapper.find('[data-part="assistant-tile"]').exists()).toBe(false);
    expect(wrapper.text()).toContain('Solo para administradores de la organización');
    wrapper.unmount();
  });
});

describe('the page of one AI assistant', () => {
  it('gives Claude, once enabled, the MCP address the BFF knows for the organization (ADR-0103 §9)', async () => {
    route = { params: { client: 'claude' } };
    view = { clients: [{ client: 'claude' }], updatedAt: null, catalog: [{ client: 'claude', enabled: true, available: true, unavailableReason: null }] };
    const wrapper = mountClient();
    await flushPromises();

    expect(wrapper.get('h1').text()).toBe('Claude');
    expect(wrapper.get<HTMLInputElement>('[data-part="assistant-mcp-url"] input').element.value).toBe('https://acme.desk.example/v1/mcp');
    wrapper.unmount();
  });

  it('has a way back to the catalog and the client as its title', async () => {
    const wrapper = mountClient();
    await flushPromises();

    expect(wrapper.get('h1').text()).toBe('Slackbot');
    expect(wrapper.get('[data-part="back"]').attributes('href')).toBe('/platform/ai-assistants');
    wrapper.unmount();
  });

  it('enables the client with the whole list, after the third-party notice, and shows the answer', async () => {
    const wrapper = mountClient();
    await flushPromises();

    await box(wrapper).setValue(true);
    await wrapper.get('[data-part="assistant-accept"]').trigger('click');
    await flushPromises();

    expect(puts()).toEqual([['/api/mcp-clients', { method: 'PUT', body: { clients: [{ client: 'slackbot' }] } }]]);
    expect(wrapper.get('[data-part="state-word"]').text()).toBe('Habilitado');
    expect(toasts.value.at(-1)).toMatchObject({ kind: 'success', message: 'Slackbot quedó habilitado.' });
    wrapper.unmount();
  });

  it('disables it after the confirmation, with the list without it', async () => {
    view = viewOf(true, true);
    const wrapper = mountClient();
    await flushPromises();

    await box(wrapper).setValue(false);
    await wrapper.get('[data-part="assistant-disable-confirm"]').trigger('click');
    await flushPromises();

    expect(puts()).toEqual([['/api/mcp-clients', { method: 'PUT', body: { clients: [] } }]]);
    expect(wrapper.get('[data-part="state-word"]').text()).toBe('Deshabilitado');
    wrapper.unmount();
  });

  it('says why the API refused, from the code of its answer', async () => {
    saveFails = 'SLACK_NOT_CONNECTED';
    const wrapper = mountClient();
    await flushPromises();

    await box(wrapper).setValue(true);
    await wrapper.get('[data-part="assistant-accept"]').trigger('click');
    await flushPromises();

    expect(toasts.value.at(-1)).toMatchObject({ kind: 'error', message: 'Slack no está conectado en esta instalación.' });
    expect(wrapper.get('[data-part="state-word"]').text()).toBe('Deshabilitado');
    wrapper.unmount();
  });

  it('reads the catalog again when the API refuses, so the availability shown is the one the API has now (Slack was disconnected meanwhile)', async () => {
    saveFails = 'SLACK_NOT_CONNECTED';
    const wrapper = mountClient();
    await flushPromises();
    expect(wrapper.get('[data-part="state-word"]').text()).toBe('Deshabilitado');

    view = viewOf(false, false);
    await box(wrapper).setValue(true);
    await wrapper.get('[data-part="assistant-accept"]').trigger('click');
    await flushPromises();

    expect(api.mock.calls.filter(([url, options]) => url === '/api/mcp-clients' && options === undefined)).toHaveLength(2);
    expect(wrapper.get('[data-part="state-word"]').text()).toBe('No disponible');
    expect(wrapper.find('[data-part="assistant-slack-missing"]').exists()).toBe(true);
    wrapper.unmount();
  });

  it('says it does not know a client the API does not report', async () => {
    route = { params: { client: 'claude' } };
    const wrapper = mountClient();
    await flushPromises();

    expect(wrapper.get('[data-part="assistant-not-found"]').text()).toContain('No encontramos este asistente');
    expect(wrapper.find('[data-part="assistant-panel"]').exists()).toBe(false);
    wrapper.unmount();
  });
});
