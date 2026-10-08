// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { nextTick } from 'vue';
import { describe, expect, it } from 'vitest';
import NoteComposer from '../NoteComposer.vue';

const make = (props: Record<string, unknown> = {}) => mount(NoteComposer, { props: { busy: false, ...props }, attachTo: document.body });

describe('the internal note composer', () => {
  it('is named as an internal note and says it does not reach the customer', () => {
    const wrapper = make();
    expect(wrapper.get('label').text()).toBe('Nota interna');
    expect(wrapper.get('[data-part="notice"]').text()).toBe('No sale al cliente');
    wrapper.unmount();
  });

  it('cannot be sent empty or blank', async () => {
    const wrapper = make();
    expect(wrapper.get('[data-part="submit"]').attributes('disabled')).toBeDefined();
    await wrapper.get('textarea').setValue('   \n ');
    expect(wrapper.get('[data-part="submit"]').attributes('disabled')).toBeDefined();
    wrapper.unmount();
  });

  it('sends the note, trimmed, when the button is pressed', async () => {
    const wrapper = make();
    await wrapper.get('textarea').setValue('  Pedir logs antes de escalar \n');
    expect(wrapper.get('[data-part="submit"]').attributes('disabled')).toBeUndefined();
    await wrapper.get('form').trigger('submit');
    expect(wrapper.emitted('submit')).toEqual([['Pedir logs antes de escalar']]);
    wrapper.unmount();
  });

  it('sends with Ctrl+Enter or Cmd+Enter, and Enter alone writes a new line', async () => {
    const wrapper = make();
    await wrapper.get('textarea').setValue('nota');
    await wrapper.get('textarea').trigger('keydown', { key: 'Enter' });
    expect(wrapper.emitted('submit')).toBeUndefined();
    await wrapper.get('textarea').trigger('keydown', { key: 'Enter', ctrlKey: true });
    await wrapper.get('textarea').trigger('keydown', { key: 'Enter', metaKey: true });
    expect(wrapper.emitted('submit')).toHaveLength(2);
    wrapper.unmount();
  });

  it('keeps what was typed while it is being sent, and empties only when told the note was added', async () => {
    const wrapper = make();
    await wrapper.get('textarea').setValue('nota');
    await wrapper.setProps({ busy: true });
    expect(wrapper.get('[data-part="submit"]').attributes('aria-busy')).toBe('true');
    expect((wrapper.get('textarea').element as HTMLTextAreaElement).value).toBe('nota');
    (wrapper.vm as unknown as { clear: () => void }).clear();
    await nextTick();
    expect((wrapper.get('textarea').element as HTMLTextAreaElement).value).toBe('');
    wrapper.unmount();
  });

  it('keeps to the 20,000 characters the API takes', () => {
    const wrapper = make();
    expect(wrapper.get('textarea').attributes('maxlength')).toBe('20000');
    wrapper.unmount();
  });
});
