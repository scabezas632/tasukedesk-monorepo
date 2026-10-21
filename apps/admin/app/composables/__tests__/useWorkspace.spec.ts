import { describe, expect, it, vi } from 'vitest';
import { nextTick, ref } from 'vue';
import type { ProductRef } from '../../utils/navigation';
import { productInUse, requestedProduct } from '../../utils/product-address';
import { replaceQueryOf, selectProductFromAddress, selectProductFromAddressOnClient } from '../useWorkspace';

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

describe('when the product of the address is applied (R3 review)', () => {
  const arrange = (client: boolean) => {
    const address = ref<Record<string, unknown>>({ product: 'p-pay' });
    const select = vi.fn();
    const replaceQuery = vi.fn(() => Promise.resolve());
    let mounted: (() => void) | undefined;
    selectProductFromAddressOnClient(address, ref(PRODUCTS), { select, replaceQuery }, { client, onMounted: (hook) => (mounted = hook) });
    return { select, replaceQuery, mount: () => mounted?.() };
  };

  it('neither selects nor navigates during setup: only once the layout is mounted in the browser', () => {
    const { select, replaceQuery, mount } = arrange(true);
    expect(select).not.toHaveBeenCalled();
    expect(replaceQuery).not.toHaveBeenCalled();
    mount();
    expect(select).toHaveBeenCalledExactlyOnceWith('p-pay');
    expect(replaceQuery).toHaveBeenCalledExactlyOnceWith({});
  });

  it('never selects nor navigates outside the browser', () => {
    const { select, replaceQuery, mount } = arrange(false);
    mount();
    expect(select).not.toHaveBeenCalled();
    expect(replaceQuery).not.toHaveBeenCalled();
  });

  it('replaces the address on the same path with the same hash, and the chosen product stays in use once the parameter is gone', async () => {
    const route = { path: '/inbox/t-1', hash: '#escalations' };
    const router = { replace: vi.fn(() => Promise.resolve()) };
    const preferred = ref<string | undefined>('p-ibu');
    const address = ref<Record<string, unknown>>({ product: 'p-pay', full: '1' });
    const inUse = () => productInUse(PRODUCTS, preferred.value, requestedProduct(address.value));
    expect(inUse()).toBe('p-pay'); // from the first render

    const replace = replaceQueryOf(router, route);
    selectProductFromAddress(address, ref(PRODUCTS), {
      select: (id) => (preferred.value = id),
      replaceQuery: async (query) => {
        await replace(query);
        address.value = query;
      },
    });
    await nextTick();

    expect(router.replace).toHaveBeenCalledExactlyOnceWith({ path: '/inbox/t-1', query: { full: '1' }, hash: '#escalations' });
    expect(address.value).toEqual({ full: '1' });
    expect(inUse()).toBe('p-pay');
  });
});
