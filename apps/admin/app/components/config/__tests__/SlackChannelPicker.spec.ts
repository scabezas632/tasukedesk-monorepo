// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import type { ChosenSlackChannel, SlackChannel } from '@tasuke/sdk';
import { afterEach, describe, expect, it } from 'vitest';
import SlackChannelPicker from '../SlackChannelPicker.vue';

const CHANNELS: SlackChannel[] = [
  { id: 'C0SUPPORT', name: 'soporte', isPrivate: false, external: false },
  { id: 'G0TECH', name: 'tecnologia', isPrivate: true, external: false },
  { id: 'C0SHARED', name: 'acme', isPrivate: false, external: true },
];
const make = (current: ChosenSlackChannel['channel'], extra: Record<string, unknown> = {}) =>
  mount(SlackChannelPicker, { props: { label: 'Canal', current, channels: CHANNELS, connected: true, ...extra }, attachTo: document.body });
afterEach(() => {
  document.body.innerHTML = '';
});

describe('the Slack channel picker (docs/06)', () => {
  it('lists the bot\'s channels, private and shared ones marked, and chooses one', async () => {
    const wrapper = make(null);
    const options = wrapper.findAll('option').map((option) => option.text());
    expect(options.slice(1)).toEqual(['#soporte', '🔒 tecnologia', '#acme (compartido)']);

    await wrapper.get('select').setValue('C0SUPPORT');
    await wrapper.get('form').trigger('submit');

    expect(wrapper.emitted('choose')).toEqual([['C0SUPPORT']]);
    wrapper.unmount();
  });

  it('says what a shared channel will and will not receive (golden rule 2), and clears the channel', async () => {
    const wrapper = make({ id: 'C0SHARED', name: 'acme', external: true });
    expect(wrapper.get('[data-part="external-note"]').text()).toContain('Nunca notas internas');
    expect(wrapper.get('[data-part="external-note"]').classes()).toContain('notice--fact');

    await wrapper.get('[data-part="clear-channel"]').trigger('click');

    expect(wrapper.emitted('choose')).toEqual([[null]]);
    wrapper.unmount();
  });

  it('offers no choice while Slack is not connected', () => {
    const wrapper = make(null, { connected: false });

    expect(wrapper.find('form').exists()).toBe(false);
    expect(wrapper.find('[data-part="not-connected"]').exists()).toBe(true);
    wrapper.unmount();
  });
});
