// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { nextTick } from 'vue';
import { describe, expect, it } from 'vitest';
import es from '../../../../i18n/locales/es.json';
import CopyAddressField from '../CopyAddressField.vue';

const field = (props: Record<string, unknown> = {}) => mount(CopyAddressField, { props: { label: 'Agregar a la copia', ...props } });

describe('the field that adds people to the copy (ADR-0141 §3, §4)', () => {
  it('is named by its label, with an «Agregar» button, and sends no form of its own', () => {
    const wrapper = field();
    expect(wrapper.get('input').attributes('type')).toBe('text');
    expect(wrapper.get('label').text()).toBe('Agregar a la copia');
    expect(wrapper.get('[data-part="copy-add"]').text()).toBe('Agregar');
    expect(wrapper.get('[data-part="copy-add"]').attributes('type')).toBe('button');
    expect(wrapper.find('form').exists()).toBe(false);
  });

  it('adds one address, or several separated by comma, normalized, with the button and with Enter', async () => {
    const wrapper = field();
    await wrapper.get('input').setValue(' Ana@Acme.example.com , bob@acme.example.com');
    await wrapper.get('[data-part="copy-add"]').trigger('click');
    expect(wrapper.emitted('add')).toEqual([[['ana@acme.example.com', 'bob@acme.example.com']]]);
    await wrapper.get('input').setValue('carol@acme.example.com');
    await wrapper.get('input').trigger('keydown', { key: 'Enter' });
    expect(wrapper.emitted('add')?.[1]).toEqual([['carol@acme.example.com']]);
  });

  it('keeps Enter from sending the reply that holds the field', async () => {
    const wrapper = field();
    await wrapper.get('input').setValue('carol@acme.example.com');
    const event = new KeyboardEvent('keydown', { key: 'Enter', cancelable: true, bubbles: true });
    wrapper.get('input').element.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
  });

  it('sends nothing for an empty field, and says an address is not valid before sending, tied to the field', async () => {
    const wrapper = field();
    await wrapper.get('[data-part="copy-add"]').trigger('click');
    expect(wrapper.emitted('add')).toBeUndefined();
    await wrapper.get('input').setValue('ana@acme.example.com, nope');
    await wrapper.get('[data-part="copy-add"]').trigger('click');
    expect(wrapper.emitted('add')).toBeUndefined();
    expect(wrapper.get('[data-part="error"]').text()).toBe(es.errors.INVALID_PARTICIPANT_ADDRESS);
    expect(wrapper.get('input').attributes('aria-invalid')).toBe('true');
    await wrapper.get('input').setValue('ana@acme.example.com');
    expect(wrapper.find('[data-part="error"]').exists()).toBe(false);
  });

  it('empties itself with reset(), and says the refusal of the API it is given', async () => {
    const wrapper = field({ error: 'errors.PARTICIPANT_IS_CONTACT' });
    expect(wrapper.get('[data-part="error"]').text()).toBe(es.errors.PARTICIPANT_IS_CONTACT);
    await wrapper.get('input').setValue('jane@acme.example.com');
    const handle = wrapper.vm as unknown as { reset: () => void };
    handle.reset();
    await nextTick();
    expect((wrapper.get('input').element as HTMLInputElement).value).toBe('');
  });
});
