// @vitest-environment happy-dom
import { flushPromises } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { computed, ref, watch } from 'vue';
import type { Ref } from 'vue';
import { useProductFormScreen } from '../useProductFormScreen';

const ORGANIZATION = '/api/organization/custom-fields';
const CATALOG = '/api/products/p1/custom-fields';

let calls: string[];
let organizationLabel: string;
let administers: Ref<boolean>;
let alsoRefresh: (() => Promise<unknown>) | undefined;
let refreshDuringSetup: boolean;

beforeEach(() => {
  calls = [];
  organizationLabel = 'Plan';
  administers = ref(true);
  alsoRefresh = undefined;
  refreshDuringSetup = false;
  const api = vi.fn((url: string) => {
    calls.push(url);
    if (url === ORGANIZATION) return Promise.resolve({ fields: [{ id: 'f1', label: organizationLabel }] });
    return Promise.resolve({ fields: [] });
  });
  Object.assign(globalThis, {
    useApi: () => api,
    useWorkspace: () => ({ productId: ref('p1'), agent: computed(() => ({ platformAdmin: true, memberships: [] })) }),
    useConfigScreen: (options: { alsoRefresh?: () => Promise<unknown> }) => {
      alsoRefresh = options.alsoRefresh;
      // A screen helper may call it before the page has finished its setup: nothing declared later may be reached then.
      if (refreshDuringSetup) void options.alsoRefresh?.();
      return {
        productId: ref('p1'),
        productName: ref('iBuilder'),
        administers,
        directory: ref({ topics: [] }),
        state: ref('ready'),
        code: ref(undefined),
        retry: vi.fn(() => Promise.resolve()),
        submit: vi.fn(),
      };
    },
    useAsyncData: (key: unknown, handler: () => Promise<unknown>, options: { watch?: unknown[] } = {}) => {
      const data = ref<unknown>();
      const error = ref<unknown>();
      const status = ref('pending');
      const refresh = async (): Promise<void> => {
        try {
          data.value = await handler();
          error.value = undefined;
          status.value = 'success';
        } catch (failure) {
          error.value = failure;
          status.value = 'error';
        }
      };
      void refresh();
      if (options.watch !== undefined) watch(options.watch as Ref[], () => void refresh());
      return { data, error, status, refresh };
    },
  });
});
afterEach(() => vi.restoreAllMocks());

const organizationReads = (): number => calls.filter((url) => url === ORGANIZATION).length;

describe('the «Formulario» screen of a product (ADR-0118 §9, ADR-0120 §5)', () => {
  it('reads the organization fields again with the catalog after a write, so a promotion is seen at once', async () => {
    const screen = useProductFormScreen();
    await flushPromises();
    expect(organizationReads()).toBe(1);
    expect(screen.organizationFields.value).toEqual({ fields: [{ id: 'f1', label: 'Plan' }] });

    organizationLabel = 'Plan contratado';
    await alsoRefresh?.();
    await flushPromises();
    expect(organizationReads()).toBe(2);
    expect(calls.filter((url) => url === CATALOG)).toHaveLength(2);
    expect(screen.organizationFields.value).toEqual({ fields: [{ id: 'f1', label: 'Plan contratado' }] });
  });

  it('survives a refresh asked while its setup is still running', async () => {
    refreshDuringSetup = true;
    expect(() => useProductFormScreen()).not.toThrow();
    await flushPromises();
    expect(organizationReads()).toBeGreaterThanOrEqual(1);
  });

  it('reads no organization field for who does not administer the product', async () => {
    administers.value = false;
    const screen = useProductFormScreen();
    await flushPromises();
    await alsoRefresh?.();
    expect(organizationReads()).toBe(0);
    expect(screen.organizationFields.value).toBeUndefined();
  });
});
