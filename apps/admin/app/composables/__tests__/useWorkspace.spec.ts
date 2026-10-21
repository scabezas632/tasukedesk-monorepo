import { describe, expect, it, vi } from 'vitest';
import { nextTick, ref } from 'vue';
import type { ProductRef } from '../../utils/navigation';
import { selectProductFromAddress } from '../useWorkspace';

const PRODUCTS: ProductRef[] = [
  { id: 'p-ibu', name: 'iBuilder', prefix: 'IBU' },
  { id: 'p-pay', name: 'Payments', prefix: 'PAY' },
];

const setUp = (query: Record<string, unknown>, products: readonly ProductRef[] | undefined) => {
  const address = ref<Record<string, unknown>>(query);
  const list = ref<readonly ProductRef[] | undefined>(products);
  const select = vi.fn();
  const replaceQuery = vi.fn((next: Record<string, unknown>) => {
    address.value = next;
    return Promise.resolve();
  });
  selectProductFromAddress(address, list, { select, replaceQuery });
  return { address, list, select, replaceQuery };
};

describe('a product named in the panel address (ADR-0074 §2)', () => {
  it('selects it when the agent has it, then leaves the address without it, keeping the rest', () => {
    const { select, replaceQuery } = setUp({ product: 'p-pay', team: 't-1' }, PRODUCTS);
    expect(select).toHaveBeenCalledExactlyOnceWith('p-pay');
    expect(replaceQuery).toHaveBeenCalledExactlyOnceWith({ team: 't-1' });
  });

  it('ignores a product the agent does not have, and still leaves the address without it', () => {
    const { select, replaceQuery } = setUp({ product: 'p-other' }, PRODUCTS);
    expect(select).not.toHaveBeenCalled();
    expect(replaceQuery).toHaveBeenCalledExactlyOnceWith({});
  });

  it('waits for the agent products before deciding, and decides once they are read', async () => {
    const { list, select, replaceQuery } = setUp({ product: 'p-pay' }, undefined);
    expect(select).not.toHaveBeenCalled();
    expect(replaceQuery).not.toHaveBeenCalled();
    list.value = PRODUCTS;
    await nextTick();
    expect(select).toHaveBeenCalledExactlyOnceWith('p-pay');
    expect(replaceQuery).toHaveBeenCalledExactlyOnceWith({});
  });

  it('does nothing for an address without a product', async () => {
    const { address, select, replaceQuery } = setUp({ sort: 'triage' }, PRODUCTS);
    address.value = { sort: 'oldest' };
    await nextTick();
    expect(select).not.toHaveBeenCalled();
    expect(replaceQuery).not.toHaveBeenCalled();
  });

  it('selects the product of a later link opened in the same window', async () => {
    const { address, select } = setUp({}, PRODUCTS);
    address.value = { product: 'p-ibu' };
    await nextTick();
    expect(select).toHaveBeenCalledExactlyOnceWith('p-ibu');
  });
});
