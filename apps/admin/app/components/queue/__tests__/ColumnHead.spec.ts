// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import type { OrderHead } from '../../../utils/column-order';
import ColumnHead from '../ColumnHead.vue';

const make = (head?: OrderHead) => mount(ColumnHead, { props: { label: 'Asunto', head }, attachTo: document.createElement('tr') });

describe('the head of a column (ADR-0161 §5)', () => {
  it('is plain text where the column cannot order the list', () => {
    const wrapper = make();
    expect(wrapper.element.tagName).toBe('TH');
    expect(wrapper.attributes('scope')).toBe('col');
    expect(wrapper.attributes('aria-sort')).toBeUndefined();
    expect(wrapper.find('button').exists()).toBe(false);
    expect(wrapper.text()).toBe('Asunto');
  });

  it('is a button that says what a press would order by, and asks for it', async () => {
    const wrapper = make({ direction: 'none', next: 'subject', words: 'de la A a la Z' });
    expect(wrapper.attributes('aria-sort')).toBe('none');
    expect(wrapper.get('button').attributes('title')).toBe('Ordenar: de la A a la Z');
    expect(wrapper.find('svg').exists()).toBe(false);
    await wrapper.get('button').trigger('click');
    expect(wrapper.emitted('order')).toEqual([['subject']]);
  });

  it('says that the column orders the list, with an arrow and in words', () => {
    const wrapper = make({ direction: 'descending', next: 'triage', words: 'de la Z a la A' });
    expect(wrapper.attributes('aria-sort')).toBe('descending');
    expect(wrapper.get('button').attributes('title')).toBe('Ordenado: de la Z a la A');
    expect(wrapper.find('svg').exists()).toBe(true);
  });
});
