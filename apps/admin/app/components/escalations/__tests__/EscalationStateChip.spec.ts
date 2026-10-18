// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import es from '../../../../i18n/locales/es.json';
import EscalationStateChip from '../EscalationStateChip.vue';

describe('the state of an escalation', () => {
  it.each(['PENDING', 'IN_PROGRESS', 'AWAITING_INFORMATION', 'RESOLVED', 'RETURNED'] as const)('names %s in words and carries the state for its drawing', (state) => {
    const wrapper = mount(EscalationStateChip, { props: { state } });
    const chip = wrapper.get('[data-part="escalation-state"]');
    expect(chip.text()).toBe(es.escalations.state[state]);
    expect(chip.attributes('data-state')).toBe(state);
  });
});
