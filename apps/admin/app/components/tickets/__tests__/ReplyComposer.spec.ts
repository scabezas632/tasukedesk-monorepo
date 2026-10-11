// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import { nextTick } from 'vue';
import ReplyComposer from '../ReplyComposer.vue';

describe('the reply composer (ADR-0008)', () => {
  it('says the customer will read it, and is not drawn as an internal note', () => {
    const wrapper = mount(ReplyComposer, { props: { busy: false } });
    expect(wrapper.get('label').text()).toBe('Responder al cliente · lo verá el cliente');
    expect(wrapper.classes()).not.toContain('composer');
  });

  it('sends the trimmed text once, and takes an undone reply back to edit', async () => {
    const wrapper = mount(ReplyComposer, { props: { busy: false } });
    await wrapper.get('textarea').setValue('  Hola Jane  ');
    await wrapper.get('form').trigger('submit');
    await wrapper.get('form').trigger('submit');
    expect(wrapper.emitted('submit')).toEqual([['Hola Jane']]);
    (wrapper.vm as unknown as { restore: (text: string) => void }).restore('Texto deshecho');
    await nextTick();
    expect((wrapper.get('textarea').element as HTMLTextAreaElement).value).toBe('Texto deshecho');
  });

  it('does not send an empty reply', async () => {
    const wrapper = mount(ReplyComposer, { props: { busy: false } });
    await wrapper.get('form').trigger('submit');
    expect(wrapper.emitted('submit')).toBeUndefined();
  });
});
