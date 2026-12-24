// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { computed, ref } from 'vue';
import IndexPage from '../index.vue';

/** ADR-0102 §5.2: `/` lands on the agent's initial view once `GET /v1/me` answers, else on the inbox. */
let status: ReturnType<typeof ref<string>>;
let initialView: string | null;
const navigateTo = vi.fn(() => Promise.resolve());
const refresh = vi.fn(() => Promise.resolve(void (status.value = 'success')));

beforeEach(() => {
  status = ref('pending');
  initialView = null;
  navigateTo.mockClear();
  refresh.mockClear();
  vi.stubGlobal('navigateTo', navigateTo);
  vi.stubGlobal('useWorkspace', () => ({ me: { status, refresh }, agent: computed(() => (status.value === 'success' ? { kind: 'AGENT', id: 'a1', platformAdmin: false, memberships: [{ productId: 'p1', role: 'AGENT' }], preferences: { initialView } } : undefined)) }));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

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

  it('starts the read of the agent when nothing started it, and lands once it answers', async () => {
    status.value = 'idle';
    initialView = 'assigned';
    const wrapper = mount(IndexPage);
    await flushPromises();
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(navigateTo).toHaveBeenCalledWith('/assigned', { replace: true });
    wrapper.unmount();
  });

  it('lands on the inbox when the read of the agent takes too long, and only once', async () => {
    vi.useFakeTimers();
    const wrapper = mount(IndexPage);
    await vi.advanceTimersByTimeAsync(4_999);
    expect(navigateTo).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(navigateTo.mock.calls).toEqual([['/inbox', { replace: true }]]);
    status.value = 'success';
    await flushPromises();
    expect(navigateTo).toHaveBeenCalledTimes(1);
    wrapper.unmount();
  });
});

// ADR-0170 §9: with only a role in Dojo there is no inbox to land on.
describe('the root of the panel for who only has Dojo', () => {
  it('lands on Dojo', async () => {
    vi.stubGlobal('useWorkspace', () => ({ me: { status, refresh }, agent: computed(() => ({ kind: 'AGENT', id: 'a1', platformAdmin: false, memberships: [], knowledgeMemberships: [{ productId: 'p1', role: 'AUTHOR' }] })) }));
    status.value = 'success';
    mount(IndexPage).unmount();
    await flushPromises();
    expect(navigateTo).toHaveBeenCalledWith('/dojo', { replace: true });
  });
});
