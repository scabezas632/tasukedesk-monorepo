import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ref } from 'vue';
import type { Ref } from 'vue';
import { useTriageSummary } from '../useTriageSummary';

/** What the rail asks about triage, outside Nuxt: the read is run by hand. */
let agent: Ref<unknown>;
const api = vi.fn(() => Promise.resolve({ member: true, pending: 2 }));
beforeEach(() => {
  agent = ref(undefined);
  api.mockClear();
  vi.stubGlobal('useApi', () => api);
  vi.stubGlobal('useWorkspace', () => ({ agent }));
  vi.stubGlobal('useAsyncData', (_key: string, read: () => Promise<unknown>) => read());
});
afterEach(() => vi.unstubAllGlobals());

describe('the triage summary', () => {
  it('is asked for an agent of Desk', async () => {
    agent.value = { id: 'a1', platformAdmin: false, memberships: [{ productId: 'p1', role: 'AGENT' }] };
    expect(await useTriageSummary()).toEqual({ member: true, pending: 2 });
    expect(api).toHaveBeenCalledExactlyOnceWith('/api/triage');
  });

  it.each([
    ['until it is known who they are', undefined],
    ['for who only has Dojo (ADR-0170 §9)', { id: 'a2', platformAdmin: false, memberships: [], knowledgeMemberships: [{ productId: 'p1', role: 'AUTHOR' }] }],
  ])('is not asked %s', async (_, who) => {
    agent.value = who;
    expect(await useTriageSummary()).toBeNull();
    expect(api).not.toHaveBeenCalled();
  });
});
