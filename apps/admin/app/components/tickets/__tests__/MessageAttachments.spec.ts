// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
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

  it('names its list by the label given, the files of the message otherwise', () => {
    expect(make({ attachments: [file('a')] }).get('ul').attributes('aria-label')).toBe(es.tickets.attachments.ofMessage);
    expect(make({ attachments: [file('a')], label: 'Archivos de Factura' }).get('ul').attributes('aria-label')).toBe('Archivos de Factura');
  });
});
