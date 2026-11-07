import { flushPromises } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ref } from 'vue';
import { useProductCalendarZone } from '../useProductCalendarZone';

afterEach(() => vi.unstubAllGlobals());

describe('the zone of a product’s SLA calendar (ADR-0102 §5.4)', () => {
  it('reads it once per product and follows the product of the open ticket', async () => {
    const api = vi.fn((url: string) => Promise.resolve({ calendar: { timeZone: url.includes('p-cl') ? 'America/Santiago' : 'Europe/Madrid' } }));
    vi.stubGlobal('useApi', () => api);
    const product = ref<string | undefined>('p-cl');
    const zone = useProductCalendarZone(product);
    await flushPromises();
    expect(zone.value).toBe('America/Santiago');
    product.value = 'p-es';
    await flushPromises();
    expect(zone.value).toBe('Europe/Madrid');
    product.value = 'p-cl';
    await flushPromises();
    expect(zone.value).toBe('America/Santiago');
    expect(api).toHaveBeenCalledTimes(2);
  });

  it('stays unknown when the calendar cannot be read, so no hint is guessed', async () => {
    vi.stubGlobal('useApi', () => () => Promise.reject(new Error('forbidden')));
    const zone = useProductCalendarZone(ref('p-refused'));
    await flushPromises();
    expect(zone.value).toBeUndefined();
  });
});
