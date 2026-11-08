// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import type { SelectMark } from '../../../utils/select-marks';
import UiSelectMark from '../UiSelectMark.vue';

/** The glyph each kind draws. */
const GLYPHS = { seal: '.seal', tape: '.tape', person: '[data-part="agent-mark"]:not(.agent-mark--nobody)', nobody: '.agent-mark--nobody' } as const;

/** One sample per kind of mark: the mapped type asks for every kind, so a new kind fails the typecheck here until it has a sample, and the spec below then fails until the template draws it. */
const EVERY_KIND: { readonly [K in SelectMark['kind']]: { readonly mark: Extract<SelectMark, { kind: K }>; readonly glyph: (typeof GLYPHS)[keyof typeof GLYPHS] } } = {
  seal: { mark: { kind: 'seal', category: 'OPEN' }, glyph: GLYPHS.seal },
  tape: { mark: { kind: 'tape', priority: 'URGENT' }, glyph: GLYPHS.tape },
  initials: { mark: { kind: 'initials', initials: 'GH' }, glyph: GLYPHS.person },
  nobody: { mark: { kind: 'nobody' }, glyph: GLYPHS.nobody },
};

describe('the mark of a choice', () => {
  it('draws the initials of a person, and a plain disc when their name gives none', () => {
    const someone = mount(UiSelectMark, { props: { word: 'Grace Hopper', mark: { kind: 'initials', initials: 'GH' } } }).find('[data-part="agent-mark"]');
    expect(someone.attributes('data-initials')).toBe('GH');
    expect(someone.classes()).not.toContain('agent-mark--nobody');
    const unnamed = mount(UiSelectMark, { props: { word: '—', mark: { kind: 'initials', initials: '' } } }).find('[data-part="agent-mark"]');
    expect(unnamed.attributes('data-initials')).toBeUndefined();
    expect(unnamed.classes()).not.toContain('agent-mark--nobody');
  });

  it('draws the initials of an agent in the tone of their hue, and a person without one in the neutral tone (ADR-0102 §2.6)', () => {
    const agent = mount(UiSelectMark, { props: { word: 'Grace Hopper', mark: { kind: 'initials', initials: 'GH', hue: 'olive' } } }).get('[data-part="agent-mark"]');
    expect(agent.attributes('data-hue')).toBe('olive');
    const neutral = mount(UiSelectMark, { props: { word: 'Grace Hopper', mark: { kind: 'initials', initials: 'GH' } } }).get('[data-part="agent-mark"]');
    expect(neutral.attributes('data-hue')).toBeUndefined();
  });

  it('draws the empty ring only for nobody', () => {
    const nobody = mount(UiSelectMark, { props: { word: 'Sin asignar', mark: { kind: 'nobody' } } }).find('[data-part="agent-mark"]');
    expect(nobody.classes()).toContain('agent-mark--nobody');
  });

  it.each(Object.entries(EVERY_KIND))('draws the %s mark as its own glyph, with no text', (_, { mark, glyph }) => {
    const drawn = mount(UiSelectMark, { props: { word: 'Palabra', mark } }).get('[data-part="mark"]');
    for (const [kind, other] of Object.entries(GLYPHS)) expect(drawn.find(other).exists(), kind).toBe(other === glyph);
    expect(drawn.text()).toBe('');
  });

  it('wears no mark when it has none, only its word', () => {
    const plain = mount(UiSelectMark, { props: { word: 'Abierto' } });
    expect(plain.find('[data-part="mark"]').exists()).toBe(false);
    expect(plain.text()).toBe('Abierto');
  });
});
