// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ref, watch } from 'vue';
import type { Ref } from 'vue';
import type { LinearConnectionState, LinearProductLinkSummary } from '@tasuke/sdk';
import { toasts } from '../../utils/toasts';
import LinearOrganizationPage from '../platform/linear.vue';

/** The organization's «Linear» page outside Nuxt (ADR-0124 §1): who sees it, the states of the connection, connecting, disconnecting and the linked products. */
const TI = '00000000-0000-7000-8000-0000000000a1';
const DESK = '00000000-0000-7000-8000-0000000000a2';
const connected = (status: 'CONNECTED' | 'REVOKED' = 'CONNECTED'): LinearConnectionState => ({
  configured: true,
  connection: { workspace: { id: 'w1', name: 'Acme', urlKey: 'acme' }, status, connectedAt: '2026-11-26T12:00:00.000Z', connectedBy: null },
});
const link: LinearProductLinkSummary = { productId: TI, team: { id: 't1', name: 'Infraestructura', key: 'INF' }, project: { id: 'p1', name: 'Soporte interno' }, commentMode: 'INTERNAL_NOTE', workspaceMismatch: false };

let api: ReturnType<typeof vi.fn>;
let state: LinearConnectionState;
let links: LinearProductLinkSummary[];
let agent: { platformAdmin: boolean; memberships: { productId: string; role: string }[] };
let startFails: string | undefined;
let failing: Set<string>;
let navigated: Array<{ to: string; external?: boolean }>;
const route = { fullPath: '/platform/linear', path: '/platform/linear', query: {} };

beforeEach(() => {
  state = connected();
  links = [link];
  agent = { platformAdmin: true, memberships: [] };
  startFails = undefined;
  failing = new Set();
  navigated = [];
  toasts.value = [];
  window.sessionStorage.clear();
  api = vi.fn((url: string, options?: { method?: string }) => {
    const key = options?.method === undefined ? url : `${options.method} ${url}`;
    if (failing.has(key)) return Promise.reject(Object.assign(new Error('failed'), { data: { data: { code: 'LINEAR_UNAVAILABLE' } } }));
    if (url === '/api/integrations/linear/connection' && options?.method === 'DELETE') {
      state = { configured: true, connection: null };
      return Promise.resolve(null);
    }
    if (url === '/api/integrations/linear/connection') return Promise.resolve(state);
    if (url === '/api/integrations/linear/connection-attempts') {
      if (startFails !== undefined) return Promise.reject(Object.assign(new Error('refused'), { data: { data: { code: startFails } } }));
      return Promise.resolve({ authorizationUrl: 'https://linear.app/oauth/authorize?state=s', expiresAt: '2026-11-26T12:10:00.000Z' });
    }
    if (url === '/api/integrations/linear/product-links') return Promise.resolve({ items: links });
    if (url === '/api/platform/products') return Promise.resolve({ items: [{ id: TI, name: 'TI', prefix: 'TI', active: true }, { id: DESK, name: 'Mesa de ayuda', prefix: 'MDA', active: true }] });
    return Promise.reject(new Error(`unexpected ${url}`));
  });
  Object.assign(globalThis, {
    useApi: () => api,
    useHead: () => undefined,
    useRoute: () => route,
    navigateTo: (to: string, options?: { external?: boolean }) => {
      navigated.push({ to, ...(options?.external === undefined ? {} : { external: options.external }) });
      return Promise.resolve();
    },
    useWorkspace: () => ({
      me: { status: ref('success'), error: ref(undefined), refresh: vi.fn(() => Promise.resolve()) },
      agent: ref(agent),
      organizationPending: ref(false),
    }),
    useAsyncData: (_key: string, handler: () => Promise<unknown>, options: { watch?: unknown[] } = {}) => {
      const data = ref<unknown>(null);
      const error = ref<unknown>();
      const refresh = async (): Promise<void> => {
        try {
          data.value = await handler();
          error.value = undefined;
        } catch (failure) {
          error.value = failure;
          data.value = null;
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

const stubs = { NuxtLink: { props: ['to'], template: '<a :href="to"><slot /></a>' } };
const mountPage = () => mount(LinearOrganizationPage, { attachTo: document.body, global: { stubs } });
const button = (wrapper: ReturnType<typeof mountPage>, part: string) => wrapper.get(`[data-part="${part}"]`);

describe('the organization\'s «Linear» page', () => {
  it('shows the workspace, when it was connected and that Tasuke acts as its app, never a token', async () => {
    const wrapper = mountPage();
    await flushPromises();

    expect(wrapper.get('h1').text()).toBe('Linear');
    const card = wrapper.get('[data-part="linear-connection"]');
    expect(card.text()).toContain('Conectado');
    expect(card.get('[data-part="linear-workspace"]').text()).toBe('Acme');
    expect(card.text()).toContain('En Linear, los cambios de Tasuke aparecen como hechos por la aplicación Tasuke Desk, con el nombre del agente en cada comentario.');
    expect(wrapper.find('[data-part="linear-reauthorize"]').exists()).toBe(true);
    expect(wrapper.find('[data-part="linear-connect"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('lists every product with its team, project and comment mode, and links each to its own «Linear» page', async () => {
    agent = { platformAdmin: true, memberships: [{ productId: TI, role: 'PRODUCT_ADMIN' }, { productId: DESK, role: 'PRODUCT_ADMIN' }] };
    const wrapper = mountPage();
    await flushPromises();

    const rows = wrapper.findAll('[data-part="linear-product-row"]');
    expect(rows.map((row) => row.attributes('data-product'))).toEqual([TI, DESK]);
    expect(rows[0]?.text()).toContain('Infraestructura · Soporte interno');
    expect(rows[0]?.text()).toContain('Nota interna');
    expect(rows[0]?.get('a').attributes('href')).toBe(`/product/linear?product=${TI}`);
    expect(rows[0]?.get('a').text()).toBe('Configurar');
    expect(rows[1]?.text()).toContain('Sin vincular');
    expect(rows[1]?.get('a').text()).toBe('Vincular');
    wrapper.unmount();
  });

  // Review T10: the product's «Linear» page is its PRODUCT_ADMIN's; an organization administrator without that role would land on a forbidden page.
  it('offers «Configurar» and «Vincular» only for the products the administrator administers, and says who configures the others', async () => {
    agent = { platformAdmin: true, memberships: [{ productId: TI, role: 'AGENT' }, { productId: DESK, role: 'PRODUCT_ADMIN' }] };
    const wrapper = mountPage();
    await flushPromises();

    const [ti, desk] = wrapper.findAll('[data-part="linear-product-row"]');
    expect(ti?.find('a').exists()).toBe(false);
    expect(ti?.get('[data-part="linear-not-administered"]').text()).toBe('Lo configura un administrador del producto');
    expect(desk?.get('a').text()).toBe('Vincular');
    wrapper.unmount();
  });

  it('says a product of another workspace does not sync', async () => {
    links = [{ ...link, workspaceMismatch: true }];
    const wrapper = mountPage();
    await flushPromises();

    expect(wrapper.get('[data-part="linear-mismatch"]').text()).toBe('De otro workspace: no se sincroniza hasta que se guarde de nuevo');
    wrapper.unmount();
  });

  // Review t9d: a failed products request must not look like an organization without products.
  it.each(['/api/integrations/linear/product-links', '/api/platform/products'])('says the products could not be read when %s fails, and reads them again on retry', async (url) => {
    failing.add(url);
    const wrapper = mountPage();
    await flushPromises();

    expect(wrapper.find('[data-part="linear-products"]').exists()).toBe(false);
    expect(wrapper.get('[data-part="linear-products-failed"]').text()).toContain('No se pudieron cargar los productos');
    failing.clear();
    await wrapper.get('[data-part="linear-products-retry"]').trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-part="linear-products-failed"]').exists()).toBe(false);
    expect(wrapper.findAll('[data-part="linear-product-row"]')).toHaveLength(2);
    wrapper.unmount();
  });

  it('starts the OAuth flow from «Conectar Linear» and remembers this page for the way back', async () => {
    state = { configured: true, connection: null };
    const wrapper = mountPage();
    await flushPromises();

    await button(wrapper, 'linear-connect').trigger('click');
    await flushPromises();

    expect(api).toHaveBeenCalledWith('/api/integrations/linear/connection-attempts', { method: 'POST' });
    expect(navigated).toEqual([{ to: 'https://linear.app/oauth/authorize?state=s', external: true }]);
    expect(window.sessionStorage.getItem('tasuke.linear-connect.return')).toBe('/platform/linear');
    expect(wrapper.find('[data-part="linear-products"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('says why the connection cannot start, in words', async () => {
    state = { configured: true, connection: null };
    startFails = 'SECRET_SEALING_NOT_CONFIGURED';
    const wrapper = mountPage();
    await flushPromises();

    await button(wrapper, 'linear-connect').trigger('click');
    await flushPromises();

    expect(navigated).toEqual([]);
    expect(toasts.value.map((toast) => toast.kind)).toEqual(['error']);
    wrapper.unmount();
  });

  // Review R3: the start itself can throw (here, leaving for Linear fails); the button must not stay busy and the administrator is told.
  it('leaves the busy state and says why when starting the connection throws', async () => {
    state = { configured: true, connection: null };
    let leave: (error: unknown) => void = () => undefined;
    Object.assign(globalThis, { navigateTo: () => new Promise((_, reject) => (leave = reject)) });
    const wrapper = mountPage();
    await flushPromises();

    await button(wrapper, 'linear-connect').trigger('click');
    await flushPromises();
    expect(button(wrapper, 'linear-connect').attributes('aria-busy')).toBe('true');

    leave(Object.assign(new Error('failed'), { data: { data: { code: 'LINEAR_UNAVAILABLE' } } }));
    await flushPromises();

    expect(button(wrapper, 'linear-connect').attributes('aria-busy')).toBeUndefined();
    expect(button(wrapper, 'linear-connect').attributes('disabled')).toBeUndefined();
    expect(toasts.value.map((toast) => toast.kind)).toEqual(['error']);
    wrapper.unmount();
  });

  it('says the installation has no Linear app, and offers no connection', async () => {
    state = { configured: false, connection: null };
    const wrapper = mountPage();
    await flushPromises();

    expect(wrapper.get('[data-part="linear-not-configured"]').text()).toContain('LINEAR_OAUTH_CLIENT_ID');
    expect(wrapper.find('[data-part="linear-connect"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('says Linear revoked the grant and offers to authorize again', async () => {
    state = connected('REVOKED');
    const wrapper = mountPage();
    await flushPromises();

    expect(wrapper.get('[data-part="linear-revoked"]').text()).toContain('Linear retiró el acceso');
    expect(wrapper.get('[data-part="linear-connection"] [data-part="state-tag"]').attributes('data-state')).toBe('off');
    await button(wrapper, 'linear-reauthorize').trigger('click');
    await flushPromises();
    expect(navigated[0]?.to).toBe('https://linear.app/oauth/authorize?state=s');
    wrapper.unmount();
  });

  it('disconnects only after a confirmation, then shows the workspace as not connected', async () => {
    const wrapper = mountPage();
    await flushPromises();

    await button(wrapper, 'linear-disconnect').trigger('click');
    await flushPromises();
    expect(api).not.toHaveBeenCalledWith('/api/integrations/linear/connection', { method: 'DELETE' });
    const dialog = document.body.querySelector('[data-part="linear-disconnect-dialog"]');
    expect(dialog?.textContent).toContain('Desconectar Linear');
    document.body.querySelector<HTMLButtonElement>('[data-part="linear-disconnect-dialog"] button[type="submit"]')?.click();
    await flushPromises();

    expect(api).toHaveBeenCalledWith('/api/integrations/linear/connection', { method: 'DELETE' });
    expect(wrapper.find('[data-part="linear-connect"]').exists()).toBe(true);
    expect(toasts.value.map((toast) => toast.kind)).toEqual(['success']);
    wrapper.unmount();
  });

  it('keeps the dialog open and says why when the disconnection fails', async () => {
    failing.add('DELETE /api/integrations/linear/connection');
    const wrapper = mountPage();
    await flushPromises();

    await button(wrapper, 'linear-disconnect').trigger('click');
    await flushPromises();
    document.body.querySelector<HTMLButtonElement>('[data-part="linear-disconnect-dialog"] button[type="submit"]')?.click();
    await flushPromises();

    expect(toasts.value.map((toast) => toast.kind)).toEqual(['error']);
    expect(document.body.querySelector('[data-part="linear-disconnect-dialog"]')?.textContent).toContain('Desconectar Linear');
    expect(document.body.querySelector<HTMLButtonElement>('[data-part="linear-disconnect-dialog"] button[type="submit"]')?.disabled).toBe(false);
    wrapper.unmount();
  });

  it('asks nothing of the API for an agent who is not the organization administrator', async () => {
    agent = { platformAdmin: false, memberships: [{ productId: TI, role: 'PRODUCT_ADMIN' }] };
    const wrapper = mountPage();
    await flushPromises();

    expect(api).not.toHaveBeenCalled();
    expect(wrapper.find('[data-part="linear-connection"]').exists()).toBe(false);
    wrapper.unmount();
  });
});
