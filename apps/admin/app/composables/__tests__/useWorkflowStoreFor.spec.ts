import { nextTick, ref } from 'vue';
import { describe, expect, it, vi } from 'vitest';
import { useWorkflowStoreFor } from '../useWorkflowStoreFor';

type Fake = { readonly id: string; load: () => Promise<void> };
function setup(initial: { productId: string | undefined; state: 'loading' | 'ready' | 'error' }) {
  const productId = ref<string | undefined>(initial.productId);
  const state = ref(initial.state);
  const created: Fake[] = [];
  const create = vi.fn((id: string): Fake => {
    const store = { id, load: vi.fn(() => Promise.resolve()) };
    created.push(store);
    return store;
  });
  const store = useWorkflowStoreFor({ productId, state, create });
  return { productId, state, store, created, create };
}

describe('the workflow store of the product in use', () => {
  it('creates it, and reads the workflow, the first time the screen can be shown', async () => {
    const { store, state, created } = setup({ productId: 'a', state: 'loading' });
    expect(store.value).toBeUndefined();
    state.value = 'ready';
    await nextTick();
    expect(store.value).toBe(created[0]);
    expect(created[0]?.load).toHaveBeenCalledTimes(1);
  });

  it('keeps the store, and the draft in it, while the product stays, even if the screen flickers through a refresh', async () => {
    const { store, state, create } = setup({ productId: 'a', state: 'ready' });
    const first = store.value;
    state.value = 'loading';
    await nextTick();
    state.value = 'ready';
    await nextTick();
    expect(store.value).toBe(first);
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('drops the store of the old product at once when the product changes, and makes one for the new product when it can be shown', async () => {
    const { store, productId, state, created } = setup({ productId: 'a', state: 'ready' });
    state.value = 'loading';
    productId.value = 'b';
    await nextTick();
    expect(store.value).toBeUndefined(); // never the old product's draft under the new product's name
    state.value = 'ready';
    await nextTick();
    expect(store.value).toBe(created[1]);
    expect(created.map((c) => c.id)).toEqual(['a', 'b']);
  });

  it('has no store without a product', async () => {
    const { store, productId } = setup({ productId: 'a', state: 'ready' });
    productId.value = undefined;
    await nextTick();
    expect(store.value).toBeUndefined();
  });
});
