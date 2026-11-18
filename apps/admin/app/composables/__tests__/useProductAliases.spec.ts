// @vitest-environment happy-dom
import { flushPromises } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Mock } from 'vitest';
import { ref } from 'vue';
import { useProductAliases } from '../useProductAliases';

let api: Mock<(url: string) => Promise<unknown>>;
beforeEach(() => {
  api = vi.fn();
  vi.stubGlobal('useApi', () => api);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

const ALIAS = { id: 'al1', label: 'Algo no funciona', groupId: 'g1', groupName: 'Portal', available: true };

// ADR-0116 §14, §15: the aliases that point at the product, for the rule editor and the report filters.
describe('useProductAliases', () => {
  it('reads the aliases of the product from the BFF, and again when the product changes', async () => {
    api.mockResolvedValue({ items: [ALIAS] });
    const product = ref<string | undefined>('p1');
    const { aliases, status } = useProductAliases(product);
    await flushPromises();
    expect(api).toHaveBeenCalledWith('/api/products/p1/aliases');
    expect(aliases.value).toEqual([ALIAS]);
    expect(status.value).toBe('ready');
    product.value = 'p2';
    await flushPromises();
    expect(api).toHaveBeenLastCalledWith('/api/products/p2/aliases');
  });

  it('reads nothing without a product, and keeps no alias when the read fails', async () => {
    const product = ref<string | undefined>(undefined);
    const { aliases, status, read } = useProductAliases(product);
    await flushPromises();
    expect(api).not.toHaveBeenCalled();
    expect(status.value).toBe('idle');
    product.value = 'p1';
    api.mockRejectedValueOnce(new Error('down'));
    await read();
    expect(status.value).toBe('error');
    expect(aliases.value).toEqual([]);
  });
});
