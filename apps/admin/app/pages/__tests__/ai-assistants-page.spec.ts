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
const OFF = { conversation: false, internalNotes: false, escalationDialogue: false, ticketData: false, attachments: false };
interface View {
  clients: ({ client: string } & Partial<typeof OFF> & { reply?: boolean })[];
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
let delegation: { productAdminsMayConfigure: boolean; updatedAt: string | null };
let productContent: typeof OFF & { mayConfigure: boolean };
let productContentFails: boolean;
let actionsDelegation: { productAdminsMayConfigure: boolean; updatedAt: string | null };
let replyLimit: { perHour: number; updatedAt: string | null };
let actionLimit: { perHour: number; updatedAt: string | null };
let productActions: { reply: boolean; mayConfigure: boolean };
let catalogFails: boolean;
let catalogItems: { id: string; name: string; prefix: string; active: boolean }[];
const PRODUCT = '00000000-0000-7000-8000-0000000000p1';

beforeEach(() => {
  view = viewOf(false, true);
  saveFails = undefined;
  agent = { platformAdmin: true, memberships: [] };
  selfHosted = true;
  route = { params: { client: 'slackbot' } };
  delegation = { productAdminsMayConfigure: false, updatedAt: null };
  productContent = { ...OFF, mayConfigure: true };
  productContentFails = false;
  actionsDelegation = { productAdminsMayConfigure: false, updatedAt: null };
  replyLimit = { perHour: 20, updatedAt: null };
  actionLimit = { perHour: 60, updatedAt: null };
  productActions = { reply: false, mayConfigure: true };
  catalogFails = false;
  catalogItems = [{ id: PRODUCT, name: 'iBuilder', prefix: 'IBU', active: true }];
  toasts.value = [];
  api = vi.fn((url: string, options?: { method?: string; body?: Record<string, unknown> & { clients?: View['clients'] } }) => {
    if (url === '/api/mcp-clients' && options?.method === 'PUT') {
      if (saveFails !== undefined) return Promise.reject(Object.assign(new Error('refused'), { data: { data: { code: saveFails } } }));
      const entry = (options.body?.clients ?? []).find((chosen) => chosen.client === 'slackbot');
      if (route.params.client !== 'slackbot') {
        view = { ...view, clients: options.body?.clients ?? [] };
        return Promise.resolve(view);
      }
      view = { ...viewOf(entry !== undefined, view.catalog[0]?.available ?? true), clients: entry === undefined ? [] : [entry] };
      return Promise.resolve(view);
    }
    if (url === '/api/mcp-clients') return Promise.resolve(view);
    if (url === '/api/mcp-content-delegation' && options?.method === 'PUT') {
      delegation = { productAdminsMayConfigure: options.body?.['productAdminsMayConfigure'] === true, updatedAt: '2026-11-25T10:00:00.000Z' };
      return Promise.resolve(delegation);
    }
    if (url === '/api/mcp-content-delegation') return Promise.resolve(delegation);
    if (url === '/api/mcp-actions-delegation' && options?.method === 'PUT') {
      actionsDelegation = { productAdminsMayConfigure: options.body?.['productAdminsMayConfigure'] === true, updatedAt: '2026-12-15T10:00:00.000Z' };
      return Promise.resolve(actionsDelegation);
    }
    if (url === '/api/mcp-actions-delegation') return Promise.resolve(actionsDelegation);
    if (url === '/api/mcp-reply-limit' && options?.method === 'PUT') {
      replyLimit = { perHour: Number(options.body?.['perHour']), updatedAt: '2026-12-15T10:00:00.000Z' };
      return Promise.resolve(replyLimit);
    }
    if (url === '/api/mcp-reply-limit') return Promise.resolve(replyLimit);
    if (url === '/api/mcp-action-limit' && options?.method === 'PUT') {
      actionLimit = { perHour: Number(options.body?.['perHour']), updatedAt: '2026-12-16T10:00:00.000Z' };
      return Promise.resolve(actionLimit);
    }
    if (url === '/api/mcp-action-limit') return Promise.resolve(actionLimit);
    if (url === `/api/products/${PRODUCT}/mcp-actions` && options?.method === 'PUT') {
      productActions = { ...productActions, reply: options.body?.['reply'] === true };
      return Promise.resolve(undefined);
    }
    if (url === `/api/products/${PRODUCT}/mcp-actions`) return Promise.resolve(productActions);
    if (url === `/api/products/${PRODUCT}/mcp-content` && options?.method === 'PUT') {
      productContent = { ...(options.body as typeof OFF), mayConfigure: true };
      return Promise.resolve(undefined);
    }
    if (url === `/api/products/${PRODUCT}/mcp-content`) return productContentFails ? Promise.reject(new Error('503')) : Promise.resolve(productContent);
    if (url === '/api/platform/products' && catalogFails) return Promise.reject(new Error('503'));
    if (url === '/api/platform/products') return Promise.resolve({ items: catalogItems });
    // Any other product of the catalog: its switches, off, and its administrator may change them.
    if (/^\/api\/products\/[^/]+\/mcp-content$/.test(url) && options?.method === undefined) return Promise.resolve({ ...OFF, mayConfigure: true });
    if (/^\/api\/products\/[^/]+\/mcp-actions$/.test(url) && options?.method === undefined) return Promise.resolve({ reply: false, mayConfigure: true });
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
      // The organization administrator has no role in any product: the workspace lists none, the page reads the organization's catalog.
      productList: ref([]),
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

    expect(puts()).toEqual([['/api/mcp-clients', { method: 'PUT', body: { clients: [{ client: 'slackbot', ...OFF }] } }]]);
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

/** ADR-0104 §7, §8 on the pages of «Asistentes de IA»: the content permissions of a client, the delegation flag and the switches of every product. */
describe('the MCP content on «Asistentes de IA»', () => {
  it('lets the organization administrator turn on a content permission of an enabled client after its warning, keeping the whole list', async () => {
    view = { ...viewOf(true, true), clients: [{ client: 'slackbot', ...OFF }] };
    const wrapper = mountClient();
    await flushPromises();

    await wrapper.get<HTMLInputElement>('[data-part="assistant-content-escalationDialogue"] input[type="checkbox"]').setValue(true);
    expect(wrapper.get('[data-part="mcp-content-warning"]').text()).toContain('Slack Connect');
    await wrapper.get('[data-part="mcp-content-accept"]').trigger('click');
    await flushPromises();

    expect(puts()).toEqual([['/api/mcp-clients', { method: 'PUT', body: { clients: [{ client: 'slackbot', ...OFF, escalationDialogue: true }] } }]]);
    expect(wrapper.get<HTMLInputElement>('[data-part="assistant-content-escalationDialogue"] input[type="checkbox"]').element.checked).toBe(true);
    wrapper.unmount();
  });

  it('says why the API refused a content permission, reads the list again and keeps the switch as the API has it', async () => {
    view = { ...viewOf(true, true), clients: [{ client: 'slackbot', ...OFF, escalationDialogue: true }] };
    saveFails = 'FORBIDDEN';
    const wrapper = mountClient();
    await flushPromises();
    const reads = () => api.mock.calls.filter(([url, options]) => url === '/api/mcp-clients' && (options as { method?: string } | undefined)?.method === undefined).length;
    const before = reads();

    await wrapper.get<HTMLInputElement>('[data-part="assistant-content-escalationDialogue"] input[type="checkbox"]').setValue(false);
    await flushPromises();

    expect(puts()).toHaveLength(1);
    expect(toasts.value.at(-1)).toMatchObject({ kind: 'error' });
    expect(reads()).toBe(before + 1);
    expect(wrapper.get<HTMLInputElement>('[data-part="assistant-content-escalationDialogue"] input[type="checkbox"]').element.checked).toBe(true);
    wrapper.unmount();
  });

  it('shows no content permissions for a client that is not enabled', async () => {
    const wrapper = mountClient();
    await flushPromises();

    expect(wrapper.find('[data-part="assistant-content"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('lets the organization administrator delegate the switches to the product administrators', async () => {
    const wrapper = mountCatalog();
    await flushPromises();

    await wrapper.get('[data-part="mcp-content-delegation-switch"] button[role="switch"]').trigger('click');
    await flushPromises();

    expect(puts()).toEqual([['/api/mcp-content-delegation', { method: 'PUT', body: { productAdminsMayConfigure: true } }]]);
    expect(wrapper.get('[data-part="mcp-content-delegation-switch"] button[role="switch"]').attributes('aria-checked')).toBe('true');
    wrapper.unmount();
  });

  it('lists every product with its switches for the organization administrator, and turns one on after its warning', async () => {
    const wrapper = mountCatalog();
    await flushPromises();

    expect(wrapper.get('[data-part="product-mcp-content"]').text()).toContain('iBuilder');
    await wrapper.get('[data-part="product-mcp-content-ticketData"] button[role="switch"]').trigger('click');
    await wrapper.get('[data-part="mcp-content-accept"]').trigger('click');
    await flushPromises();

    expect(puts()).toEqual([[`/api/products/${PRODUCT}/mcp-content`, { method: 'PUT', body: { ...OFF, ticketData: true } }]]);
    expect(wrapper.get('[data-part="product-mcp-content-ticketData"] button[role="switch"]').attributes('aria-checked')).toBe('true');
    wrapper.unmount();
  });

  it('shows a disabled client without saying it was not found', async () => {
    const wrapper = mountClient();
    await flushPromises();

    expect(wrapper.find('[data-part="assistant-panel"]').exists()).toBe(true);
    expect(wrapper.find('[data-part="assistant-not-found"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('names, in the enable notice of a client, the products that already have ticket content turned on', async () => {
    productContent = { ...OFF, internalNotes: true, mayConfigure: true };
    const wrapper = mountClient();
    await flushPromises();

    await box(wrapper).setValue(true);
    expect(wrapper.get('[data-part="assistant-products-with-content"]').text()).toContain('iBuilder');
    expect(wrapper.find('[data-part="assistant-products-with-content-unknown"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it.each([
    ['the switches of a product', () => (productContentFails = true)],
    ['the catalog of products', () => (catalogFails = true)],
  ])('says, without blocking the enable, that it could not read %s', async (_, fail) => {
    fail();
    const wrapper = mountClient();
    await flushPromises();

    await box(wrapper).setValue(true);
    expect(wrapper.get('[data-part="assistant-products-with-content-unknown"]').text()).toBe('No se pudo saber qué productos ya tienen contenido de los tickets encendido.');
    expect(wrapper.get('[data-part="assistant-accept"]').attributes('disabled')).toBeUndefined();
    wrapper.unmount();
  });
});

/** ADR-0153 §5, §6, §7, S10 on the pages of «Asistentes de IA»: the reply permission of a client, its delegation, the limit and the switch of every product. */
describe('the product picker of «Asistentes de IA»', () => {
  const OTHER = '00000000-0000-7000-8000-0000000000p2';
  const twoProducts = () => {
    catalogItems = [
      { id: OTHER, name: 'Zeta', prefix: 'ZET', active: true },
      { id: PRODUCT, name: 'iBuilder', prefix: 'IBU', active: true },
    ];
  };
  const picker = (wrapper: ReturnType<typeof mountCatalog>) => wrapper.get<HTMLSelectElement>('[data-part="ai-products-pick"] select');

  it('shows one product at a time, the first by name, with every product of the organization in «Producto»', async () => {
    twoProducts();
    const wrapper = mountCatalog();
    await flushPromises();

    expect(wrapper.get('[data-part="ai-products-pick"] label').text()).toBe('Producto');
    expect([...picker(wrapper).element.options].map((option) => option.text.trim())).toEqual(['Todos los productos', 'iBuilder', 'Zeta']);
    expect(picker(wrapper).element.value).toBe(PRODUCT);
    expect(wrapper.findAll('[data-part="product-mcp-content"]')).toHaveLength(1);
    expect(wrapper.findAll('[data-part="product-mcp-actions"]')).toHaveLength(1);
    expect(wrapper.get('[data-part="product-mcp-content"]').text()).toContain('iBuilder');
    expect(wrapper.get('[data-part="product-mcp-actions"]').text()).toContain('iBuilder');
    wrapper.unmount();
  });

  it('shows the content and the actions of the product chosen in «Producto», read for that product', async () => {
    twoProducts();
    const wrapper = mountCatalog();
    await flushPromises();

    await picker(wrapper).setValue(OTHER);
    await flushPromises();

    expect(wrapper.findAll('[data-part="product-mcp-content"]')).toHaveLength(1);
    expect(wrapper.get('[data-part="product-mcp-content"]').text()).toContain('Zeta');
    expect(wrapper.get('[data-part="product-mcp-actions"]').text()).toContain('Zeta');
    const reads = api.mock.calls.map(([url]) => String(url));
    expect(reads).toContain(`/api/products/${OTHER}/mcp-content`);
    expect(reads).toContain(`/api/products/${OTHER}/mcp-actions`);
    wrapper.unmount();
  });

  it('shows the switches of every product at once under «Todos los productos», saying that products created later start off', async () => {
    twoProducts();
    const wrapper = mountCatalog();
    await flushPromises();

    await picker(wrapper).setValue('all');
    await flushPromises();

    expect(wrapper.get('[data-part="ai-products-all-notice"]').text()).toBe('Cada cambio se guarda en cada producto que la organización tiene hoy; los productos que se creen después empiezan apagados.');
    expect(wrapper.find('[data-part="all-products-mcp"]').exists()).toBe(true);
    expect(wrapper.findAll('[data-part="product-mcp-content"]')).toHaveLength(1);
    expect(wrapper.get('[data-part="product-mcp-content"]').text()).toContain('todos los productos');
    const reads = api.mock.calls.map(([url]) => String(url));
    expect(reads).toContain(`/api/products/${PRODUCT}/mcp-content`);
    expect(reads).toContain(`/api/products/${OTHER}/mcp-actions`);
    wrapper.unmount();
  });

  it('offers no picker while the organization has no product, and says so', async () => {
    catalogItems = [];
    const wrapper = mountCatalog();
    await flushPromises();

    expect(wrapper.find('[data-part="ai-products-pick"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="product-mcp-content"]').exists()).toBe(false);
    expect(wrapper.get('[data-part="ai-products"]').text()).toContain('La organización todavía no tiene productos.');
    wrapper.unmount();
  });
});

describe('the MCP actions on «Asistentes de IA»', () => {
  it('names the catalog of products for both what the assistants receive and what they do there', async () => {
    const wrapper = mountCatalog();
    await flushPromises();

    const section = wrapper.get('[data-part="ai-products"]');
    expect(section.get('h2').text()).toBe('Contenido y acciones de cada producto');
    expect(section.text()).toContain('Como administrador de la organización puedes encender el contenido y las acciones de cualquier producto, aunque no seas miembro.');
    wrapper.unmount();
  });

  const claude = (reply?: boolean) => {
    route = { params: { client: 'claude' } };
    view = { clients: [{ client: 'claude', ...OFF, conversation: true, ...(reply === undefined ? {} : { reply })}], updatedAt: null, catalog: [{ client: 'claude', enabled: true, available: true, unavailableReason: null }] };
  };
  const replyBox = (wrapper: ReturnType<typeof mountClient>) => wrapper.get<HTMLInputElement>('[data-part="assistant-action-reply"] input[type="checkbox"]');

  it('saves the reply permission of an enabled client with the whole list after the notice, keeping its content permissions', async () => {
    claude(false);
    const wrapper = mountClient();
    await flushPromises();

    await replyBox(wrapper).setValue(true);
    expect(wrapper.get('[data-part="mcp-reply-notice"]').text()).toContain('La IA de Anthropic puede escribir respuestas');
    expect(puts()).toHaveLength(0);
    await wrapper.get('[data-part="mcp-reply-accept"]').trigger('click');
    await flushPromises();

    expect(puts()).toEqual([['/api/mcp-clients', { method: 'PUT', body: { clients: [{ client: 'claude', ...OFF, conversation: true, reply: true }] } }]]);
    expect(replyBox(wrapper).element.checked).toBe(true);
    expect(toasts.value.at(-1)).toMatchObject({ kind: 'success' });
    wrapper.unmount();
  });

  it('saves a group of actions of an enabled client with the whole list after its notice, keeping reply, the other groups and the content permissions', async () => {
    route = { params: { client: 'claude' } };
    view = { clients: [{ client: 'claude', ...OFF, conversation: true, reply: true, escalate: true } as View['clients'][number]], updatedAt: null, catalog: [{ client: 'claude', enabled: true, available: true, unavailableReason: null }] };
    const wrapper = mountClient();
    await flushPromises();

    await wrapper.get<HTMLInputElement>('[data-part="assistant-action-edit-ticket"] input[type="checkbox"]').setValue(true);
    expect(wrapper.get('[data-part="mcp-edit-ticket-notice"]').text()).toContain('Resolver un ticket puede enviar la encuesta de satisfacción');
    expect(puts()).toHaveLength(0);
    await wrapper.get('[data-part="mcp-edit-ticket-accept"]').trigger('click');
    await flushPromises();

    expect(puts()).toEqual([['/api/mcp-clients', { method: 'PUT', body: { clients: [{ client: 'claude', ...OFF, conversation: true, reply: true, escalate: true, editTicket: true }] } }]]);
    expect(wrapper.get<HTMLInputElement>('[data-part="assistant-action-edit-ticket"] input[type="checkbox"]').element.checked).toBe(true);
    expect(toasts.value.at(-1)).toMatchObject({ kind: 'success' });
    wrapper.unmount();
  });

  it('turns a group off at once, keeping the others, and never offers a group on Slackbot', async () => {
    route = { params: { client: 'claude' } };
    view = { clients: [{ client: 'claude', ...OFF, internalNote: true, linearIssue: true } as View['clients'][number]], updatedAt: null, catalog: [{ client: 'claude', enabled: true, available: true, unavailableReason: null }] };
    const wrapper = mountClient();
    await flushPromises();
    await wrapper.get<HTMLInputElement>('[data-part="assistant-action-internal-note"] input[type="checkbox"]').setValue(false);
    await flushPromises();
    expect(puts()).toEqual([['/api/mcp-clients', { method: 'PUT', body: { clients: [{ client: 'claude', ...OFF, linearIssue: true }] } }]]);
    wrapper.unmount();

    route = { params: { client: 'slackbot' } };
    view = viewOf(true, true);
    const slackbot = mountClient();
    await flushPromises();
    expect(slackbot.find('[data-part="assistant-actions"]').exists()).toBe(false);
    slackbot.unmount();
  });

  it('keeps the reply permission when a content permission changes (the content settings are unchanged)', async () => {
    claude(true);
    const wrapper = mountClient();
    await flushPromises();

    await wrapper.get<HTMLInputElement>('[data-part="assistant-content-conversation"] input[type="checkbox"]').setValue(false);
    await flushPromises();

    expect(puts()).toEqual([['/api/mcp-clients', { method: 'PUT', body: { clients: [{ client: 'claude', ...OFF, reply: true }] } }]]);
    wrapper.unmount();
  });

  it('turns the reply permission off at once and says why when the API refuses', async () => {
    claude(true);
    saveFails = 'FORBIDDEN';
    const wrapper = mountClient();
    await flushPromises();

    await replyBox(wrapper).setValue(false);
    await flushPromises();

    expect(puts()).toHaveLength(1);
    expect(toasts.value.at(-1)).toMatchObject({ kind: 'error' });
    expect(replyBox(wrapper).element.checked).toBe(true);
    wrapper.unmount();
  });

  it('shows no «Acciones» on the page of Slackbot, enabled or not', async () => {
    view = { ...viewOf(true, true), clients: [{ client: 'slackbot', ...OFF }] };
    const wrapper = mountClient();
    await flushPromises();

    expect(wrapper.find('[data-part="assistant-content"]').exists()).toBe(true);
    expect(wrapper.find('[data-part="assistant-actions"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('lets the organization administrator delegate replying to the product administrators, apart from the content delegation', async () => {
    const wrapper = mountCatalog();
    await flushPromises();

    await wrapper.get('[data-part="mcp-actions-delegation-switch"] button[role="switch"]').trigger('click');
    await flushPromises();

    expect(puts()).toEqual([['/api/mcp-actions-delegation', { method: 'PUT', body: { productAdminsMayConfigure: true } }]]);
    expect(wrapper.get('[data-part="mcp-actions-delegation-switch"] button[role="switch"]').attributes('aria-checked')).toBe('true');
    expect(wrapper.get('[data-part="mcp-content-delegation-switch"] button[role="switch"]').attributes('aria-checked')).toBe('false');
    wrapper.unmount();
  });

  it('shows 20 as the reply limit while it was never set, and saves a new one', async () => {
    const wrapper = mountCatalog();
    await flushPromises();
    const input = wrapper.get<HTMLInputElement>('[data-part="mcp-reply-limit-input"] input');
    expect(input.element.value).toBe('20');

    await input.setValue('35');
    await wrapper.get('[data-part="mcp-reply-limit-save"]').trigger('click');
    await flushPromises();

    expect(puts()).toEqual([['/api/mcp-reply-limit', { method: 'PUT', body: { perHour: 35 } }]]);
    expect(replyLimit.perHour).toBe(35);
    expect(toasts.value.at(-1)).toMatchObject({ kind: 'success' });
    wrapper.unmount();
  });

  it('shows 60 as the modification limit while it was never set, apart from the reply limit, and saves a new one', async () => {
    const wrapper = mountCatalog();
    await flushPromises();
    expect(wrapper.text()).toContain('Modificaciones por agente y por hora');
    const input = wrapper.get<HTMLInputElement>('[data-part="mcp-action-limit-input"] input');
    expect(input.element.value).toBe('60');
    expect(wrapper.get<HTMLInputElement>('[data-part="mcp-reply-limit-input"] input').element.value).toBe('20');

    await input.setValue('120');
    await wrapper.get('[data-part="mcp-action-limit-save"]').trigger('click');
    await flushPromises();

    expect(puts()).toEqual([['/api/mcp-action-limit', { method: 'PUT', body: { perHour: 120 } }]]);
    expect(actionLimit.perHour).toBe(120);
    expect(replyLimit.perHour).toBe(20);
    expect(toasts.value.at(-1)).toMatchObject({ kind: 'success' });
    wrapper.unmount();
  });

  it('asks nothing of the API for a modification limit outside 1 to 500', async () => {
    const wrapper = mountCatalog();
    await flushPromises();

    await wrapper.get<HTMLInputElement>('[data-part="mcp-action-limit-input"] input').setValue('501');
    await wrapper.get('[data-part="mcp-action-limit-save"]').trigger('click');
    await flushPromises();

    expect(puts()).toHaveLength(0);
    expect(wrapper.get('[data-part="mcp-action-limit"] [data-part="error"]').text()).toBe('Escribe un número entero entre 1 y 500.');
    wrapper.unmount();
  });

  it('asks nothing of the API for a limit outside 1 to 100', async () => {
    const wrapper = mountCatalog();
    await flushPromises();

    await wrapper.get<HTMLInputElement>('[data-part="mcp-reply-limit-input"] input').setValue('101');
    await wrapper.get('[data-part="mcp-reply-limit-save"]').trigger('click');
    await flushPromises();

    expect(puts()).toHaveLength(0);
    wrapper.unmount();
  });

  it('lists the reply switch of every product next to its content switches and turns it on', async () => {
    const wrapper = mountCatalog();
    await flushPromises();

    expect(wrapper.find('[data-part="product-mcp-content"]').exists()).toBe(true);
    await wrapper.get('[data-part="product-mcp-reply"] button[role="switch"]').trigger('click');
    await flushPromises();

    expect(puts()).toEqual([[`/api/products/${PRODUCT}/mcp-actions`, { method: 'PUT', body: { reply: true, editTicket: false, internalNote: false, escalate: false, linearIssue: false } }]]);
    expect(wrapper.get('[data-part="product-mcp-reply"] button[role="switch"]').attributes('aria-checked')).toBe('true');
    wrapper.unmount();
  });
});
