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

  describe('with quick replies (ADR-0080 §6, §7)', () => {
    const offered = { id: 'r1', scope: 'PRODUCT', teamId: null, teamName: null, title: 'Reembolso', shortcut: 'reembolso', text: '', topicIds: [], usage: 'ANY', attachmentCount: 1, matchesTicketTopic: false };
    const rendered = {
      cannedResponseId: 'r1',
      text: 'Te devolvemos el dinero.',
      attachments: [{ id: 'c1', fileName: 'guia.pdf', size: 3, scanStatus: 'CLEAN' }],
      skipped: [{ fileName: 'virus.pdf', reason: 'INFECTED' }],
    };
    const field = (wrapper: ReturnType<typeof mount>) => wrapper.get('textarea').element as HTMLTextAreaElement;
    async function type(wrapper: ReturnType<typeof mount>, text: string, caret = text.length): Promise<void> {
      field(wrapper).value = text;
      field(wrapper).setSelectionRange(caret, caret);
      await wrapper.get('textarea').trigger('input');
      await flushPromises();
    }

    it('refuses before sending a copy that would take the reply over its 18 MB, and sends the others', async () => {
      const MIB = 1024 * 1024;
      const heavy = {
        ...rendered,
        attachments: [
          { id: 'c1', fileName: 'guia.pdf', size: 10 * MIB, scanStatus: 'CLEAN' },
          { id: 'c2', fileName: 'manual.pdf', size: 9 * MIB, scanStatus: 'CLEAN' },
        ],
        skipped: [],
      };
      (globalThis as Record<string, unknown>).$fetch = vi.fn().mockResolvedValueOnce({ items: [offered] }).mockResolvedValueOnce(heavy);
      const wrapper = mount(ReplyComposer, { props: { busy: false, ticketId: 't1' }, attachTo: document.body });
      await type(wrapper, 'Hola');
      await wrapper.get('[data-part="open-quick-replies"]').trigger('click');
      await flushPromises();
      await wrapper.get('[role="option"]').trigger('click');
      await flushPromises();
      expect(wrapper.get('[data-part="attachments"] [data-state="failed"]').text()).toContain('manual.pdf');
      expect(wrapper.get('[data-part="attachments"] [role="alert"]').text()).toContain('18 MB');
      await wrapper.get('form').trigger('submit');
      expect(wrapper.emitted('submit')?.[0]?.[1]).toEqual(['c1']);
      wrapper.unmount();
    });

    it('inserts the chosen reply at the caret, with its files in the draft, and sends them with the reply', async () => {
      const fetchMock = vi.fn().mockResolvedValueOnce({ items: [offered] }).mockResolvedValueOnce(rendered);
      (globalThis as Record<string, unknown>).$fetch = fetchMock;
      const wrapper = mount(ReplyComposer, { props: { busy: false, ticketId: 't1' }, attachTo: document.body });
      await type(wrapper, 'Hola Jane. Gracias', 10);
      await wrapper.get('[data-part="open-quick-replies"]').trigger('click');
      await flushPromises();
      expect(fetchMock).toHaveBeenCalledWith('/api/canned-responses?composer=CUSTOMER_REPLY&ticketId=t1');
      await wrapper.get('[role="option"]').trigger('click');
      await flushPromises();
      expect(fetchMock).toHaveBeenLastCalledWith('/api/canned-responses/r1/render', { method: 'POST', body: { composer: 'CUSTOMER_REPLY', ticketId: 't1' } });
      expect(field(wrapper).value).toBe('Hola Jane.Te devolvemos el dinero. Gracias');
      expect(field(wrapper).selectionStart).toBe(34);
      expect(wrapper.find('[data-part="quick-reply-picker"]').exists()).toBe(false);
      expect(wrapper.get('[data-part="attachments"]').text()).toContain('guia.pdf');
      expect(wrapper.get('[data-part="quick-reply-skipped"]').text()).toContain('virus.pdf: el antivirus lo bloqueó');
      await wrapper.get('form').trigger('submit');
      expect(wrapper.emitted('submit')).toEqual([['Hola Jane.Te devolvemos el dinero. Gracias', ['c1'], false]]);
      (wrapper.vm as unknown as { clear: () => void }).clear();
      await nextTick();
      expect(wrapper.find('[data-part="quick-reply-skipped"]').exists()).toBe(false);
      wrapper.unmount();
    });

    it('opens the picker with / and the shortcut at the start of a word, and puts the text in its place with Enter', async () => {
      const fetchMock = vi.fn().mockResolvedValueOnce({ items: [offered] }).mockResolvedValueOnce(rendered);
      (globalThis as Record<string, unknown>).$fetch = fetchMock;
      const wrapper = mount(ReplyComposer, { props: { busy: false, ticketId: 't1' }, attachTo: document.body });
      await type(wrapper, 'Hola /reem');
      expect(fetchMock).toHaveBeenCalledWith('/api/canned-responses?composer=CUSTOMER_REPLY&ticketId=t1&q=reem');
      const textarea = wrapper.get('textarea');
      expect(textarea.attributes('aria-controls')).toBe(wrapper.get('[role="listbox"]').attributes('id'));
      expect(textarea.attributes('aria-activedescendant')).toBe(wrapper.get('[role="option"]').attributes('id'));
      expect(wrapper.find('input[role="combobox"]').exists()).toBe(false);
      await textarea.trigger('keydown', { key: 'Enter' });
      await flushPromises();
      expect(field(wrapper).value).toBe('Hola Te devolvemos el dinero.');
      expect(wrapper.emitted('submit')).toBeUndefined();
      expect(textarea.attributes('aria-activedescendant')).toBeUndefined();
      wrapper.unmount();
    });

    it('closes the shortcut picker with Escape until the caret leaves that shortcut, and never on a slash inside a word', async () => {
      (globalThis as Record<string, unknown>).$fetch = vi.fn().mockResolvedValue({ items: [offered] });
      const wrapper = mount(ReplyComposer, { props: { busy: false, ticketId: 't1' }, attachTo: document.body });
      await type(wrapper, 'y/o');
      expect(wrapper.find('[data-part="quick-reply-picker"]').exists()).toBe(false);
      await type(wrapper, 'y/o /re');
      expect(wrapper.find('[data-part="quick-reply-picker"]').exists()).toBe(true);
      await wrapper.get('textarea').trigger('keydown', { key: 'Escape' });
      expect(wrapper.find('[data-part="quick-reply-picker"]').exists()).toBe(false);
      await type(wrapper, 'y/o /ree');
      expect(wrapper.find('[data-part="quick-reply-picker"]').exists()).toBe(false);
      await type(wrapper, 'y/o /ree /');
      expect(wrapper.find('[data-part="quick-reply-picker"]').exists()).toBe(true);
      wrapper.unmount();
    });

    it('offers no quick replies while the mailbox is read-only', () => {
      const wrapper = mount(ReplyComposer, { props: { busy: false, ticketId: 't1', locked: true } });
      expect(wrapper.get('[data-part="open-quick-replies"]').attributes('disabled')).toBeDefined();
    });
  });
});
