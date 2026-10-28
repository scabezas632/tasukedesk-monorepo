// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import es from '../../../../i18n/locales/es.json';
import { ref } from 'vue';
import type { AutomationAction } from '@tasuke/sdk';
import { createLookup, EMPTY_DIRECTORY } from '../../../utils/directory';
import AutomationRuleActionEditor from '../AutomationRuleActionEditor.vue';

const AGENT_A = '00000000-0000-7000-8000-0000000000e1';
const AGENT_B = '00000000-0000-7000-8000-0000000000e2';
const QUICK_ACTIVE = '00000000-0000-7000-8000-0000000000f1';
const QUICK_ARCHIVED = '00000000-0000-7000-8000-0000000000f2';
const QUICK_MISSING = '00000000-0000-7000-8000-0000000000f3';

const noteQuickReply = (quickReplyId: string) => ({
  type: 'ADD_INTERNAL_NOTE' as const,
  note: { source: 'QUICK_REPLY' as const, quickReplyId },
});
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
    const model = ref<AutomationAction>({ type: 'NOTIFY_AGENTS', recipients: { kind: 'AGENTS', agentIds: [] }, text: 'Ping' });
    const wrapper = mount(AutomationRuleActionEditor, {
      props: {
        index: 0,
        productId: 'p',
        lookup,
        modelValue: model.value,
        'onUpdate:modelValue': (value: AutomationAction): Promise<void> => {
          model.value = value;
          return wrapper.setProps({ modelValue: value });
        },
      },
    });
    const boxes = wrapper.findAll('input[type="checkbox"]');
    expect(boxes).toHaveLength(2);
    for (const box of boxes) await box.setValue(true);
    expect(model.value).toMatchObject({ recipients: { kind: 'AGENTS', agentIds: [AGENT_A, AGENT_B] } });
  });

  it('shows a warning when quick replies fail to load', async () => {
    vi.stubGlobal('useApi', () => vi.fn(() => Promise.reject(new Error('down'))));
    const wrapper = mount(AutomationRuleActionEditor, {
      props: { index: 0, productId: 'p', lookup, modelValue: noteQuickReply('') },
    });
    await flushPromises();
    expect(wrapper.get('[role="status"]').text()).toBe(es.config.automations.editor.quickReplyLoadFailed);
  });

  it('omits archived quick replies and keeps a referenced id in the list', async () => {
    vi.stubGlobal(
      'useApi',
      () =>
        vi.fn(() =>
          Promise.resolve({
            items: [
              { id: QUICK_ACTIVE, title: 'Activa' },
              { id: QUICK_ARCHIVED, title: 'Vieja', archived: true },
            ],
          }),
        ),
    );
    const wrapper = mount(AutomationRuleActionEditor, {
      props: { index: 0, productId: 'p', lookup, modelValue: noteQuickReply(QUICK_MISSING) },
    });
    await flushPromises();
    const quickReplySelect = wrapper
      .findAll('select')
      .map((candidate) => candidate.element as HTMLSelectElement)
      .find((element) => [...element.options].some((option) => option.value === QUICK_ACTIVE));
    expect(quickReplySelect).toBeDefined();
    const select = quickReplySelect!;
    const values = [...select.options].map((option) => option.value);
    expect(values).toContain(QUICK_ACTIVE);
    expect(values).not.toContain(QUICK_ARCHIVED);
    expect(values).toContain(QUICK_MISSING);
    const missingOption = [...select.options].find((option) => option.value === QUICK_MISSING);
    expect(missingOption?.text).toBe(es.config.automations.editor.quickReplyMissing);
  });
});
