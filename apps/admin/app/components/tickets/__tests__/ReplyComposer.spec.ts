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

  // ADR-0061 §8: the warning never blocks the reply, and never shows the address.
  it('warns that an earlier e-mail to the contact bounced, with the reason and the date, and still sends', async () => {
    const wrapper = mount(ReplyComposer, { props: { busy: false, ticketId: 't1', addressBounce: { bouncedAt: '2026-10-07T15:00:00.000Z', code: 'MAILBOX_FULL' } } });
    expect(wrapper.get('[data-part="address-bounced"]').text()).toMatch(/^Un correo anterior a este contacto rebotó \(la casilla del cliente está llena, .*2026\)/);
    await wrapper.get('textarea').setValue('Hola Jane');
    expect(wrapper.get('[data-part="send-reply"]').attributes('disabled')).toBeUndefined();
    await wrapper.get('form').trigger('submit');
    expect(wrapper.emitted('submit')).toEqual([['Hola Jane', [], false]]);
    expect(mount(ReplyComposer, { props: { busy: false, ticketId: 't1' } }).find('[data-part="address-bounced"]').exists()).toBe(false);
  });

  it('sends the trimmed text once, and takes an undone reply back to edit', async () => {
    const wrapper = mount(ReplyComposer, { props: { busy: false, ticketId: 't1' } });
    await wrapper.get('textarea').setValue('  Hola Jane  ');
    await wrapper.get('form').trigger('submit');
    await wrapper.get('form').trigger('submit');
    expect(wrapper.emitted('submit')).toEqual([['Hola Jane', [], false]]);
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
    expect(wrapper.emitted('submit')).toEqual([['', ['a1'], false]]);
    (wrapper.vm as unknown as { clear: () => void }).clear();
    await nextTick();
    expect(wrapper.findAll('[data-part="attachment-item"]')).toHaveLength(0);
  });

  it('does not send an empty reply', async () => {
    const wrapper = mount(ReplyComposer, { props: { busy: false, ticketId: 't1' } });
    await wrapper.get('form').trigger('submit');
    expect(wrapper.emitted('submit')).toBeUndefined();
  });

  // ADR-0058 §3: while the ticket has open escalations a delivered reply does not pause the customer's clock by its status, so the agent marks the reply that waits for the customer.
  it('offers «Esperar respuesta del cliente» only while the ticket has open escalations, and says what it does', () => {
    expect(mount(ReplyComposer, { props: { busy: false, ticketId: 't1' } }).find('[data-part="await-customer-reply"]').exists()).toBe(false);
    const wrapper = mount(ReplyComposer, { props: { busy: false, ticketId: 't1', offerAwaitMark: true } });
    const mark = wrapper.get('[data-part="await-customer-reply"]');
    expect(mark.get('label').text()).toBe('Esperar respuesta del cliente');
    const box = mark.get('input[type="checkbox"]');
    expect((box.element as HTMLInputElement).checked).toBe(false);
    const hint = wrapper.get(`#${box.attributes('aria-describedby') ?? 'none'}`);
    expect(hint.text()).toBe('El reloj del SLA se pausa desde que la respuesta se entrega hasta que el cliente vuelva a escribir.');
  });

  it('sends the mark only when it is checked, and starts the next reply without it', async () => {
    const wrapper = mount(ReplyComposer, { props: { busy: false, ticketId: 't1', offerAwaitMark: true } });
    await wrapper.get('textarea').setValue('Seguimos revisando');
    await wrapper.get('form').trigger('submit');
    await wrapper.setProps({ busy: true });
    await wrapper.setProps({ busy: false });
    await wrapper.get('[data-part="await-customer-reply"] input').setValue(true);
    await wrapper.get('textarea').setValue('¿Puedes enviarnos una captura?');
    await wrapper.get('form').trigger('submit');
    expect(wrapper.emitted('submit')).toEqual([['Seguimos revisando', [], false], ['¿Puedes enviarnos una captura?', [], true]]);
    (wrapper.vm as unknown as { clear: () => void }).clear();
    await nextTick();
    expect((wrapper.get('[data-part="await-customer-reply"] input').element as HTMLInputElement).checked).toBe(false);
  });

  it('never sends the mark once the escalations are closed, even if it was checked', async () => {
    const wrapper = mount(ReplyComposer, { props: { busy: false, ticketId: 't1', offerAwaitMark: true } });
    await wrapper.get('[data-part="await-customer-reply"] input').setValue(true);
    await wrapper.setProps({ offerAwaitMark: false });
    await wrapper.get('textarea').setValue('Hola');
    await wrapper.get('form').trigger('submit');
    expect(wrapper.emitted('submit')).toEqual([['Hola', [], false]]);
  });

  // R3-001: when the API refuses the mark (REPLY_MARK_NOT_APPLICABLE, the escalation was closed meanwhile), the agent unchecks it and sends the same text again.
  it('sends again without the mark once it is unchecked after a refusal', async () => {
    const wrapper = mount(ReplyComposer, { props: { busy: false, ticketId: 't1', offerAwaitMark: true } });
    await wrapper.get('textarea').setValue('¿Nos envías una captura?');
    await wrapper.get('[data-part="await-customer-reply"] input').setValue(true);
    await wrapper.get('form').trigger('submit');
    await wrapper.get('[data-part="await-customer-reply"] input').setValue(false);
    await wrapper.get('form').trigger('submit');
    expect(wrapper.emitted('submit')).toEqual([['¿Nos envías una captura?', [], true], ['¿Nos envías una captura?', [], false]]);
  });
});

