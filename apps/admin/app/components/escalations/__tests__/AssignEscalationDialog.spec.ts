// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { afterEach, describe, expect, it } from 'vitest';
import { agentHueOf } from '../../../utils/agent-hue';
import AssignEscalationDialog from '../AssignEscalationDialog.vue';

afterEach(() => {
  document.body.innerHTML = '';
});

describe('the choice of who holds an escalation', () => {
  it('marks each member with their initials, and leaves the placeholder as words', () => {
    const wrapper = mount(AssignEscalationDialog, { props: { open: true, agents: [{ id: 'a', displayName: 'Ada Lovelace', active: true }] }, attachTo: document.body });
    expect(wrapper.get('option[value="a"] [data-part="agent-mark"]').attributes('data-initials')).toBe('AL');
    expect(wrapper.get('option[value="a"] [data-part="agent-mark"]').attributes('data-hue')).toBe(agentHueOf('a')); // the tone of their id (ADR-0102 §2.6)
    expect(wrapper.get('option[value="a"]').text()).toBe('Ada Lovelace');
    expect(wrapper.find('option[value=""] [data-part="mark"]').exists()).toBe(false);
  });
});
