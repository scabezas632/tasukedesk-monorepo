// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises } from '@vue/test-utils';
import { nextTick, ref } from 'vue';
import type { AutomationRule } from '@tasuke/sdk';
import { useAutomationRules } from '../useAutomationRules';

interface Pending {
  resolve: (value: { items: AutomationRule[]; version: number }) => void;
}

const rule = (id: string, productId: string): AutomationRule => ({
  id,
  productId,
  name: id,
  enabled: true,
  position: 0,
  trigger: { type: 'EVENT', event: 'TICKET_CREATED' },
  conditions: { all: [], any: [] },
  actions: [{ type: 'SET_PRIORITY', priority: 'HIGH' }],
  stopProcessing: false,
  version: 1,
  createdAt: '2026-10-24T12:00:00.000Z',
  updatedAt: '2026-10-24T12:00:00.000Z',
});

let pending: Pending[];
let api: ReturnType<typeof vi.fn>;

beforeEach(() => {
  pending = [];
  api = vi.fn(
    () =>
      new Promise<{ items: AutomationRule[]; version: number }>((resolve) => {
        pending.push({ resolve });
      }),
  );
  vi.stubGlobal('useApi', () => api);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const settle = async (): Promise<void> => {
  await flushPromises();
  await nextTick();
};

describe('useAutomationRules', () => {
  it('ignores a stale list answer when the product changes before it arrives', async () => {
    const productId = ref<string | undefined>('p1');
    const active = ref(true);
    const { items } = useAutomationRules(productId, active);
    await settle();
    expect(pending).toHaveLength(1);

    productId.value = 'p2';
    await settle();
    expect(pending).toHaveLength(2);

    pending[1]?.resolve({ items: [rule('r2', 'p2')], version: 2 });
    await settle();
    pending[0]?.resolve({ items: [rule('r1', 'p1')], version: 1 });
    await settle();

    expect(api).toHaveBeenNthCalledWith(1, '/api/products/p1/automation-rules');
    expect(api).toHaveBeenNthCalledWith(2, '/api/products/p2/automation-rules');
    expect(items.value.map((item) => item.id)).toEqual(['r2']);
  });

  it('ignores a list answer that arrives after entitlement ends', async () => {
    const productId = ref<string | undefined>('p1');
    const active = ref(true);
    const { items, status } = useAutomationRules(productId, active);
    await settle();

    active.value = false;
    await settle();
    pending[0]?.resolve({ items: [rule('r1', 'p1')], version: 1 });
    await settle();

    expect(items.value).toEqual([]);
    expect(status.value).toBe('idle');
  });

  it('clears the list when the page is no longer entitled to read rules', async () => {
    const productId = ref<string | undefined>('p1');
    const active = ref(true);
    const { items, status } = useAutomationRules(productId, active);
    await settle();
    pending[0]?.resolve({ items: [rule('r1', 'p1')], version: 1 });
    await settle();
    expect(items.value).toHaveLength(1);

    active.value = false;
    await settle();
    expect(items.value).toEqual([]);
    expect(status.value).toBe('idle');
  });
});
