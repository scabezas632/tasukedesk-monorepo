// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import type { ZendeskConnection, ZendeskImportRun, ZendeskImportSetup } from '@tasuke/sdk';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ref, watch } from 'vue';
import type { Ref } from 'vue';
import es from '../../../i18n/locales/es.json';
import { aConnection, aRun, aSetup, CATALOG, PRODUCT_ID, RUN_ID } from '../../test-support/zendesk';
import { toasts } from '../../utils/toasts';
import ZendeskImportPage from '../platform/import/zendesk.vue';

/**
 * «Importar desde Zendesk» outside Nuxt (ADR-0079): who sees it, the step it opens on from what the API keeps (§5), the polling of an active run, and what it asks of the BFF.
 * The calls are those of the BFF routes; the API stays the authority.
 */
interface Call {
  readonly url: string;
  readonly method: string;
  readonly body: unknown;
}
let calls: Call[];
let connection: ZendeskConnection | null;
let setup: ZendeskImportSetup | null;
let runs: Array<ZendeskImportRun | null>;
let failures: Record<string, Error>;
let platformAdmin: boolean;

const problem = (code: string, members: Record<string, string> = {}): Error => Object.assign(new Error(code), { data: { data: { code, ...members } } });
function answer(url: string, method: string, body: unknown): unknown {
  const failure = failures[`${method} ${url}`];
  if (failure !== undefined) throw failure;
  if (url === '/api/imports/zendesk/connection' && method === 'GET') return { connection };
  if (url === '/api/imports/zendesk/connection' && method === 'PUT') {
    connection = aConnection({ subdomain: (body as { subdomain: string }).subdomain });
    return connection;
  }
  if (url === '/api/imports/zendesk/setup' && method === 'GET') return { setup };
  if (url === '/api/imports/zendesk/runs/current') return { run: runs.length > 1 ? runs.shift() : runs[0] };
  if (url.startsWith('/api/imports/zendesk/runs?')) return { items: runs[0] === null || runs[0] === undefined ? [] : [runs[0]], nextCursor: null };
  if (url === '/api/imports/zendesk/runs' && method === 'POST') {
    runs = [aRun({ state: 'QUEUED', dryRun: (body as { dryRun: boolean }).dryRun })];
    return { run: runs[0], resumedFromRunId: null };
  }
  if (url.startsWith(`/api/imports/zendesk/runs/${RUN_ID}/items`)) return { items: [{ zendeskId: '41', number: 'ACM-1', outcome: 'imported', attachmentsSkipped: [] }], nextCursor: null };
  if (url === '/api/imports/zendesk/catalog') return CATALOG;
  if (url === '/api/imports/zendesk/targets') return { products: [{ id: PRODUCT_ID, name: 'Acme Desk', prefix: 'ACM', mailboxes: [{ address: 'support@acme.test' }], teams: [], statuses: [] }] };
  if (url === '/api/imports/zendesk/finish') {
    setup = aSetup({ finishedAt: '2026-10-24T09:00:00.000Z' });
    connection = null;
    return null;
  }
  throw new Error(`unexpected ${method} ${url}`);
}

beforeEach(() => {
  calls = [];
  connection = aConnection();
  setup = aSetup();
  runs = [null];
  failures = {};
  platformAdmin = true;
  toasts.value = [];
  const api = vi.fn((url: string, options: { method?: string; body?: unknown; query?: Record<string, unknown> } = {}) => {
    const method = options.method ?? 'GET';
    calls.push({ url, method, body: options.body });
    try {
      return Promise.resolve(answer(url, method, options.body));
    } catch (error) {
      return Promise.reject(error instanceof Error ? error : new Error(String(error)));
    }
  });
  Object.assign(globalThis, {
    useApi: () => api,
    useHead: () => undefined,
    useWorkspace: () => ({
      me: { status: ref('success'), error: ref(undefined), refresh: vi.fn(() => Promise.resolve()) },
      agent: ref({ platformAdmin, memberships: [] }),
    }),
    useAsyncData: (_key: string, handler: () => Promise<unknown>, options: { watch?: unknown[]; immediate?: boolean } = {}) => {
      const data = ref<unknown>(null);
      const error = ref<unknown>();
      const status = ref('idle');
      const refresh = async (): Promise<void> => {
        status.value = 'pending';
        try {
          data.value = await handler();
          error.value = undefined;
          status.value = 'success';
        } catch (failure) {
          error.value = failure;
          status.value = 'error';
        }
      };
      if (options.immediate !== false) void refresh();
      if (options.watch !== undefined) watch(options.watch as Ref[], () => void refresh());
      return { data, error, status, refresh, execute: refresh };
    },
  });
});
afterEach(() => {
  vi.useRealTimers();
  document.body.innerHTML = '';
});

const mountPage = () => mount(ZendeskImportPage, { attachTo: document.body, global: { stubs: { NuxtLink: { template: '<a><slot /></a>' } } } });
const asked = (url: string, method = 'GET'): number => calls.filter((call) => call.url === url && call.method === method).length;
const current = (wrapper: ReturnType<typeof mountPage>): string | undefined => wrapper.find('[aria-current="step"]').attributes('data-part');

describe('the «Importar desde Zendesk» page', () => {
  it('asks nothing of the API for an agent who does not administer the organization', async () => {
    platformAdmin = false;
    const wrapper = mountPage();
    await flushPromises();

    expect(calls).toEqual([]);
    expect(wrapper.text()).toContain(es.config.forbiddenPlatform.title);
    wrapper.unmount();
  });

  it('opens on the connection while Zendesk is not connected, and connects through the BFF', async () => {
    connection = null;
    setup = null;
    const wrapper = mountPage();
    await flushPromises();
    expect(current(wrapper)).toBe('step-connect');
    expect(wrapper.get('[data-part="step-map"]').attributes('disabled')).toBeDefined();

    await wrapper.get('[data-part="zendesk-subdomain"] input').setValue('acme');
    await wrapper.get('[data-part="zendesk-email"] input').setValue('admin@acme.test');
    await wrapper.get('[data-part="zendesk-token"] input').setValue('zd-secret');
    await wrapper.get('form').trigger('submit');
    await flushPromises();

    expect(calls.find((call) => call.method === 'PUT')).toEqual({ url: '/api/imports/zendesk/connection', method: 'PUT', body: { subdomain: 'acme', email: 'admin@acme.test', apiToken: 'zd-secret' } });
    expect(toasts.value.at(-1)).toMatchObject({ kind: 'success', message: es.zendeskImport.toast.connected });
    expect(current(wrapper)).toBe('step-map');
    wrapper.unmount();
  });

  it('says why Zendesk refused the credentials, by the reason of the problem', async () => {
    connection = null;
    setup = null;
    failures['PUT /api/imports/zendesk/connection'] = problem('ZENDESK_CONNECTION_REFUSED', { field: 'apiToken', reason: 'NOT_ADMIN' });
    const wrapper = mountPage();
    await flushPromises();

    await wrapper.get('[data-part="zendesk-subdomain"] input').setValue('acme');
    await wrapper.get('[data-part="zendesk-email"] input').setValue('admin@acme.test');
    await wrapper.get('[data-part="zendesk-token"] input').setValue('zd-secret');
    await wrapper.get('form').trigger('submit');
    await flushPromises();

    expect(toasts.value.at(-1)).toMatchObject({ kind: 'error', message: es.zendeskImport.errors.ZENDESK_CONNECTION_REFUSED.NOT_ADMIN });
    wrapper.unmount();
  });

  it('says a run is active on any other step as a plain fact, with the way to its progress', async () => {
    runs = [aRun({ state: 'RUNNING' })];
    const wrapper = mountPage();
    await flushPromises();
    expect(current(wrapper)).toBe('step-import');
    await wrapper.get('[data-part="step-connect"]').trigger('click');
    await flushPromises();
    const fact = wrapper.get('[data-part="zendesk-active-run"]');
    expect(fact.classes()).toContain('notice--fact');
    await fact.get('button').trigger('click');
    expect(current(wrapper)).toBe('step-import');
    wrapper.unmount();
  });

  it('resumes the active run on opening and polls it every few seconds until it is over (ADR-0079 §5)', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
    runs = [aRun({ state: 'RUNNING', counters: { ...aRun().counters, collected: 10 } }), aRun({ state: 'RUNNING', counters: { ...aRun().counters, collected: 25 } }), aRun({ state: 'COMPLETED', counters: { ...aRun().counters, collected: 30 } })];
    const wrapper = mountPage();
    await flushPromises();

    expect(current(wrapper)).toBe('step-import');
    expect(wrapper.get('[data-part="counter-collected"]').text()).toContain('10');
    await vi.advanceTimersByTimeAsync(3000);
    await flushPromises();
    expect(wrapper.get('[data-part="counter-collected"]').text()).toContain('25');
    await vi.advanceTimersByTimeAsync(3000);
    await flushPromises();
    expect(wrapper.get('[data-part="run-state"]').text()).toBe(es.zendeskImport.run.state.COMPLETED);

    const polls = asked('/api/imports/zendesk/runs/current');
    await vi.advanceTimersByTimeAsync(30_000);
    expect(asked('/api/imports/zendesk/runs/current')).toBe(polls);
    wrapper.unmount();
  });

  it('starts a preview without the closed tickets and follows it', async () => {
    const wrapper = mountPage();
    await flushPromises();
    expect(current(wrapper)).toBe('step-preview');

    await wrapper.get('[data-part="zendesk-start"]').trigger('click');
    await flushPromises();

    expect(calls.find((call) => call.method === 'POST' && call.url === '/api/imports/zendesk/runs')?.body).toEqual({ dryRun: true, includeClosed: false });
    expect(toasts.value.at(-1)).toMatchObject({ kind: 'success', message: es.zendeskImport.run.toast.started });
    expect(wrapper.get('[data-part="run-state"]').text()).toBe(es.zendeskImport.run.state.QUEUED);
    expect(wrapper.find('[data-part="zendesk-report"]').exists()).toBe(true);
    wrapper.unmount();
  });

  it('starts a preview from the creation date the administrator chose', async () => {
    const wrapper = mountPage();
    await flushPromises();

    await wrapper.get('[data-part="zendesk-created-since"] input').setValue('2025-06-01');
    await wrapper.get('[data-part="zendesk-start"]').trigger('click');
    await flushPromises();

    expect(calls.find((call) => call.method === 'POST' && call.url === '/api/imports/zendesk/runs')?.body).toEqual({ dryRun: true, includeClosed: false, createdSince: new Date(2025, 5, 1).toISOString() });
    wrapper.unmount();
  });

  it('says a run is already active, by its code', async () => {
    failures['POST /api/imports/zendesk/runs'] = problem('ZENDESK_IMPORT_RUN_ALREADY_ACTIVE');
    const wrapper = mountPage();
    await flushPromises();

    await wrapper.get('[data-part="zendesk-start"]').trigger('click');
    await flushPromises();

    expect(toasts.value.at(-1)).toMatchObject({ kind: 'error', message: es.zendeskImport.errors.ZENDESK_IMPORT_RUN_ALREADY_ACTIVE });
    wrapper.unmount();
  });

  it('loads the Zendesk catalog and the targets of the mapping (one read, no product read) only on the mapping step', async () => {
    const wrapper = mountPage();
    await flushPromises();
    expect(asked('/api/imports/zendesk/catalog')).toBe(0);

    await wrapper.get('[data-part="step-map"]').trigger('click');
    await flushPromises();

    expect(asked('/api/imports/zendesk/catalog')).toBe(1);
    expect(asked('/api/imports/zendesk/targets')).toBe(1);
    expect(asked('/api/platform/products')).toBe(0);
    expect(asked('/api/mailboxes')).toBe(0);
    expect(wrapper.find('[data-part="zendesk-mapping"]').exists()).toBe(true);
    wrapper.unmount();
  });

  it('has each step say its state in words, and the count of unmapped brands while the mapping is open', async () => {
    setup = null;
    const wrapper = mountPage();
    await flushPromises();
    await flushPromises();
    const word = (name: string): string => wrapper.get(`[data-part="step-${name}"] [data-part="step-status"]`).text();

    expect(current(wrapper)).toBe('step-map');
    expect(word('connect')).toBe(es.zendeskImport.stepStatus.done);
    expect(word('map')).toBe('2 marcas sin mapear');
    expect(word('preview')).toBe(es.zendeskImport.stepStatus.needsMapping);
    expect(word('import')).toBe(es.zendeskImport.stepStatus.needsMapping);
    expect(word('cutover')).toBe(es.zendeskImport.stepStatus.needsImport);
    expect(word('finish')).toBe(es.zendeskImport.stepStatus.available);
    wrapper.unmount();
  });

  it('keeps the finish within reach from the mapping (ADR-0079 §1)', async () => {
    setup = null;
    const wrapper = mountPage();
    await flushPromises();
    await flushPromises();
    expect(current(wrapper)).toBe('step-map');
    expect(wrapper.get('[data-part="step-finish"]').attributes('disabled')).toBeUndefined();

    await wrapper.get('[data-part="step-finish"]').trigger('click');
    await flushPromises();

    expect(current(wrapper)).toBe('step-finish');
    wrapper.unmount();
  });

  it('leaves the count of brands behind with the mapping step', async () => {
    const wrapper = mountPage();
    await flushPromises();
    await wrapper.get('[data-part="step-map"]').trigger('click');
    await flushPromises();
    await flushPromises();
    expect(wrapper.get('[data-part="step-map"] [data-part="step-status"]').text()).toBe('1 marca sin mapear');

    await wrapper.get('[data-part="step-preview"]').trigger('click');
    await flushPromises();

    expect(wrapper.get('[data-part="step-map"] [data-part="step-status"]').text()).toBe(es.zendeskImport.stepStatus.done);
    wrapper.unmount();
  });

  it('moves between steps from the select a phone has', async () => {
    const wrapper = mountPage();
    await flushPromises();

    await wrapper.get('[data-part="steps-select"] select').setValue('import');
    await flushPromises();

    expect(current(wrapper)).toBe('step-import');
    wrapper.unmount();
  });

  it('finishes the migration after the confirmation and shows its summary', async () => {
    runs = [aRun({ state: 'COMPLETED' })];
    const wrapper = mountPage();
    await flushPromises();

    await wrapper.get('[data-part="step-finish"]').trigger('click');
    await wrapper.get('[data-part="zendesk-finish"]').trigger('click');
    await wrapper.get('dialog [data-part="zendesk-confirm-finish"]').trigger('click');
    await flushPromises();

    expect(asked('/api/imports/zendesk/finish', 'POST')).toBe(1);
    expect(toasts.value.at(-1)).toMatchObject({ kind: 'success', message: es.zendeskImport.finish.toast });
    expect(wrapper.find('[data-part="zendesk-finished"]').exists()).toBe(true);
    wrapper.unmount();
  });

  it('shows the read failure of the import with a retry', async () => {
    failures['GET /api/imports/zendesk/setup'] = problem('API_UNREACHABLE');
    const wrapper = mountPage();
    await flushPromises();

    expect(wrapper.text()).toContain(es.errors.API_UNREACHABLE);
    wrapper.unmount();
  });

  // P5 review: the page recovers once the read of the run answers again (the page's retry; the watcher also retries by itself).
  it('recovers from a failed read of the run when asked to retry', async () => {
    failures['GET /api/imports/zendesk/runs/current'] = problem('API_UNREACHABLE');
    const wrapper = mountPage();
    await flushPromises();
    expect(wrapper.text()).toContain(es.errors.API_UNREACHABLE);

    delete failures['GET /api/imports/zendesk/runs/current'];
    await wrapper.findAll('button').find((button) => button.text() === es.common.retry)?.trigger('click');
    await flushPromises();

    expect(wrapper.text()).not.toContain(es.errors.API_UNREACHABLE);
    expect(current(wrapper)).toBe('step-preview');
    wrapper.unmount();
  });

  // P5 review: reading the report again after a failure keeps the outcome and reason it was filtered by.
  it('keeps the filters of the report when it is read again after a failure', async () => {
    runs = [aRun({ state: 'COMPLETED', dryRun: true })];
    const wrapper = mountPage();
    await flushPromises();
    const filtered = `/api/imports/zendesk/runs/${RUN_ID}/items?limit=25&outcome=imported&reason=no_requester`;
    failures[`GET ${filtered}`] = problem('API_UNREACHABLE');

    await wrapper.get('[data-part="report-outcome"] select').setValue('imported');
    await wrapper.get('[data-part="report-reason"] input').setValue('no_requester');
    await wrapper.get('[data-part="zendesk-report"] form').trigger('submit');
    await flushPromises();
    expect(wrapper.find('[data-part="report-retry"]').exists()).toBe(true);

    delete failures[`GET ${filtered}`];
    await wrapper.get('[data-part="report-retry"]').trigger('click');
    await flushPromises();

    expect(asked(filtered)).toBe(2);
    expect(calls.at(-1)?.url).toBe(filtered);
    wrapper.unmount();
  });
});
