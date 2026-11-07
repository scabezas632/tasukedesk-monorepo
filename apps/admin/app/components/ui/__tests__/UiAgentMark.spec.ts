// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import UiAgentMark from '../UiAgentMark.vue';

const SRC = '/api/agents/0d5f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a6b/avatar?size=64&v=3';

describe('the mark of a person', () => {
  it('shows the initials, read by nobody, when there is no image', () => {
    const mark = mount(UiAgentMark, { props: { initials: 'AL' } });
    expect(mark.attributes('data-initials')).toBe('AL');
    expect(mark.attributes('aria-hidden')).toBe('true');
    expect(mark.find('img').exists()).toBe(false);
  });

  it('shows the image, decorative beside the name, over the initials it falls back to', () => {
    const mark = mount(UiAgentMark, { props: { initials: 'AL', src: SRC } });
    const image = mark.get('img');
    expect(image.attributes('src')).toBe(SRC);
    expect(image.attributes('alt')).toBe('');
    expect(mark.attributes('aria-hidden')).toBe('true');
    expect(mark.classes()).toContain('agent-mark--image');
  });

  it('names the image when it stands alone (the profile’s preview), and is then no longer hidden', () => {
    const mark = mount(UiAgentMark, { props: { initials: 'AL', src: SRC, alt: 'Foto de perfil de Ada Lovelace' } });
    expect(mark.get('img').attributes('alt')).toBe('Foto de perfil de Ada Lovelace');
    expect(mark.attributes('aria-hidden')).toBeUndefined();
    expect(mark.attributes('role')).toBe('img');
    expect(mark.attributes('aria-label')).toBe('Foto de perfil de Ada Lovelace');
  });

  it('falls back to the initials when the image does not load, and tries again for a new image', async () => {
    const mark = mount(UiAgentMark, { props: { initials: 'AL', src: SRC } });
    await mark.get('img').trigger('error');
    expect(mark.find('img').exists()).toBe(false);
    expect(mark.attributes('data-initials')).toBe('AL');
    await mark.setProps({ src: SRC.replace('v=3', 'v=4') });
    expect(mark.find('img').exists()).toBe(true);
  });

  it('never shows an image for nobody', () => {
    const mark = mount(UiAgentMark, { props: { initials: undefined, src: SRC } });
    expect(mark.classes()).toContain('agent-mark--nobody');
    expect(mark.find('img').exists()).toBe(false);
  });

  it('comes in the sizes of a list and of the profile', () => {
    expect(mount(UiAgentMark, { props: { initials: 'AL' } }).classes()).not.toContain('agent-mark--large');
    expect(mount(UiAgentMark, { props: { initials: 'AL', size: 'large' } }).classes()).toContain('agent-mark--large');
  });
});
