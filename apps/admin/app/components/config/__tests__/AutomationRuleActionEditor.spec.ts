// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ref } from 'vue';
import { createLookup, EMPTY_DIRECTORY } from '../../../utils/directory';
import AutomationRuleActionEditor from '../AutomationRuleActionEditor.vue';

const AGENT_A = '00000000-0000-7000-8000-0000000000e1';
const AGENT_B = '00000000-0000-7000-8000-0000000000e2';
const lookup = createLookup({
  ...EMPTY_DIRECTORY,
  agents: [
    { id: AGENT_A, displayName: 'Ada Agent', active: true },
    { id: AGENT_B, displayName: 'Bruno Baja', active: true },
  ],
});

beforeEach(() => {
  vi.stubGlobal('useApi', () => vi.fn(() => Promise.resolve({ items: [] })));
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe('AutomationRuleActionEditor', () => {
  it('lets the administrator pick named agents for NOTIFY_AGENTS', async () => {
    const model = ref({
      type: 'NOTIFY_AGENTS' as const,
      recipients: { kind: 'AGENTS' as const, agentIds: [] as string[] },
      text: 'Ping',
    });
    const wrapper = mount(AutomationRuleActionEditor, {
      props: {
        index: 0,
        productId: 'p',
        lookup,
        modelValue: model.value,
        'onUpdate:modelValue': (value: typeof model.value) => {
          model.value = value;
          return wrapper.setProps({ modelValue: value });
        },
      },
    });
    const boxes = wrapper.findAll('input[type="checkbox"]');
    expect(boxes).toHaveLength(2);
    await boxes[0].setValue(true);
    await boxes[1].setValue(true);
    expect(model.value.recipients.agentIds).toEqual([AGENT_A, AGENT_B]);
  });
});
