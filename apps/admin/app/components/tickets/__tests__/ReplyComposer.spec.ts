// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';
import { nextTick } from 'vue';
import ReplyComposer from '../ReplyComposer.vue';

describe('the reply composer (ADR-0008)', () => {
  it('says the customer will read it, and is not drawn as an internal note', () => {
    const wrapper = mount(ReplyComposer, { props: { busy: false, ticketId: 't1' } });
    expect(wrapper.get('label').text()).toBe('Responder al cliente · lo verá el cliente');
    expect(wrapper.classes()).not.toContain('composer');
  });

  it('sends the trimmed text once, and takes an undone reply back to edit', async () => {
    const wrapper = mount(ReplyComposer, { props: { busy: false, ticketId: 't1' } });
    await wrapper.get('textarea').setValue('  Hola Jane  ');
    await wrapper.get('form').trigger('submit');
    await wrapper.get('form').trigger('submit');
    expect(wrapper.emitted('submit')).toEqual([['Hola Jane', []]]);
    (wrapper.vm as unknown as { restore: (text: string) => void }).restore('Texto deshecho');
    await nextTick();
    expect((wrapper.get('textarea').element as HTMLTextAreaElement).value).toBe('Texto deshecho');
  });

  it('sends a reply that only carries a file (ADR-0049 §7), once the file arrived', async () => {
    (globalThis as Record<string, unknown>).$fetch = vi.fn().mockResolvedValue({ id: 'a1', filename: 'factura.pdf', contentType: 'application/pdf', size: 3, scanStatus: 'NOT_SCANNED' });
    const wrapper = mount(ReplyComposer, { props: { busy: false, ticketId: 't1' } });
    const input = wrapper.get('[data-part="attachment-input"]');
    Object.defineProperty(input.element, 'files', { value: [new File(['pdf'], 'factura.pdf')], configurable: true });
    await input.trigger('change');
    await flushPromises();
    expect(wrapper.get('[data-part="send-reply"]').attributes('disabled')).toBeUndefined();
    await wrapper.get('form').trigger('submit');
    expect(wrapper.emitted('submit')).toEqual([['', ['a1']]]);
    (wrapper.vm as unknown as { clear: () => void }).clear();
    await nextTick();
    expect(wrapper.findAll('[data-part="attachment-item"]')).toHaveLength(0);
  });

  it('does not send an empty reply', async () => {
    const wrapper = mount(ReplyComposer, { props: { busy: false, ticketId: 't1' } });
    await wrapper.get('form').trigger('submit');
    expect(wrapper.emitted('submit')).toBeUndefined();
  });
});
