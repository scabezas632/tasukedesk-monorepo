// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import { AGENT_HUES } from '../../../utils/agent-hue';
import UiAgentMark from '../UiAgentMark.vue';

const SRC = '/api/agents/0d5f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a6b/avatar?size=64&v=3';
/** The component's own stylesheet: the test environment applies no SFC styles, so the mapping of a hue to its tokens is read from the source. */
const STYLE = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../UiAgentMark.vue'), 'utf8').split('<style scoped>')[1] ?? '';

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

// ADR-0102 §2.6: the initials of an agent wear the tone of their id, one of eight soft tints of the palette.
describe('the tone of a person’s mark', () => {
  it('wears the hue it is given on the initials, and on the plain disc of a name that gives none, at either size', () => {
    expect(mount(UiAgentMark, { props: { initials: 'AL', hue: 'teal' } }).attributes('data-hue')).toBe('teal');
    expect(mount(UiAgentMark, { props: { initials: '', hue: 'plum' } }).attributes('data-hue')).toBe('plum');
    expect(mount(UiAgentMark, { props: { initials: 'AL', hue: 'sage', size: 'large' } }).attributes('data-hue')).toBe('sage');
  });

  it('keeps the neutral tone without a hue', () => {
    expect(mount(UiAgentMark, { props: { initials: 'AL' } }).attributes('data-hue')).toBeUndefined();
  });

  it('never tints nobody, nor an image: the dashed ring and the picture look as they did', () => {
    expect(mount(UiAgentMark, { props: { initials: undefined, hue: 'rose' } }).attributes('data-hue')).toBeUndefined();
    expect(mount(UiAgentMark, { props: { initials: 'AL', src: SRC, hue: 'rose' } }).attributes('data-hue')).toBeUndefined();
  });

  it('takes the tone back when the image does not load, as it takes the initials back', async () => {
    const mark = mount(UiAgentMark, { props: { initials: 'AL', src: SRC, hue: 'sky' } });
    await mark.get('img').trigger('error');
    expect(mark.attributes('data-hue')).toBe('sky');
  });

  it.each(AGENT_HUES)('paints the %s hue with its own fill, initials ink and edge tokens', (hue) => {
    const rule = new RegExp(`\\.agent-mark\\[data-hue='${hue}'\\]\\s*\\{([^}]*)\\}`).exec(STYLE)?.[1] ?? '';
    expect(rule.replace(/\s+/g, ' ').trim()).toBe(`color: var(--color-agent-${hue}-ink); background: var(--color-agent-${hue}-fill); border-color: var(--color-agent-${hue}-edge);`);
  });
});
