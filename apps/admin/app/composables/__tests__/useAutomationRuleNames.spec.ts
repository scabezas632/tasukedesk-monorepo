// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Mock } from 'vitest';
import { defineComponent, nextTick, ref, type Ref } from 'vue';
import { useAutomationRuleNames } from '../useAutomationRuleNames';

const settle = async (): Promise<void> => {
  await flushPromises();
  await nextTick();
};

function mountResolver(productId: Ref<string | undefined>) {
  const resolver = ref<ReturnType<typeof useAutomationRuleNames>>();
  const wrapper = mount(
    defineComponent({
      setup() {
        resolver.value = useAutomationRuleNames(productId);
        return () => null;
      },
    }),
  );
  return { wrapper, resolver: () => resolver.value! };
}

let api: Mock<(url: string, options?: Record<string, unknown>) => Promise<unknown>>;
beforeEach(() => {
  api = vi.fn();
  vi.stubGlobal('useApi', () => api);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe('useAutomationRuleNames (ADR-0085 §5)', () => {
  it('maps rule ids to names for the current product', async () => {
    api.mockResolvedValue({ items: [{ id: 'r1', name: 'Acuse' }] });
    const productId = ref('p1');
    const { resolver } = mountResolver(productId);
    await settle();
    expect(api).toHaveBeenCalledWith('/api/products/p1/automation-rules/labels');
    expect(resolver()('r1')).toBe('Acuse');
  });

  it('names a deleted rule the labels still carry, and nothing for an id they do not know', async () => {
    api.mockResolvedValue({ items: [{ id: 'live', name: 'Acuse' }, { id: 'deleted', name: 'Borrada' }] });
    const { resolver } = mountResolver(ref('p1'));
    await settle();
    expect(resolver()('deleted')).toBe('Borrada');
    expect(resolver()('hard-deleted')).toBeUndefined();
  });

  it('drops a stale answer when the product changes before the request finishes', async () => {
    let finishFirst!: (value: unknown) => void;
    api.mockImplementation((url: string) => {
      if (url.includes('/p1/')) return new Promise((resolve) => { finishFirst = resolve; });
      return Promise.resolve({ items: [{ id: 'r2', name: 'Otra' }] });
    });
    const productId = ref<string | undefined>('p1');
    const { resolver } = mountResolver(productId);
    productId.value = 'p2';
    await settle();
    finishFirst({ items: [{ id: 'r1', name: 'Vieja' }] });
    await settle();
    expect(resolver()('r1')).toBeUndefined();
    expect(resolver()('r2')).toBe('Otra');
  });

  it('clears names when the labels request fails', async () => {
    api.mockRejectedValue(new Error('down'));
    const productId = ref('p1');
    const { resolver } = mountResolver(productId);
    await settle();
    expect(resolver()('r1')).toBeUndefined();
  });

  it('reads labels again when the refresh counter changes', async () => {
    api.mockResolvedValue({ items: [{ id: 'r1', name: 'Primera' }] });
    const productId = ref('p1');
    const refresh = ref(0);
    const resolver = ref<ReturnType<typeof useAutomationRuleNames>>();
    mount(
      defineComponent({
        setup() {
          resolver.value = useAutomationRuleNames(productId, refresh);
          return () => null;
        },
      }),
    );
    await settle();
    api.mockResolvedValue({ items: [{ id: 'r1', name: 'Renombrada' }] });
    refresh.value = 1;
    await settle();
    expect(api).toHaveBeenCalledTimes(2);
    expect(resolver.value!('r1')).toBe('Renombrada');
  });
});
