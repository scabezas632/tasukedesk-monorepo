import { describe, expect, it, vi } from 'vitest';
import { nextTick, ref } from 'vue';
import type { Directory } from '../../utils/directory';
import { productDirectories } from '../useProductDirectories';

const directoryOf = (product: string): Directory => ({
  defaultNewStatusId: `${product}-new`,
  statuses: [{ id: `${product}-new`, name: `Nuevo de ${product}`, category: 'NEW', archived: false, syncRole: null }],
  topics: [],
  teams: [],
  agents: [{ id: 'a1', displayName: 'Ada Agent', active: product === 'p1' }],
  companies: [],
});
const settle = async (): Promise<void> => {
  await nextTick();
  await Promise.resolve();
  await Promise.resolve();
};

describe('the directories of the products of a list of tickets', () => {
  it('reads the directory of each product once, and names each ticket from the directory of its own product', async () => {
    const fetchOne = vi.fn((product: string) => Promise.resolve(directoryOf(product)));
    const ids = ref<readonly string[]>(['p1', 'p2', 'p1']);
    const { lookups } = productDirectories(fetchOne, ids);
    await settle();
    expect(fetchOne.mock.calls.map(([product]) => product)).toEqual(['p1', 'p2']);
    expect(lookups.value.get('p1')?.statusName('p1-new')).toBe('Nuevo de p1');
    expect(lookups.value.get('p2')?.statusName('p1-new')).toBeUndefined();
    expect(lookups.value.get('p1')?.agent('a1')?.active).toBe(true); // the same agent, active in one product only
    expect(lookups.value.get('p2')?.agent('a1')?.active).toBe(false);
    ids.value = ['p1', 'p2', 'p3'];
    await settle();
    expect(fetchOne.mock.calls.map(([product]) => product)).toEqual(['p1', 'p2', 'p3']);
  });

  it('leaves a product it cannot read without a directory, and tries it again when the list changes', async () => {
    const fetchOne = vi.fn((product: string) => (fetchOne.mock.calls.length === 1 ? Promise.reject(new Error('API_UNREACHABLE')) : Promise.resolve(directoryOf(product))));
    const ids = ref<readonly string[]>(['p1']);
    const { lookups } = productDirectories(fetchOne, ids);
    await settle();
    expect(lookups.value.has('p1')).toBe(false);
    ids.value = ['p1', 'p1'];
    await settle();
    expect(lookups.value.get('p1')?.statusName('p1-new')).toBe('Nuevo de p1');
  });
});
