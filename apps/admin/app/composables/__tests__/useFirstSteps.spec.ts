import type { FirstSteps } from '@tasuke/sdk';
import { describe, expect, it, vi } from 'vitest';
import { nextTick, ref } from 'vue';
import { refreshFirstStepsOnNavigation } from '../useFirstSteps';

const IDS = ['CREATE_PRODUCT', 'CONNECT_MAILBOX', 'ENABLE_JIT', 'REVIEW_TRIAGE', 'INVITE_AGENTS'] as const;
const steps = (pending: number, dismissed = false): FirstSteps => ({
  dismissed,
  steps: IDS.map((id, index) => ({ id, done: index >= pending })),
  justInTime: { emailDomain: null, publicDomain: false, providers: [] },
});

describe('the first steps of the shell card', () => {
  it('reads the steps again on every move to another screen while some are left, so the count follows what was just done', async () => {
    const path = ref('/platform/products');
    const data = ref<FirstSteps | null | undefined>(steps(3));
    const refresh = vi.fn(() => Promise.resolve());
    refreshFirstStepsOnNavigation(path, { data, refresh });
    expect(refresh).not.toHaveBeenCalled();
    path.value = '/platform/mailboxes';
    await nextTick();
    expect(refresh).toHaveBeenCalledOnce();
  });

  it.each([
    ['every step is done', steps(0)],
    ['they were put away', steps(2, true)],
    ['the agent is not their administrator', null],
  ])('asks nothing when %s', async (_label, value) => {
    const path = ref('/inbox');
    const refresh = vi.fn(() => Promise.resolve());
    refreshFirstStepsOnNavigation(path, { data: ref(value), refresh });
    path.value = '/triage';
    await nextTick();
    expect(refresh).not.toHaveBeenCalled();
  });
});
