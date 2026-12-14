import { describe, expect, it } from 'vitest';
import type { CustomFieldDefinition, CustomFieldFormEntry } from '../../domain/ticket-custom-fields.js';
import { missingCustomerFieldsOf, missingFieldsText } from '../missing-customer-fields.js';
import type { CustomFieldFormQuery } from '../ports/custom-field-form.directory.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const TOPIC = '00000000-0000-7000-8000-0000000000a5';

const field = (definition: Partial<CustomFieldDefinition> & { readonly label: string }, key = 'invoice'): CustomFieldFormEntry => ({
  fieldId: '00000000-0000-7000-8000-00000000f101',
  key,
  type: definition.type ?? 'TEXT',
  fill: 'MANUAL',
  rule: 'REQUIRED',
  visibleToCustomer: true,
  definition: { help: null, type: 'TEXT', options: [], ...definition },
});

/** ADR-0145 §2: what `{{ticket.missingFields}}` says: only what the admin wrote for the customer, one line per field. */
describe('missingFieldsText', () => {
  it('names each field in its own line, with its help when it has one, in the order given', () => {
    expect(missingFieldsText([field({ label: 'Número de factura', help: 'está arriba a la derecha del documento' }), field({ label: 'Fecha de pago' })], 'es')).toBe(
      '- Número de factura: está arriba a la derecha del documento\n- Fecha de pago',
    );
  });

  it.each<[string, Partial<CustomFieldDefinition>, string, string]>([
    ['one file of any type', { maxFiles: 1 }, '- Copia: 1 archivo', '- Copia: 1 file'],
    ['several files of two categories', { maxFiles: 3, accepts: ['IMAGE', 'PDF'] }, '- Copia: hasta 3 archivos, imágenes o PDF', '- Copia: up to 3 files, images or PDF'],
    ['a file with help', { maxFiles: 2, accepts: ['VIDEO'], help: 'que se vea el daño' }, '- Copia: que se vea el daño (hasta 2 archivos, videos)', '- Copia: que se vea el daño (up to 2 files, videos)'],
    ['a field without a limit of its own', { accepts: [] }, '- Copia: 1 archivo', '- Copia: 1 file'],
  ])('says how many files and of what type for %s', (_, definition, es, en) => {
    const file = field({ label: 'Copia', type: 'FILE', ...definition });
    expect(missingFieldsText([file], 'es')).toBe(es);
    expect(missingFieldsText([file], 'en')).toBe(en);
  });

  it('keeps one line per field when its name or its help has line breaks', () => {
    expect(missingFieldsText([field({ label: 'Daño\n del equipo', help: 'qué pasó\n\ny cuándo ' })], 'es')).toBe('- Daño del equipo: qué pasó y cuándo');
  });

  it('names a field by its key when the form answers no definition of it', () => {
    const bare: CustomFieldFormEntry = { fieldId: '00000000-0000-7000-8000-00000000f102', key: 'invoiceNumber', type: 'TEXT', fill: 'MANUAL', rule: 'REQUIRED', visibleToCustomer: true };
    expect(missingFieldsText([bare], 'es')).toBe('- invoiceNumber');
  });
});

describe('missingCustomerFieldsOf', () => {
  const asked: CustomFieldFormQuery[] = [];
  const forms = { formOf: (query: CustomFieldFormQuery) => (asked.push(query), Promise.resolve({ fields: [field({ label: 'Factura' }), { ...field({ label: 'Obra' }, 'projectId'), source: 'HOST' as const }] })) };

  it('asks for the form with the topic and the values of the ticket, and answers only what the customer is asked for', async () => {
    const missing = await missingCustomerFieldsOf(forms, { productId: PRODUCT, topicId: TOPIC, customFields: [{ fieldId: 'other', key: 'kind', fill: 'MANUAL', value: 'damage' }] });
    expect(missing.map((entry) => entry.key)).toEqual(['invoice']);
    expect(asked).toEqual([{ productId: PRODUCT, topicId: TOPIC, values: { kind: 'damage' }, hostOptions: 'LABELLED' }]);
  });

  it('answers none for a ticket without a product', async () => {
    expect(await missingCustomerFieldsOf(forms, { productId: null, topicId: null, customFields: [] })).toEqual([]);
  });
});
