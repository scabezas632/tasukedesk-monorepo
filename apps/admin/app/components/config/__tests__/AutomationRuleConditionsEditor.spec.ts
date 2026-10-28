// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import type { AutomationConditions } from '@tasuke/sdk';
import { createLookup, EMPTY_DIRECTORY } from '../../../utils/directory';
import AutomationRuleConditionsEditor from '../AutomationRuleConditionsEditor.vue';

const TEAM_ID = '00000000-0000-7000-8000-0000000000b1';
const STATUS_ID = '00000000-0000-7000-8000-0000000000dd';
const lookup = createLookup({
  ...EMPTY_DIRECTORY,
  teams: [{ id: TEAM_ID, productId: 'p', name: 'Help desk', level: 1, helpDesk: true, memberIds: [] }],
  statuses: [{ id: STATUS_ID, name: 'Open', category: 'OPEN', archived: false, syncRole: null }],
});

describe('AutomationRuleConditionsEditor', () => {
  it('defaults owner team and status when the field changes', async () => {
    const model: AutomationConditions = { all: [{ field: 'PRIORITY', operator: 'IS', value: 'NORMAL' }], any: [] };
    const wrapper = mount(AutomationRuleConditionsEditor, { props: { lookup, modelValue: model } });
    const fieldSelect = wrapper.get('[data-part="condition-all-0"] select');
    await fieldSelect.setValue('OWNER_TEAM');
    expect(wrapper.emitted('update:modelValue')?.at(-1)?.[0]).toEqual({
      all: [{ field: 'OWNER_TEAM', operator: 'IS', value: TEAM_ID }],
      any: [],
    });

    await wrapper.setProps({
      modelValue: { all: [{ field: 'OWNER_TEAM', operator: 'IS', value: TEAM_ID }], any: [] },
    });
    await fieldSelect.setValue('STATUS');
    expect(wrapper.emitted('update:modelValue')?.at(-1)?.[0]).toEqual({
      all: [{ field: 'STATUS', operator: 'IS', value: STATUS_ID }],
      any: [],
    });
  });

  it('adds and removes rows in the any group', async () => {
    const wrapper = mount(AutomationRuleConditionsEditor, {
      props: { lookup, modelValue: { all: [], any: [] } },
    });
    await wrapper.get('[data-part="add-condition-any"]').trigger('click');
    expect(wrapper.emitted('update:modelValue')?.[0]?.[0]).toEqual({
      all: [],
      any: [{ field: 'PRIORITY', operator: 'IS', value: 'NORMAL' }],
    });
  });
});
