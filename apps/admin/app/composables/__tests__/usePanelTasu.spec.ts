// @vitest-environment happy-dom
import type { AgentMe } from '@tasuke/sdk';
import { effectScope, nextTick, ref } from 'vue';
import type { EffectScope } from 'vue';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** ADR-0185 §3: which Tasu the panel wears, before and after it knows whose it is. Each test loads the module again, as a new visit does. */
const visit = async () => {
  vi.resetModules();
  return import('../usePanelTasu');
};
const agentOf = (tasuCategory?: string): AgentMe => ({ kind: 'AGENT', tenant: { ...(tasuCategory === undefined ? {} : { tasuCategory }) } }) as unknown as AgentMe;

describe('the Tasu of the panel', () => {
  let scope: EffectScope;
  beforeEach(() => {
    localStorage.clear();
    scope = effectScope();
  });
  afterEach(() => scope.stop());

  it('is General in a new browser, then the one of the organization, which the next visit starts with', async () => {
    const first = await visit();
    const agent = ref<AgentMe>();
    expect(first.usePanelTasu().category.value).toBe('general');
    scope.run(() => first.followOrganizationTasu(agent));
    expect(first.usePanelTasu().category.value).toBe('general');
    agent.value = agentOf('construction');
    await nextTick();
    expect(first.usePanelTasu().category.value).toBe('construction');

    const next = await visit();
    expect(next.usePanelTasu().category.value).toBe('construction');
  });

  it('goes back to General with an organization that has it, or an API that does not say or says another', async () => {
    for (const answered of [agentOf('general'), agentOf(), agentOf('space')]) {
      localStorage.setItem('tasuke.tasu-category', 'construction');
      const { followOrganizationTasu, usePanelTasu } = await visit();
      expect(usePanelTasu().category.value).toBe('construction');
      const own = effectScope();
      own.run(() => followOrganizationTasu(ref(answered)));
      expect(usePanelTasu().category.value).toBe('general');
      own.stop();
    }
  });

  // The error page takes the layout away and brings it back, with the agent that was read before the save.
  it('keeps the one just saved when the layout comes back with the agent it had already read, and takes the next reading', async () => {
    const { followOrganizationTasu, usePanelTasu } = await visit();
    const agent = ref(agentOf('general'));
    const first = effectScope();
    first.run(() => followOrganizationTasu(agent));
    usePanelTasu().wear('construction');
    first.stop();
    scope.run(() => followOrganizationTasu(agent));
    expect(usePanelTasu().category.value).toBe('construction');
    expect(localStorage.getItem('tasuke.tasu-category')).toBe('construction');

    agent.value = agentOf('general');
    await nextTick();
    expect(usePanelTasu().category.value).toBe('general');
  });
});
