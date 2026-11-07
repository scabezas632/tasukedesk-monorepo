// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { computed, ref } from 'vue';
import IndexPage from '../index.vue';

/** ADR-0102 §5.2: `/` lands on the agent's initial view once `GET /v1/me` answers, else on the inbox. */
let status: ReturnType<typeof ref<string>>;
let initialView: string | null;
const navigateTo = vi.fn(() => Promise.resolve());

beforeEach(() => {
  status = ref('pending');
  initialView = null;
  navigateTo.mockClear();
  vi.stubGlobal('navigateTo', navigateTo);
  vi.stubGlobal('useWorkspace', () => ({ me: { status }, agent: computed(() => (status.value === 'success' ? { kind: 'AGENT', id: 'a1', preferences: { initialView } } : undefined)) }));
});
afterEach(() => vi.unstubAllGlobals());

describe('the root of the panel', () => {
  it('waits for the agent, then lands on their initial view, replacing the address', async () => {
    initialView = 'assigned';
    const wrapper = mount(IndexPage);
    expect(navigateTo).not.toHaveBeenCalled();
    status.value = 'success';
    await flushPromises();
    expect(navigateTo).toHaveBeenCalledWith('/assigned', { replace: true });
    wrapper.unmount();
  });

  it('lands on the inbox with no initial view, one that is not a view, or a failed read', async () => {
    status.value = 'success';
    mount(IndexPage).unmount();
    initialView = 'gone';
    mount(IndexPage).unmount();
    status.value = 'error';
    mount(IndexPage).unmount();
    await flushPromises();
    expect(navigateTo.mock.calls).toEqual([
      ['/inbox', { replace: true }],
      ['/inbox', { replace: true }],
      ['/inbox', { replace: true }],
    ]);
  });
});
