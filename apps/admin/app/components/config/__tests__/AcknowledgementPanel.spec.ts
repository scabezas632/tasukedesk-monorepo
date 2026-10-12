// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';
import es from '../../../../i18n/locales/es.json';
import type { ConfigAction, ConfigOutcome } from '../../../utils/config-actions';
import AcknowledgementPanel from '../AcknowledgementPanel.vue';

const DEFAULT = 'Hola:\n\nRecibimos tu mensaje y lo registramos con el número {{ticket.number}}.\n\nEquipo de {{product.name}}';
const ok: ConfigOutcome = { ok: true };

function make(settings: { enabled: boolean; template: string | null; defaultTemplate: string } = { enabled: false, template: null, defaultTemplate: DEFAULT }, submit = vi.fn<(action: ConfigAction) => Promise<ConfigOutcome>>(() => Promise.resolve(ok))) {
  const wrapper = mount(AcknowledgementPanel, { props: { productId: 'p', productName: 'Acme', settings, submit }, attachTo: document.body });
  return { wrapper, submit };
}
type W = ReturnType<typeof make>['wrapper'];
const toggle = (wrapper: W) => wrapper.get('[data-part="ack-enabled"] input');
const template = (wrapper: W) => wrapper.get('[data-part="ack-template"] textarea');
const preview = (wrapper: W) => wrapper.get('[data-part="ack-preview"]');

describe('the acknowledgement editor of a product (ADR-0050 §3)', () => {
  it('starts off, explains when it is never sent, and previews the sender and the subject as the customer will see them', () => {
    const { wrapper } = make();
    expect((toggle(wrapper).element as HTMLInputElement).checked).toBe(false);
    expect(wrapper.get('[data-part="ack-not-sent"]').text()).toContain(es.config.acknowledgement.notSent.unauthenticated);
    expect(preview(wrapper).text()).toContain(es.config.replies.sample.team);
    expect(preview(wrapper).text()).toContain(`Re: ${es.config.acknowledgement.sample.subject}`);
    wrapper.unmount();
  });

  it('offers the default text in the product language and previews it with sample values', async () => {
    const { wrapper } = make();
    await wrapper.get('[data-part="ack-use-default"]').trigger('click');
    expect((template(wrapper).element as HTMLTextAreaElement).value).toBe(DEFAULT);
    expect(preview(wrapper).text()).toContain(`registramos con el número ${es.config.replies.sample.ticket}`);
    expect(preview(wrapper).text()).toContain('Equipo de Acme');
    wrapper.unmount();
  });

  it('inserts a field from the picker where the cursor is, without typing the braces', async () => {
    const { wrapper } = make();
    await template(wrapper).setValue('Hola  gracias');
    const area = template(wrapper).element as HTMLTextAreaElement;
    area.setSelectionRange(5, 5);
    const picker = wrapper.get('[data-part="ack-field-ticket.subject"]');
    expect(picker.text()).toBe(es.config.acknowledgement.field.ticketSubject);
    await picker.trigger('click');
    expect(area.value).toBe('Hola {{ticket.subject}} gracias');
    expect(preview(wrapper).text()).toContain(`Hola ${es.config.acknowledgement.sample.subject} gracias`);
    wrapper.unmount();
  });

  it('names a field the API would refuse and does not save', async () => {
    const { wrapper, submit } = make();
    await template(wrapper).setValue('Escribiste {{message.body}}');
    expect(wrapper.text()).toContain('message.body');
    expect(wrapper.get('[data-part="ack-save"]').attributes('disabled')).toBeDefined();
    await wrapper.get('form').trigger('submit');
    expect(submit).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  // The unit of the API (code points of the trimmed NFC text): no HTML maxlength, which counts UTF-16 units and would cut emoji short.
  it('measures the text as the API does, with no maxlength on the field', async () => {
    const { wrapper } = make();
    expect(template(wrapper).attributes('maxlength')).toBeUndefined();
    await template(wrapper).setValue('\u{1F600}'.repeat(2000));
    expect(wrapper.find('[data-part="ack-template"] [role="alert"], [data-part="ack-template"] .field__error').exists()).toBe(false);
    expect(wrapper.get('[data-part="ack-save"]').attributes('disabled')).toBeUndefined();
    await template(wrapper).setValue('e\u0301'.repeat(2001));
    expect(wrapper.text()).toContain(es.config.acknowledgement.templateTooLong.replace('{max}', '2000'));
    expect(wrapper.get('[data-part="ack-save"]').attributes('disabled')).toBeDefined();
    wrapper.unmount();
  });

  it('cannot be turned on without a text', async () => {
    const { wrapper, submit } = make();
    await toggle(wrapper).setValue(true);
    expect(wrapper.text()).toContain(es.config.acknowledgement.templateRequired);
    await wrapper.get('form').trigger('submit');
    expect(submit).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('saves the switch and the trimmed text', async () => {
    const { wrapper, submit } = make();
    await toggle(wrapper).setValue(true);
    await template(wrapper).setValue('  Ticket {{ticket.number}}  ');
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(submit).toHaveBeenCalledWith({ kind: 'acknowledgement.configure', productId: 'p', enabled: true, template: 'Ticket {{ticket.number}}' });
    wrapper.unmount();
  });

  it('shows what is configured', () => {
    const { wrapper } = make({ enabled: true, template: 'Ticket {{ticket.number}}', defaultTemplate: DEFAULT });
    expect((toggle(wrapper).element as HTMLInputElement).checked).toBe(true);
    expect((template(wrapper).element as HTMLTextAreaElement).value).toBe('Ticket {{ticket.number}}');
    wrapper.unmount();
  });
});
