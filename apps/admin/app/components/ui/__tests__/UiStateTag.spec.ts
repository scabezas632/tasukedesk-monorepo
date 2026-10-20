// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import es from '../../../../i18n/locales/es.json';
import UiStateTag from '../UiStateTag.vue';

/** DESIGN.md, the Word-And-Mark State Rule: a configuration state is a mark plus its word, never colour alone. */
describe('the state tag of a configuration card', () => {
  it('says each state in its word, beside its own mark', () => {
    for (const [state, word, mark] of [
      ['on', es.common.stateTag.on, 'dot'],
      ['off', es.common.stateTag.off, 'ring'],
      ['configured', es.common.stateTag.configured, 'check'],
    ] as const) {
      const tag = mount(UiStateTag, { props: { state } });
      expect(tag.get('[data-part="state-tag"]').attributes('data-state')).toBe(state);
      expect(tag.get('[data-part="state-word"]').text()).toBe(word);
      const markEl = tag.get('[data-part="state-mark"]');
      expect(markEl.attributes('data-mark')).toBe(mark);
      expect(markEl.attributes('aria-hidden')).toBe('true'); // the word says it; the mark only backs it
    }
  });

  it('takes the colour of its state only from the state tokens, green for on alone', () => {
    expect(mount(UiStateTag, { props: { state: 'on' } }).classes()).toContain('state-tag--on');
    expect(mount(UiStateTag, { props: { state: 'off' } }).classes()).toContain('state-tag--off');
  });
});
