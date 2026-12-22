// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import type { VueWrapper } from '@vue/test-utils';
import type { ProductWidgetAppearance } from '@tasuke/sdk';
import { resolveWidgetAppearance } from '@tasuke/sdk';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Mock } from 'vitest';
import { ref } from 'vue';
import type { Ref } from 'vue';
import { i18n } from '../../test-support/setup';
import { toasts } from '../../utils/toasts';
import WidgetPage from '../product/widget.vue';

/** The product «Widget» page outside Nuxt (ADR-0107 §17, §20–§22, ADR-0119): the options and their inheritance, the save, its contrast warnings and refusals, the logos. */
const PRODUCT = 'p1';
const ROUTE = `/api/products/${PRODUCT}/widget-appearance`;
const t = (key: string, values: Record<string, unknown> = {}): string => i18n.global.t(key, values);

function viewOf(
  options: ProductWidgetAppearance['options'],
  organization: ProductWidgetAppearance['organization'] = {},
  contrastWarnings: ProductWidgetAppearance['contrastWarnings'] = [],
): ProductWidgetAppearance {
  return { options, organization, brand: {}, organizationBrand: {}, resolved: resolveWidgetAppearance({ product: options, organization }), contrastWarnings };
}

const INITIAL = viewOf({ radius: 4, logo: { light: 'own-light' } }, { colors: { light: { accent: '#0f766e' } } });
let view: ProductWidgetAppearance;
let api: ReturnType<typeof vi.fn>;
let answer: (url: string, options: { method?: string; body?: unknown }) => unknown;
let retry: Mock<() => Promise<unknown>>;
let baseState: Ref<string>;
/** The statuses of the workspace reads, as `useWorkspace()` holds them: a test runs another read of the workspace by taking one through `pending`. */
let meStatus: Ref<string>;
let productsStatus: Ref<string>;
/** The read of the view, as the page's `useAsyncData` holds it: a test refreshes it to answer a new view for the same product. */
let read: { refresh: () => Promise<void> } | undefined;

beforeEach(() => {
  view = INITIAL;
  toasts.value = [];
  answer = () => undefined;
  retry = vi.fn(() => Promise.resolve());
  baseState = ref('ready');
  meStatus = ref('success');
  productsStatus = ref('success');
  read = undefined;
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
    useWorkspace: () => ({ me: { status: meStatus }, products: { status: productsStatus } }),
    useConfigScreen: () => ({ productId: ref(PRODUCT), productName: ref('Billing'), state: baseState, code: ref(undefined), retry }),
    useAsyncData: (_key: unknown, handler: () => Promise<unknown>) => {
      const data = ref<unknown>(null);
      const error = ref<unknown>();
      // As Nuxt's: a refresh that answers clears the error, one that fails keeps the data it had and never rejects.
      const refresh = async (): Promise<void> => {
        try {
          data.value = await handler();
          error.value = undefined;
        } catch (failure) {
          error.value = failure;
        }
      };
      void refresh();
      read = { refresh };
      return { data, error, refresh };
    },
  });
});
afterEach(() => {
  document.body.innerHTML = '';
});

const problem = (status: number, data: Record<string, unknown>): Error => Object.assign(new Error('refused'), { statusCode: status, data });
const mountPage = async (): Promise<VueWrapper> => {
  const wrapper = mount(WidgetPage, { attachTo: document.body });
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
/** A read of the workspace that answers, as Nuxt runs it: through `pending` to `success`. */
const readAnswers = async (status: Ref<string>): Promise<void> => {
  status.value = 'pending';
  await flushPromises();
  status.value = 'success';
  await flushPromises();
};
/** Another read of the agent that answers. */
const workspaceAnswers = (): Promise<void> => readAnswers(meStatus);
/** A read that answers inside a retry, before the retry itself settles. */
const readAnswersAtOnce = (status: Ref<string>): void => {
  status.value = 'pending';
  status.value = 'success';
};
const putCalls = () => api.mock.calls.filter(([url, options]) => url === ROUTE && (options as { method?: string } | undefined)?.method === 'PUT');

describe('the «Widget» page of a product', () => {
  it('shows the four cards with their state, and the preview', async () => {
    const wrapper = await mountPage();
    expect(wrapper.get('h1').text()).toBe(t('config.widget.title'));
    expect(wrapper.text()).toContain(t('config.widget.description'));
    for (const card of ['brand', 'colors', 'shape', 'mode']) expect(wrapper.find(`[data-card="${card}"]`).exists()).toBe(true);
    expect(wrapper.get('[data-card="shape"] [data-part="state-tag"]').attributes('data-state')).toBe('configured');
    expect(wrapper.find('[data-card="mode"] [data-part="state-tag"]').exists()).toBe(false); // it inherits everything
    expect(wrapper.find('[data-part="widget-preview"]').exists()).toBe(true);
    expect(wrapper.text()).toContain(t('config.widget.brand.logoHint'));
    wrapper.unmount();
  });

  it('says where an inherited option comes from, with its value, and offers to customize it', async () => {
    const wrapper = await mountPage();
    const accent = option(wrapper, 'colors.light.accent');
    expect(accent.text()).toContain(t('config.widget.inherit.organization'));
    expect(accent.text()).toContain('#0f766e');
    expect(accent.find('input[data-part="color-text"]').exists()).toBe(false);
    expect(option(wrapper, 'colors.light.ink').text()).toContain(t('config.widget.inherit.default'));
    expect(option(wrapper, 'radius').get('[data-part="inherit"]').text()).toBe(t('config.widget.inherit.reset'));
    expect(option(wrapper, 'radius').get('[data-part="inherit"]').attributes('aria-label')).toBe(t('config.widget.inherit.resetOf', { label: t('config.widget.shape.radius') }));
    expect(option(wrapper, 'radius').text()).not.toContain(t('config.widget.inherit.useDefault'));
    wrapper.unmount();
  });

  it('customizes an option at the value it shows, and inherits it back', async () => {
    const wrapper = await mountPage();
    await option(wrapper, 'colors.light.accent').get('[data-part="customize"]').trigger('click');
    const field = option(wrapper, 'colors.light.accent').get<HTMLInputElement>('input[data-part="color-text"]');
    expect(field.element.value).toBe('#0f766e');
    expect(saveButton().disabled).toBe(false); // the product now keeps the value as its own, apart from the organization's

    await option(wrapper, 'radius').get('[data-part="inherit"]').trigger('click');
    expect(option(wrapper, 'radius').text()).toContain(t('config.widget.inherit.default'));
    expect(saveButton().disabled).toBe(false);
    expect(wrapper.text()).toContain(t('config.widget.unsaved'));
    wrapper.unmount();
  });

  it('keeps the save disabled while nothing changed, and saves the product options, then says so', async () => {
    const saved = viewOf({ radius: 4, logo: { light: 'own-light' }, colors: { light: { accent: '#111111' } } }, INITIAL.organization);
    answer = (url, options) => (url === ROUTE && options.method === 'PUT' ? saved : undefined);
    const wrapper = await mountPage();
    expect(saveButton().disabled).toBe(true);

    await option(wrapper, 'colors.light.accent').get('[data-part="customize"]').trigger('click');
    await option(wrapper, 'colors.light.accent').get('input[data-part="color-text"]').setValue('#111111');
    saveButton().click();
    await flushPromises();

    expect(putCalls()).toHaveLength(1);
    expect(putCalls()[0]?.[1]).toMatchObject({ method: 'PUT', body: { radius: 4, colors: { light: { accent: '#111111' } } } });
    expect(toasts.value.map((toast) => toast.message)).toContain(t('config.widget.saved'));
    expect(saveButton().disabled).toBe(true);
    expect(wrapper.text()).not.toContain(t('config.widget.unsaved'));
    wrapper.unmount();
  });

  it('never sends a colour or a radius it cannot save, and says which', async () => {
    const wrapper = await mountPage();
    await option(wrapper, 'radius').get('input').setValue('30');
    saveButton().click();
    await flushPromises();
    expect(putCalls()).toHaveLength(0);
    expect(option(wrapper, 'radius').text()).toContain(t('config.widget.shape.radiusInvalid'));
    wrapper.unmount();
  });

  it('saves a colour below the recommended contrast, then shows the warning beside it, with the suggestion and the re-check note after applying it (ADR-0119)', async () => {
    const warnings = [{ theme: 'dark', pair: 'accent/surface', ratio: 1.6, required: 4.5, field: 'colors.dark.accent', suggestion: '#8d95a8' }] as const;
    const saved = viewOf({ radius: 6, logo: { light: 'own-light' } }, INITIAL.organization, [...warnings]);
    answer = (url, options) => (url === ROUTE && options.method === 'PUT' ? saved : undefined);
    const wrapper = await mountPage();
    await option(wrapper, 'radius').get('input').setValue('6');
    saveButton().click();
    await flushPromises();

    expect(putCalls()).toHaveLength(1);
    expect(toasts.value.map((toast) => toast.message)).toContain(t('config.widget.saved'));
    expect(saveButton().disabled).toBe(true);
    expect(wrapper.find('[data-part="widget-refusal"]').exists()).toBe(false);
    expect(wrapper.get('[data-part="widget-contrast-warnings"]').text()).toContain(t('config.widget.colors.warnings'));
    const accent = option(wrapper, 'colors.dark.accent'); // the tab of the warned theme opens
    expect(accent.get('[data-part="contrast-warning"]').text()).toContain('1,6:1');
    expect(accent.text()).toContain(t('config.widget.colors.pair.accent/surface'));
    await accent.get('[data-part="suggest"]').trigger('click');
    expect(option(wrapper, 'colors.dark.accent').get<HTMLInputElement>('input[data-part="color-text"]').element.value).toBe('#8d95a8');
    expect(option(wrapper, 'colors.dark.accent').get('[data-part="state"]').text()).toBe(t('config.widget.colors.pending'));
    expect(wrapper.find('[data-part="widget-recheck"]').text()).toBe(t('config.widget.colors.recheck'));
    wrapper.unmount();
  });

  it('shows the warnings of a saved low-contrast colour as soon as the page loads', async () => {
    view = viewOf({ radius: 4, colors: { light: { edge: '#f4f4f4' } } }, INITIAL.organization, [{ theme: 'light', pair: 'edge/surface', ratio: 1.1, required: 3, field: 'colors.light.edge', suggestion: '#8d95a8' }]);
    const wrapper = await mountPage();
    const edge = option(wrapper, 'colors.light.edge');
    expect(edge.get('[data-part="state"]').attributes('data-state')).toBe('warn');
    expect(edge.get('[data-part="state"]').text()).toContain(t('config.widget.colors.pair.edge/surface'));
    expect(edge.get('[data-part="suggest"]').text()).toBe(t('common.colorField.suggest', { value: '#8d95a8' }));
    expect(saveButton().disabled).toBe(true);
    wrapper.unmount();
  });

  it('still says a warning it cannot place on a field, in the warning notice', async () => {
    view = viewOf({ radius: 4 }, INITIAL.organization, [{ theme: 'light', pair: 'ink/statusTint', ratio: 2, required: 4.5, field: 'colors.light.unknownRole', suggestion: '#000000' }]);
    const wrapper = await mountPage();
    expect(wrapper.get('[data-part="widget-contrast-warnings"]').text()).toContain(t('config.widget.colors.warnings'));
    expect(wrapper.find('[data-part="contrast-warning"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('says a refusal it cannot place on a field in a notice', async () => {
    answer = (url, options) => (url === ROUTE && options.method === 'PUT' ? problem(422, { code: 'VALIDATION_FAILED', errors: [{ pointer: '#/logo', detail: 'x' }] }) : undefined);
    const wrapper = await mountPage();
    await option(wrapper, 'radius').get('input').setValue('6');
    saveButton().click();
    await flushPromises();
    expect(wrapper.get('[data-part="widget-refusal"]').text()).toContain(t('errors.VALIDATION_FAILED'));
    wrapper.unmount();
  });

  it('turns Tasu off through its switch once customized', async () => {
    const wrapper = await mountPage();
    await option(wrapper, 'tasu').get('[data-part="customize"]').trigger('click');
    const toggle = option(wrapper, 'tasu').get('[role="switch"]');
    expect(toggle.attributes('aria-checked')).toBe('true');
    await toggle.trigger('click');
    expect(option(wrapper, 'tasu').get('[role="switch"]').attributes('aria-checked')).toBe('false');
    expect(saveButton().disabled).toBe(false);
    wrapper.unmount();
  });

  it('uploads a dark logo, keeps the unsaved options, and shows the new logo', async () => {
    const uploaded = viewOf({ radius: 4, logo: { light: 'own-light', dark: 'own-dark' } }, INITIAL.organization);
    answer = (url, options) => (url === `${ROUTE}/logos/dark` && options.method === 'PUT' ? uploaded : undefined);
    const wrapper = await mountPage();
    await option(wrapper, 'radius').get('input').setValue('8');
    const input = wrapper.get<HTMLInputElement>('[data-logo="dark"] input[type="file"]');
    Object.defineProperty(input.element, 'files', { value: [new File([new Uint8Array([1, 2, 3])], 'logo.png', { type: 'image/png' })] });
    await input.trigger('change');
    await flushPromises();

    const call = api.mock.calls.find(([url]) => url === `${ROUTE}/logos/dark`);
    expect((call?.[1] as { body?: unknown } | undefined)?.body).toBeInstanceOf(FormData);
    expect(wrapper.get('[data-logo="dark"] img').attributes('src')).toBe(`${ROUTE}/logos/dark?v=own-dark`);
    expect(option(wrapper, 'radius').get<HTMLInputElement>('input').element.value).toBe('8');
    wrapper.unmount();
  });

  it('removes the own light logo, and says a refused upload beside the logo', async () => {
    const removed = viewOf({ radius: 4 }, INITIAL.organization);
    answer = (url, options) => {
      if (url === `${ROUTE}/logos/light` && options.method === 'DELETE') return removed;
      if (url === `${ROUTE}/logos/light` && options.method === 'PUT') return problem(415, { code: 'UNSUPPORTED_WIDGET_LOGO_TYPE' });
      return undefined;
    };
    const wrapper = await mountPage();
    const input = wrapper.get<HTMLInputElement>('[data-logo="light"] input[type="file"]');
    Object.defineProperty(input.element, 'files', { value: [new File([new Uint8Array([1])], 'logo.svg', { type: 'image/svg+xml' })] });
    await input.trigger('change');
    await flushPromises();
    expect(wrapper.get('[data-logo="light"] [data-part="logo-error"]').text()).toBe(t('errors.UNSUPPORTED_WIDGET_LOGO_TYPE'));

    await wrapper.get('[data-logo="light"] [data-part="logo-remove"]').trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-logo="light"] img').exists()).toBe(false);
    expect(wrapper.find('[data-logo="light"] [data-part="logo-remove"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('restores the Tasuke palette: every colour inherits again', async () => {
    view = viewOf({ colors: { light: { ink: '#222222' }, dark: { surface: '#000000' } } });
    const wrapper = await mountPage();
    await wrapper.get('[data-part="colors-reset"]').trigger('click');
    expect(option(wrapper, 'colors.light.ink').text()).toContain(t('config.widget.inherit.default'));
    expect(saveButton().disabled).toBe(false);
    wrapper.unmount();
  });
  it('shows an inherited option as one quiet line: its value, where it comes from and a «Personalizar» link named after the option', async () => {
    const wrapper = await mountPage();
    const accent = option(wrapper, 'colors.light.accent');
    const customize = accent.get('[data-part="customize"]');
    expect(customize.classes()).toContain('btn--quiet');
    expect(customize.attributes('aria-label')).toBe(t('config.widget.inherit.customizeOf', { label: t('config.widget.colors.role.accent.label') }));
    expect(accent.get('[data-part="inherited-line"]').text()).toBe(`#0f766e · ${t('config.widget.inherit.organization')}`);
    expect(wrapper.findAll('[data-part="customize"]').every((button) => button.classes().includes('btn--quiet'))).toBe(true);
    expect(option(wrapper, 'radius').get('[data-part="inherit"]').classes()).toContain('btn--quiet');
    wrapper.unmount();
  });

  it('customizes every colour of the open theme at once from what the preview shows, offered only while one of them inherits', async () => {
    const wrapper = await mountPage();
    const before = wrapper.get('[data-part="preview-drawing"]').attributes('style');
    await wrapper.get('[data-part="colors-customize"]').trigger('click');
    for (const role of ['accent', 'ink', 'headerBackground']) expect(option(wrapper, `colors.light.${role}`).attributes('data-state')).toBe('custom');
    expect(option(wrapper, 'colors.light.accent').get<HTMLInputElement>('input[data-part="color-text"]').element.value).toBe('#0f766e');
    expect(wrapper.get('[data-part="preview-drawing"]').attributes('style')).toBe(before);
    expect(wrapper.find('[data-part="colors-customize"]').exists()).toBe(false);
    expect(saveButton().disabled).toBe(false);

    await wrapper.get('[data-part="color-tabs"] [role="tab"]:last-child').trigger('click');
    expect(option(wrapper, 'colors.dark.accent').attributes('data-state')).toBe('inherited'); // the other theme is left as it was
    expect(wrapper.find('[data-part="colors-customize"]').exists()).toBe(true);
    await wrapper.get('[data-part="colors-reset"]').trigger('click');
    await wrapper.get('[data-part="color-tabs"] [role="tab"]:first-child').trigger('click');
    expect(option(wrapper, 'colors.light.accent').attributes('data-state')).toBe('inherited');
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
    expect(retry).toHaveBeenCalledTimes(1);
    expect(wrapper.find('[data-card="colors"]').exists()).toBe(true);
    wrapper.unmount();
  });

  it('still reads the view again when the workspace retry fails, and keeps showing the error instead of an unhandled rejection', async () => {
    let fail = true;
    answer = (url, options) => (url === ROUTE && options.method === undefined && fail ? problem(503, { code: 'UPSTREAM_UNAVAILABLE' }) : undefined);
    const wrapper = await mountPage();
    fail = false;
    retry.mockReturnValueOnce(Promise.reject(new Error('offline')));
    retryButton().click();
    await flushPromises();
    expect(api.mock.calls.filter(([url, options]) => url === ROUTE && (options as { method?: string } | undefined)?.method === undefined)).toHaveLength(2);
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
    retry.mockReturnValueOnce(new Promise((_resolve, reject) => (rejectFirst = reject)));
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
    baseState.value = 'error';
    const wrapper = await mountPage();
    retry.mockReturnValueOnce(Promise.reject(new Error('offline')));
    retryButton().click();
    await flushPromises();
    expect(findRetryButton()).toBeDefined();

    baseState.value = 'ready'; // another read of the workspace answered
    await workspaceAnswers();
    expect(wrapper.find('[data-card="colors"]').exists()).toBe(true);
    expect(findRetryButton()).toBeUndefined();
    wrapper.unmount();
  });

  it('drops a failed retry once the workspace answers by another read, while the workspace state never left ready', async () => {
    let fail = true;
    answer = (url, options) => (url === ROUTE && options.method === undefined && fail ? problem(503, { code: 'UPSTREAM_UNAVAILABLE' }) : undefined);
    const wrapper = await mountPage(); // the view failed; the workspace is ready
    fail = false;
    retry.mockReturnValueOnce(Promise.reject(new Error('offline')));
    retryButton().click();
    await flushPromises();
    expect(baseState.value).toBe('ready');
    expect(wrapper.find('[data-card="colors"]').exists()).toBe(false);

    await workspaceAnswers();
    expect(baseState.value).toBe('ready');
    expect(wrapper.find('[data-card="colors"]').exists()).toBe(true);
    expect(findRetryButton()).toBeUndefined();
    wrapper.unmount();
  });

  it('shows the view failure of a retry whose own workspace read answered', async () => {
    answer = (url, options) => (url === ROUTE && options.method === undefined ? problem(503, { code: 'UPSTREAM_UNAVAILABLE' }) : undefined);
    const wrapper = await mountPage();
    retry.mockImplementationOnce(() => {
      readAnswersAtOnce(meStatus);
      return Promise.resolve();
    });
    retryButton().click();
    await flushPromises();
    expect(wrapper.find('[data-card="colors"]').exists()).toBe(false);
    expect(findRetryButton()).toBeDefined();
    wrapper.unmount();
  });

  it('keeps the failure of a retry whose own workspace reads answered while another of its reads failed', async () => {
    const wrapper = await mountPage();
    baseState.value = 'error';
    await flushPromises();
    retry.mockImplementationOnce(() => {
      readAnswersAtOnce(meStatus);
      readAnswersAtOnce(productsStatus);
      return Promise.reject(new Error('offline')); // the directory read of the same retry failed
    });
    retryButton().click();
    await flushPromises();
    baseState.value = 'ready';
    await flushPromises();
    expect(wrapper.find('[data-card="colors"]').exists()).toBe(false);
    expect(findRetryButton()).toBeDefined();
    wrapper.unmount();
  });

  it('drops a failed retry once the products read answers by another read', async () => {
    baseState.value = 'error';
    const wrapper = await mountPage();
    retry.mockReturnValueOnce(Promise.reject(new Error('offline')));
    retryButton().click();
    await flushPromises();
    expect(findRetryButton()).toBeDefined();

    baseState.value = 'ready';
    await readAnswers(productsStatus);
    expect(wrapper.find('[data-card="colors"]').exists()).toBe(true);
    expect(findRetryButton()).toBeUndefined();
    wrapper.unmount();
  });

  it('drops a failed retry once the agent read answers while the products read was never run', async () => {
    productsStatus.value = 'idle';
    baseState.value = 'error';
    const wrapper = await mountPage();
    retry.mockReturnValueOnce(Promise.reject(new Error('offline')));
    retryButton().click();
    await flushPromises();
    expect(findRetryButton()).toBeDefined();

    baseState.value = 'ready';
    await workspaceAnswers();
    expect(wrapper.find('[data-card="colors"]').exists()).toBe(true);
    expect(findRetryButton()).toBeUndefined();
    wrapper.unmount();
  });

  it('keeps a failed retry while the other workspace read is still failing', async () => {
    productsStatus.value = 'error';
    baseState.value = 'error';
    const wrapper = await mountPage();
    retry.mockReturnValueOnce(Promise.reject(new Error('offline')));
    retryButton().click();
    await flushPromises();

    baseState.value = 'ready';
    await workspaceAnswers();
    expect(wrapper.find('[data-card="colors"]').exists()).toBe(false);
    expect(findRetryButton()).toBeDefined();
    wrapper.unmount();
  });

  it('follows a new view of the same product while nothing is unsaved, and never drops an unsaved edit', async () => {
    const wrapper = await mountPage();
    view = viewOf({ radius: 12, logo: { light: 'own-light' } }, INITIAL.organization);
    await read?.refresh();
    await flushPromises();
    expect(option(wrapper, 'radius').get<HTMLInputElement>('input').element.value).toBe('12');

    await option(wrapper, 'radius').get('input').setValue('8');
    view = viewOf({ radius: 20, logo: { light: 'own-light' } }, { colors: { light: { accent: '#b91c1c' } } });
    await read?.refresh();
    await flushPromises();
    expect(option(wrapper, 'radius').get<HTMLInputElement>('input').element.value).toBe('8');
    expect(option(wrapper, 'colors.light.accent').text()).toContain('#b91c1c'); // what it inherits is the new view's
    expect(saveButton().disabled).toBe(false);
    wrapper.unmount();
  });
});
