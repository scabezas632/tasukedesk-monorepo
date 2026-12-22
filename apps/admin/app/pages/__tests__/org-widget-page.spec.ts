// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import type { VueWrapper } from '@vue/test-utils';
import type { OrganizationWidgetAppearance } from '@tasuke/sdk';
import { resolveWidgetAppearance } from '@tasuke/sdk';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Mock } from 'vitest';
import { ref } from 'vue';
import type { Ref } from 'vue';
import { i18n } from '../../test-support/setup';
import { toasts } from '../../utils/toasts';
import OrganizationWidgetPage from '../platform/widget-appearance.vue';

/**
 * Organización › Productos › «Apariencia del widget» outside Nuxt (ADR-0107 §22, ADR-0119): the organization's own options over the Tasuke defaults, the save, the
 * warning that lists the inheriting products below the recommended contrast, and the logos. It is the product «Widget» page's panel, read through the organization's view.
 */
const ROUTE = '/api/installation/widget-appearance';
const t = (key: string, values: Record<string, unknown> = {}): string => i18n.global.t(key, values);

function viewOf(
  options: OrganizationWidgetAppearance['options'],
  warnings: Partial<Pick<OrganizationWidgetAppearance, 'contrastWarnings' | 'productContrastWarnings'>> = {},
): OrganizationWidgetAppearance {
  return { options, brand: {}, resolved: resolveWidgetAppearance({ product: options, organization: {} }), contrastWarnings: [], productContrastWarnings: [], ...warnings };
}

const INITIAL = viewOf({ radius: 6, logo: { light: 'org-light' } });
let view: OrganizationWidgetAppearance;
let api: ReturnType<typeof vi.fn>;
let answer: (url: string, options: { method?: string; body?: unknown }) => unknown;
let agent: { platformAdmin: boolean; memberships: { productId: string; role: string }[] };
let refreshWorkspace: Mock<() => Promise<unknown>>;
/** The workspace read's error, as `useWorkspace().me` holds it: a test sets and clears it as another read of the workspace would. */
let workspaceError: Ref<unknown>;
/** The workspace read's status, as `useWorkspace().me` holds it: a test runs another read of the workspace by taking it through `pending`. */
let workspaceStatus: Ref<string>;

beforeEach(() => {
  view = INITIAL;
  toasts.value = [];
  answer = () => undefined;
  agent = { platformAdmin: true, memberships: [] };
  refreshWorkspace = vi.fn(() => Promise.resolve());
  workspaceError = ref<unknown>();
  workspaceStatus = ref('success');
  api = vi.fn((url: string, options: { method?: string; body?: unknown } = {}) => {
    const answered = answer(url, options);
    if (answered instanceof Error) return Promise.reject(answered);
    if (answered !== undefined) return Promise.resolve(answered);
    if (url === ROUTE && options.method === undefined) return Promise.resolve(view);
    return Promise.reject(new Error(`unexpected ${options.method ?? 'GET'} ${url}`));
  });
  Object.assign(globalThis, {
    useApi: () => api,
    useHead: () => undefined,
    useWorkspace: () => ({
      me: { status: workspaceStatus, error: workspaceError, refresh: refreshWorkspace },
      agent: ref(agent),
      selfHosted: ref(false),
      organizationPending: ref(false),
    }),
    useAsyncData: (_key: unknown, handler: () => Promise<unknown>) => {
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
      return { data, error, refresh };
    },
  });
});
afterEach(() => {
  document.body.innerHTML = '';
});

const NuxtLink = { props: ['to'], template: '<a :href="to"><slot /></a>' };
const problem = (status: number, data: Record<string, unknown>): Error => Object.assign(new Error('refused'), { statusCode: status, data });
const mountPage = async (): Promise<VueWrapper> => {
  const wrapper = mount(OrganizationWidgetPage, { attachTo: document.body, global: { stubs: { NuxtLink } } });
  await flushPromises();
  return wrapper;
};
const option = (wrapper: VueWrapper, key: string) => wrapper.get(`[data-option="${key}"]`);
const saveButton = (): HTMLButtonElement => {
  const button = [...document.querySelectorAll<HTMLButtonElement>('[data-part="actions"] button')].find((candidate) => candidate.textContent?.includes(t('config.widget.save')));
  if (button === undefined) throw new Error('no save button');
  return button;
};
const findRetryButton = (): HTMLButtonElement | undefined => [...document.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent?.trim() === t('common.retry'));
/** «Reintentar», which must be on screen: a test that clicks it never passes because it is missing. */
const retryButton = (): HTMLButtonElement => {
  const button = findRetryButton();
  if (button === undefined) throw new Error('no retry button');
  return button;
};
/** Another read of the workspace that answers, as Nuxt runs it: through `pending` to `success`, its error cleared. */
const workspaceAnswers = async (): Promise<void> => {
  workspaceStatus.value = 'pending';
  await flushPromises();
  workspaceError.value = undefined;
  workspaceStatus.value = 'success';
  await flushPromises();
};
const getCalls = () => api.mock.calls.filter(([url, options]) => url === ROUTE && (options as { method?: string } | undefined)?.method === undefined);
const putCalls = () => api.mock.calls.filter(([url, options]) => url === ROUTE && (options as { method?: string } | undefined)?.method === 'PUT');

describe('the «Apariencia del widget» page of the organization', () => {
  it('shows its title, what it is for, the four cards and a preview with a generic product name', async () => {
    view = viewOf({ radius: 6 }); // with no logo the header shows the name
    const wrapper = await mountPage();
    expect(wrapper.get('h1').text()).toBe(t('config.orgWidget.title'));
    expect(wrapper.text()).toContain(t('config.orgWidget.description'));
    for (const card of ['brand', 'colors', 'shape', 'mode']) expect(wrapper.find(`[data-card="${card}"]`).exists()).toBe(true);
    expect(wrapper.get('[data-part="widget-preview"]').text()).toContain(t('config.orgWidget.previewName'));
    expect(api).toHaveBeenCalledWith(ROUTE);
    wrapper.unmount();
  });

  it('says an option it leaves out is the Tasuke value, never the organization\'s, and shows its own as customized', async () => {
    const wrapper = await mountPage();
    const accent = option(wrapper, 'colors.light.accent');
    expect(accent.attributes('data-state')).toBe('inherited');
    expect(accent.text()).toContain(t('config.widget.inherit.default'));
    expect(wrapper.text()).not.toContain(t('config.widget.inherit.organization'));
    expect(option(wrapper, 'radius').attributes('data-state')).toBe('custom');
    wrapper.unmount();
  });

  it('offers a custom option the Tasuke value back, not inheriting, since nothing sits above the organization', async () => {
    const wrapper = await mountPage();
    const action = option(wrapper, 'radius').get('[data-part="inherit"]');
    expect(action.text()).toBe(t('config.widget.inherit.useDefault'));
    expect(action.attributes('aria-label')).toBe(t('config.widget.inherit.useDefaultOf', { label: t('config.widget.shape.radius') }));
    expect(option(wrapper, 'radius').text()).not.toContain(t('config.widget.inherit.reset'));
    await action.trigger('click');
    expect(option(wrapper, 'radius').text()).toContain(t('config.widget.inherit.default'));
    wrapper.unmount();
  });

  it('saves its own options and reads the new view, which then has nothing unsaved', async () => {
    const saved = viewOf({ radius: 6, logo: { light: 'org-light' }, colors: { dark: { accent: '#c4b5fd' } } });
    answer = (url, options) => (url === ROUTE && options.method === 'PUT' ? saved : undefined);
    const wrapper = await mountPage();
    await wrapper.get('[data-part="color-tabs"] [role="tab"]:last-child').trigger('click');
    await option(wrapper, 'colors.dark.accent').get('[data-part="customize"]').trigger('click');
    await option(wrapper, 'colors.dark.accent').get('input[data-part="color-text"]').setValue('#C4B5FD');
    saveButton().click();
    await flushPromises();

    expect(putCalls()).toHaveLength(1);
    expect((putCalls()[0]?.[1] as { body?: unknown }).body).toEqual({ radius: 6, colors: { dark: { accent: '#c4b5fd' } } });
    expect(toasts.value.map((toast) => toast.message)).toContain(t('config.widget.saved'));
    expect(saveButton().disabled).toBe(true);
    wrapper.unmount();
  });

  it('saves a change that leaves inheriting products below the recommended contrast, and lists each by name with its pairs and a link to its Widget page (ADR-0119)', async () => {
    const productContrastWarnings = [
      { productId: 'p-1', productName: 'Billing', contrastWarnings: [{ theme: 'dark', pair: 'accent/surface', ratio: 3.68, required: 4.5, field: 'colors.dark.accent', suggestion: '#a5b0e6' }] },
      {
        productId: 'p 2',
        productName: 'Onboarding',
        contrastWarnings: [
          { theme: 'light', pair: 'ink/surface', ratio: 2, required: 4.5, field: 'colors.light.ink', suggestion: '#595959' },
          { theme: 'light', pair: 'ink/customerTint', ratio: 3.1, required: 4.5, field: 'colors.light.ink', suggestion: '#303030' },
        ],
      },
    ] as const;
    const saved = viewOf({ radius: 8, logo: { light: 'org-light' } }, { productContrastWarnings: productContrastWarnings.map((entry) => ({ ...entry, contrastWarnings: [...entry.contrastWarnings] })) });
    answer = (url, options) => (url === ROUTE && options.method === 'PUT' ? saved : undefined);
    const wrapper = await mountPage();
    expect(wrapper.find('[data-part="product-warnings"]').exists()).toBe(false);
    await option(wrapper, 'radius').get('input').setValue('8');
    saveButton().click();
    await flushPromises();

    expect(putCalls()).toHaveLength(1);
    expect(toasts.value.map((toast) => toast.message)).toContain(t('config.widget.saved'));
    expect(saveButton().disabled).toBe(true);
    expect(wrapper.find('[data-part="widget-refusal"]').exists()).toBe(false);
    const notice = wrapper.get('[data-part="product-warnings"]');
    expect(notice.classes()).toContain('notice--warning');
    expect(notice.text()).toContain(t('config.orgWidget.productWarnings.text'));
    const rows = notice.findAll('[data-part="product-warning"]');
    expect(rows).toHaveLength(2);
    expect(rows[0]?.get('a').text()).toBe('Billing');
    expect(rows[0]?.get('a').attributes('href')).toBe('/product/widget?product=p-1');
    expect(rows[0]?.text()).toContain(t('config.orgWidget.productWarnings.pair', { pair: t('config.widget.colors.pair.accent/surface'), theme: t('config.widget.colors.dark').toLowerCase() }));
    expect(rows[1]?.get('a').attributes('href')).toBe('/product/widget?product=p%202');
    expect(rows[1]?.text()).toContain(t('config.widget.colors.pair.ink/surface'));
    expect(rows[1]?.text()).toContain(t('config.widget.colors.pair.ink/customerTint'));
    wrapper.unmount();
  });

  it('lists the inheriting products below the recommended contrast as soon as the page loads', async () => {
    view = viewOf({ radius: 6 }, { productContrastWarnings: [{ productId: 'p-1', productName: 'Billing', contrastWarnings: [{ theme: 'dark', pair: 'accent/surface', ratio: 3.68, required: 4.5, field: 'colors.dark.accent', suggestion: '#a5b0e6' }] }] });
    const wrapper = await mountPage();
    expect(wrapper.get('[data-part="product-warnings"]').findAll('[data-part="product-warning"]')).toHaveLength(1);
    wrapper.unmount();
  });

  it('puts its own contrast warning beside the colour, as the product page does, and lists no product for it', async () => {
    const contrastWarnings = [{ theme: 'light', pair: 'accent/surface', ratio: 1.1, required: 4.5, field: 'colors.light.accent', suggestion: '#1e3a8a' }] as const;
    const saved = viewOf({ radius: 6, logo: { light: 'org-light' }, colors: { light: { accent: '#f4f4f4' } } }, { contrastWarnings: [...contrastWarnings] });
    answer = (url, options) => (url === ROUTE && options.method === 'PUT' ? saved : undefined);
    const wrapper = await mountPage();
    await option(wrapper, 'colors.light.accent').get('[data-part="customize"]').trigger('click');
    await option(wrapper, 'colors.light.accent').get('input[data-part="color-text"]').setValue('#f4f4f4');
    saveButton().click();
    await flushPromises();

    expect(wrapper.find('[data-part="product-warnings"]').exists()).toBe(false);
    expect(option(wrapper, 'colors.light.accent').get('[data-part="state"]').attributes('data-state')).toBe('warn');
    expect(option(wrapper, 'colors.light.accent').text()).toContain(t('config.widget.colors.pair.accent/surface'));
    expect(option(wrapper, 'colors.light.accent').find('[data-part="suggest"]').exists()).toBe(true);
    wrapper.unmount();
  });

  it('uploads and removes the organization\'s logos through its own routes, and shows them', async () => {
    const uploaded = viewOf({ radius: 6, logo: { light: 'org-light', dark: 'org-dark' } });
    const removed = viewOf({ radius: 6, logo: { dark: 'org-dark' } });
    answer = (url, options) => {
      if (url === `${ROUTE}/logos/dark` && options.method === 'PUT') return uploaded;
      if (url === `${ROUTE}/logos/light` && options.method === 'DELETE') return removed;
      return undefined;
    };
    const wrapper = await mountPage();
    expect(wrapper.get('[data-logo="light"] img').attributes('src')).toBe(`${ROUTE}/logos/light?v=org-light`);
    const input = wrapper.get<HTMLInputElement>('[data-logo="dark"] input[type="file"]');
    Object.defineProperty(input.element, 'files', { value: [new File([new Uint8Array([1, 2, 3])], 'logo.png', { type: 'image/png' })] });
    await input.trigger('change');
    await flushPromises();
    const call = api.mock.calls.find(([url]) => url === `${ROUTE}/logos/dark`);
    expect((call?.[1] as { body?: unknown } | undefined)?.body).toBeInstanceOf(FormData);
    expect(wrapper.get('[data-logo="dark"] img').attributes('src')).toBe(`${ROUTE}/logos/dark?v=org-dark`);

    await wrapper.get('[data-logo="light"] [data-part="logo-remove"]').trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-logo="light"] img').exists()).toBe(false);
    wrapper.unmount();
  });

  it('is refused to an agent who does not administer the organization, without asking the API', async () => {
    agent = { platformAdmin: false, memberships: [{ productId: 'p-1', role: 'PRODUCT_ADMIN' }] };
    const wrapper = await mountPage();
    expect(wrapper.find('[data-card="brand"]').exists()).toBe(false);
    expect(api).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('retries both reads after a failure, and shows the panel once they answer', async () => {
    let fail = true;
    answer = (url, options) => (url === ROUTE && options.method === undefined && fail ? problem(503, { code: 'UPSTREAM_UNAVAILABLE' }) : undefined);
    const wrapper = await mountPage();
    expect(wrapper.find('[data-card="colors"]').exists()).toBe(false);
    fail = false;
    retryButton().click();
    await flushPromises();
    expect(refreshWorkspace).toHaveBeenCalledTimes(1);
    expect(wrapper.find('[data-card="colors"]').exists()).toBe(true);
    wrapper.unmount();
  });

  it('still reads the view again when the workspace retry fails, and keeps showing the error instead of an unhandled rejection', async () => {
    let fail = true;
    answer = (url, options) => (url === ROUTE && options.method === undefined && fail ? problem(503, { code: 'UPSTREAM_UNAVAILABLE' }) : undefined);
    const wrapper = await mountPage();
    fail = false;
    refreshWorkspace.mockReturnValueOnce(Promise.reject(new Error('offline')));
    retryButton().click();
    await flushPromises();
    expect(getCalls()).toHaveLength(2);
    expect(wrapper.find('[data-card="colors"]').exists()).toBe(false);
    expect(findRetryButton()).toBeDefined();

    retryButton().click(); // a later retry that answers clears it
    await flushPromises();
    expect(wrapper.find('[data-card="colors"]').exists()).toBe(true);
    wrapper.unmount();
  });
  it('keeps only the latest retry: an earlier one that fails late never brings the error back', async () => {
    let fail = true;
    answer = (url, options) => (url === ROUTE && options.method === undefined && fail ? problem(503, { code: 'UPSTREAM_UNAVAILABLE' }) : undefined);
    const wrapper = await mountPage();
    fail = false;
    let rejectFirst: (reason: unknown) => void = () => undefined;
    refreshWorkspace.mockReturnValueOnce(new Promise((_resolve, reject) => (rejectFirst = reject)));
    const button = retryButton();
    button.click(); // the first retry waits on the workspace
    button.click(); // the second answers first
    await flushPromises();
    expect(wrapper.find('[data-card="colors"]').exists()).toBe(true);

    rejectFirst(new Error('offline'));
    await flushPromises();
    expect(wrapper.find('[data-card="colors"]').exists()).toBe(true);
    expect(findRetryButton()).toBeUndefined();
    wrapper.unmount();
  });

  it('drops a failed retry once the workspace answers by another read', async () => {
    workspaceError.value = problem(503, { code: 'UPSTREAM_UNAVAILABLE' });
    const wrapper = await mountPage();
    refreshWorkspace.mockReturnValueOnce(Promise.reject(new Error('offline')));
    retryButton().click();
    await flushPromises();
    expect(findRetryButton()).toBeDefined();

    await workspaceAnswers();
    expect(wrapper.find('[data-card="colors"]').exists()).toBe(true);
    expect(findRetryButton()).toBeUndefined();
    wrapper.unmount();
  });

  it('drops a failed retry once the workspace answers by another read, while the workspace never had an error', async () => {
    let fail = true;
    answer = (url, options) => (url === ROUTE && options.method === undefined && fail ? problem(503, { code: 'UPSTREAM_UNAVAILABLE' }) : undefined);
    const wrapper = await mountPage(); // the view failed; the workspace answered
    fail = false;
    refreshWorkspace.mockReturnValueOnce(Promise.reject(new Error('offline')));
    retryButton().click();
    await flushPromises();
    expect(workspaceError.value).toBeUndefined();
    expect(wrapper.find('[data-card="colors"]').exists()).toBe(false);

    await workspaceAnswers();
    expect(wrapper.find('[data-card="colors"]').exists()).toBe(true);
    expect(findRetryButton()).toBeUndefined();
    wrapper.unmount();
  });

  it('shows the view failure of a retry whose own workspace read answered', async () => {
    answer = (url, options) => (url === ROUTE && options.method === undefined ? problem(503, { code: 'UPSTREAM_UNAVAILABLE' }) : undefined);
    const wrapper = await mountPage();
    refreshWorkspace.mockImplementationOnce(() => {
      workspaceStatus.value = 'pending';
      workspaceStatus.value = 'success';
      return Promise.resolve();
    });
    retryButton().click();
    await flushPromises();
    expect(wrapper.find('[data-card="colors"]').exists()).toBe(false);
    expect(findRetryButton()).toBeDefined();
    wrapper.unmount();
  });

  it('keeps the failure of a retry whose own workspace read went through success and then rejected', async () => {
    const wrapper = await mountPage();
    workspaceError.value = problem(503, { code: 'UPSTREAM_UNAVAILABLE' });
    await flushPromises();
    refreshWorkspace.mockImplementationOnce(() => {
      workspaceStatus.value = 'pending';
      workspaceStatus.value = 'success';
      workspaceError.value = undefined;
      return Promise.reject(new Error('offline'));
    });
    retryButton().click();
    await flushPromises();
    expect(wrapper.find('[data-card="colors"]').exists()).toBe(false);
    expect(findRetryButton()).toBeDefined();
    wrapper.unmount();
  });
});
