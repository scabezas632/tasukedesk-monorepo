// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import ComposerPicker from '../ComposerPicker.vue';

/** The list as a plain one, the way quick replies use it: what the articles ask of it on top stays out. */
describe('ComposerPicker without groups or marks', () => {
  const options = [{ id: 'a', title: 'Uno', facts: [] }, { id: 'b', title: 'Dos', facts: [] }];

  it('is one list without groups, open on its first option', () => {
    const wrapper = mount(ComposerPicker, { props: { name: 'quick-reply', label: 'L', searchLabel: 'S', resultsLabel: 'R', keys: 'K', options } });
    expect(wrapper.find('[role="listbox"] [role="group"]').exists()).toBe(false);
    expect(wrapper.findAll('[role="option"]').map((option) => option.attributes('aria-selected'))).toEqual(['true', 'false']);
    expect(wrapper.find('[data-part="mark"]').exists()).toBe(false);
    wrapper.unmount();
  });
});
