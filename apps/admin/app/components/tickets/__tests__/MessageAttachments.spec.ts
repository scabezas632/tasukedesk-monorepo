// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Attachment } from '@tasuke/sdk';
import es from '../../../../i18n/locales/es.json';
import MessageAttachments from '../MessageAttachments.vue';

const file = (id: string, overrides: Partial<Attachment> = {}): Attachment => ({ id, filename: `${id}.pdf`, contentType: 'application/pdf', size: 1024, scanStatus: 'CLEAN', expiredAt: null, ...overrides });
const make = (props: Record<string, unknown>) => mount(MessageAttachments, { props: { ticketId: 't1', attachments: [], ...props } });

describe('the files of a message', () => {
  it('lists each file as a link through the BFF, with its size, as before', () => {
    const wrapper = make({ attachments: [file('a')] });
    expect(wrapper.get('[data-part="attachment-download"]').attributes('href')).toBe('/api/tickets/t1/attachments/a');
    expect(wrapper.text()).toContain('1 KB');
    expect(wrapper.find('[data-part="attachment-field"]').exists()).toBe(false);
  });

  // ADR-0143 §4: a file of the first message that is in a FILE field says which one.
  it('tags a file that is in a FILE field with the label of that field, and only that one', () => {
    const wrapper = make({ attachments: [file('a', { customFieldId: 'f1' }), file('b')], fieldLabelOf: (id: string) => (id === 'f1' ? 'Factura' : undefined) });
    const tags = wrapper.findAll('[data-part="attachment-field"]');
    expect(tags.map((tag) => tag.text())).toEqual(['Factura']);
    expect(tags[0]!.attributes('title')).toBe(es.tickets.attachments.inField.replace('{field}', 'Factura'));
  });

  it('does not tag a file whose field the catalog does not know', () => {
    expect(make({ attachments: [file('a', { customFieldId: 'gone' })], fieldLabelOf: () => undefined }).find('[data-part="attachment-field"]').exists()).toBe(false);
  });

  // ADR-0193 §4: a file the antivirus could not look into goes through, with a warning next to its name that is there before anyone downloads it.
  it('warns about a file the antivirus could not check, and still offers it', () => {
    const wrapper = make({ attachments: [file('a', { scanStatus: 'UNSCANNABLE' })] });
    const link = wrapper.get('[data-part="attachment-download"]');
    const notice = wrapper.get('[data-part="attachment-unscannable"]');
    expect(link.text()).toBe('a.pdf');
    expect(notice.text()).toContain('No se pudo analizar');
    expect(notice.text()).toContain('El antivirus no pudo revisar este archivo. Ábrelo solo si confías en quien lo envió.');
    expect(link.attributes('aria-describedby')).toBe(notice.attributes('id'));
  });

  it('does not open by itself the preview of an image the antivirus could not check', () => {
    const wrapper = make({ attachments: [file('a', { scanStatus: 'UNSCANNABLE', contentType: 'image/png', filename: 'a.png' })] });
    expect(wrapper.find('[data-part="attachment-thumbnail"]').exists()).toBe(false);
  });

  it.each(['CLEAN', 'NOT_SCANNED', 'PENDING', 'INFECTED'] as const)('warns of nothing about a file %s', (scanStatus) => {
    expect(make({ attachments: [file('a', { scanStatus })] }).find('[data-part="attachment-unscannable"]').exists()).toBe(false);
  });

  // ADR-0195 §1: nobody downloads a file the antivirus could not look into without being told what it is and saying yes.
  describe('downloading a file the antivirus could not check', () => {
    afterEach(() => vi.unstubAllGlobals());
    const open = (overrides: Partial<Attachment> = {}) => {
      const fetched = vi.fn(() => Promise.resolve(new Response('{}', { status: 410, headers: { 'content-type': 'application/problem+json' } })));
      vi.stubGlobal('fetch', fetched);
      const wrapper = make({ attachments: [file('a', { scanStatus: 'UNSCANNABLE', ...overrides })] });
      return { wrapper, fetched, dialog: () => wrapper.find<HTMLDialogElement>('dialog') };
    };

    it('asks first, naming the file, and downloads nothing until the agent says so', async () => {
      const { wrapper, fetched, dialog } = open();
      await wrapper.get('[data-part="attachment-download"]').trigger('click');
      expect(dialog().element.open).toBe(true);
      expect(dialog().text()).toContain('¿Descargar un archivo sin revisar?');
      expect(dialog().text()).toContain('a.pdf');
      expect(fetched).not.toHaveBeenCalled();
    });

    it('downloads it through the BFF once the agent says so, and closes the question', async () => {
      const { wrapper, fetched, dialog } = open();
      await wrapper.get('[data-part="attachment-download"]').trigger('click');
      await wrapper.get('[data-part="unscannable-download"]').trigger('click');
      expect(fetched.mock.calls.map(([url]: unknown[]) => url)).toEqual(['/api/tickets/t1/attachments/a']);
      expect(dialog().element.open).toBe(false);
    });

    it('downloads nothing when the agent thinks better of it, and asks again the next time', async () => {
      const { wrapper, fetched, dialog } = open();
      await wrapper.get('[data-part="attachment-download"]').trigger('click');
      await wrapper.get('[data-part="unscannable-cancel"]').trigger('click');
      expect(dialog().element.open).toBe(false);
      await wrapper.get('[data-part="attachment-download"]').trigger('click');
      expect(dialog().element.open).toBe(true);
      expect(fetched).not.toHaveBeenCalled();
    });

    it('has no address to open in another tab, which would skip the question', () => {
      const { wrapper } = open();
      expect(wrapper.find('a').exists()).toBe(false);
      expect(wrapper.html()).not.toContain('/api/tickets/t1/attachments/a');
    });

    it.each(['CLEAN', 'NOT_SCANNED'] as const)('asks nothing about a file %s', async (scanStatus) => {
      const { wrapper, fetched, dialog } = open({ scanStatus });
      await wrapper.get('[data-part="attachment-download"]').trigger('click');
      expect(fetched).toHaveBeenCalledOnce();
      expect(dialog().exists()).toBe(false);
    });
  });

  it('names its list by the label given, the files of the message otherwise', () => {
    expect(make({ attachments: [file('a')] }).get('ul').attributes('aria-label')).toBe(es.tickets.attachments.ofMessage);
    expect(make({ attachments: [file('a')], label: 'Archivos de Factura' }).get('ul').attributes('aria-label')).toBe('Archivos de Factura');
  });
});
