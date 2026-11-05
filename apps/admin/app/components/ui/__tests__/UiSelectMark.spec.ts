// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import UiSelectMark from '../UiSelectMark.vue';

describe('the mark of a choice', () => {
  it('draws the initials of a person, and a plain disc when their name gives none', () => {
    const someone = mount(UiSelectMark, { props: { word: 'Grace Hopper', mark: { kind: 'initials', initials: 'GH' } } }).find('[data-part="agent-mark"]');
    expect(someone.attributes('data-initials')).toBe('GH');
    expect(someone.classes()).not.toContain('agent-mark--nobody');
    const unnamed = mount(UiSelectMark, { props: { word: '—', mark: { kind: 'initials', initials: '' } } }).find('[data-part="agent-mark"]');
    expect(unnamed.attributes('data-initials')).toBeUndefined();
    expect(unnamed.classes()).not.toContain('agent-mark--nobody');
  });

  it('draws the empty ring only for nobody', () => {
    const nobody = mount(UiSelectMark, { props: { word: 'Sin asignar', mark: { kind: 'nobody' } } }).find('[data-part="agent-mark"]');
    expect(nobody.classes()).toContain('agent-mark--nobody');
  });

  it('draws the seal of a status and the tape of a priority, each as a glyph with no text', () => {
    const seal = mount(UiSelectMark, { props: { word: 'Abierto', mark: { kind: 'seal', category: 'OPEN' } } });
    expect(seal.find('[data-part="mark"] .seal').exists()).toBe(true);
    expect(seal.find('[data-part="mark"] .tape').exists()).toBe(false);
    const tape = mount(UiSelectMark, { props: { word: 'Urgente', mark: { kind: 'tape', priority: 'URGENT' } } });
    expect(tape.find('[data-part="mark"] .tape').attributes('data-code')).toBe('URG');
    expect(tape.find('[data-part="mark"] .seal').exists()).toBe(false);
    for (const wrapper of [seal, tape]) expect(wrapper.find('[data-part="mark"]').text()).toBe('');
  });

  it('wears no mark when it has none, only its word', () => {
    const plain = mount(UiSelectMark, { props: { word: 'Abierto' } });
    expect(plain.find('[data-part="mark"]').exists()).toBe(false);
    expect(plain.text()).toBe('Abierto');
  });
});
