import { describe, expect, it } from 'vitest';
import type { CustomFieldCatalogField, TicketCustomFieldValue } from '../../domain/ticket-custom-fields.js';
import { integrationCustomFieldsOf, plainFileNameOf } from '../integration-custom-fields.js';

const SECRET_TEXT = 'Canary text the customer typed';

describe('integrationCustomFieldsOf (ADR-0118 §12: what an integration may show of the values)', () => {
  const field = (fieldId: string, key: string, type: CustomFieldCatalogField['type'], override: Partial<CustomFieldCatalogField> = {}): CustomFieldCatalogField => ({
    fieldId,
    key,
    type,
    fill: 'MANUAL',
    archived: false,
    label: `Label ${key}`,
    sharedWithIntegrations: true,
    ...override,
  });
  const catalog: CustomFieldCatalogField[] = [
    field('f1', 'project', 'SELECT'),
    field('f2', 'notes', 'TEXT'),
    field('f3', 'urgent', 'CHECKBOX'),
    field('f4', 'seats', 'NUMBER'),
    field('f5', 'modules', 'MULTI_SELECT'),
    field('f6', 'secret', 'TEXT', { sharedWithIntegrations: false }),
    field('f7', 'pageVersion', 'TEXT', { fill: 'CONTEXT', trust: 'PAGE' }),
    field('f8', 'plan', 'NUMBER', { fill: 'CONTEXT', trust: 'TOKEN' }),
    field('f9', 'due', 'DATE'),
    { fieldId: 'f10', key: 'legacy', type: 'SELECT', fill: 'MANUAL', archived: false, label: 'Legacy' }, // a reader without the flag shares nothing
  ];
  const values: TicketCustomFieldValue[] = [
    { fieldId: 'f5', key: 'modules', type: 'MULTI_SELECT', fill: 'MANUAL', value: ['planos', 'costos'], label: ['Planos', 'Costos'] },
    { fieldId: 'f1', key: 'project', fill: 'MANUAL', value: 'obra-1', label: 'Obra Las Condes' },
    { fieldId: 'f2', key: 'notes', type: 'TEXT', fill: 'MANUAL', value: SECRET_TEXT },
    { fieldId: 'f3', key: 'urgent', type: 'CHECKBOX', fill: 'MANUAL', value: true },
    { fieldId: 'f4', key: 'seats', type: 'NUMBER', fill: 'MANUAL', value: 12.5 },
    { fieldId: 'f6', key: 'secret', type: 'TEXT', fill: 'MANUAL', value: 'never shared' },
    { fieldId: 'f7', key: 'pageVersion', type: 'TEXT', fill: 'CONTEXT', trust: 'PAGE', value: '4.2' },
    { fieldId: 'f8', key: 'plan', type: 'NUMBER', fill: 'CONTEXT', trust: 'TOKEN', value: 3 },
    { fieldId: 'f9', key: 'due', type: 'DATE', fill: 'MANUAL', value: '2026-12-01' },
    { fieldId: 'f10', key: 'legacy', fill: 'MANUAL', value: 'x', label: 'X' },
    { fieldId: 'gone', key: 'gone', type: 'TEXT', fill: 'MANUAL', value: 'a field the catalog no longer has' },
  ];

  it('gives, in catalog order, the label and the text of each value whose field is shared: option labels, a CHECKBOX in the language, the rest as stored, and whether a person wrote it', () => {
    expect(integrationCustomFieldsOf(catalog, values, 'es')).toEqual([
      { fieldId: 'f1', key: 'project', label: 'Label project', text: 'Obra Las Condes', type: 'SELECT' },
      { fieldId: 'f2', key: 'notes', label: 'Label notes', text: SECRET_TEXT, type: 'TEXT' },
      { fieldId: 'f3', key: 'urgent', label: 'Label urgent', text: 'Sí', type: 'CHECKBOX' },
      { fieldId: 'f4', key: 'seats', label: 'Label seats', text: '12.5', type: 'NUMBER' },
      { fieldId: 'f5', key: 'modules', label: 'Label modules', text: 'Planos, Costos', type: 'MULTI_SELECT' },
      { fieldId: 'f8', key: 'plan', label: 'Label plan', text: '3', type: 'NUMBER' },
      { fieldId: 'f9', key: 'due', label: 'Label due', text: '2026-12-01', type: 'DATE' },
    ]);
    expect(integrationCustomFieldsOf(catalog, values, 'en').find((v) => v.key === 'urgent')?.text).toBe('Yes');
  });

  it('never gives a value the page reported (trust PAGE decides and shows nothing, §8), by the catalog and by the value alike', () => {
    const relabelled = [field('f2', 'notes', 'TEXT')];
    expect(integrationCustomFieldsOf(relabelled, [{ fieldId: 'f2', key: 'notes', type: 'TEXT', fill: 'CONTEXT', trust: 'PAGE', value: 'forged' }], 'es')).toEqual([]);
  });

  it('gives nothing without a catalog', () => {
    expect(integrationCustomFieldsOf([], values, 'es')).toEqual([]);
  });

  describe('a FILE field (ADR-0143 §11)', () => {
    const files = field('f11', 'drawings', 'FILE', { maxFiles: 3 });
    const ids = ['00000000-0000-7000-8000-0000000000a1', '00000000-0000-7000-8000-0000000000a2'];
    const fileValue = (list: string[]): TicketCustomFieldValue => ({ fieldId: 'f11', key: 'drawings', type: 'FILE', fill: 'MANUAL', value: list });

    it('shows only how many files it holds, in the wording of a message\'s attachments, and never an id', () => {
      expect(integrationCustomFieldsOf([files], [fileValue(ids)], 'es')).toEqual([{ fieldId: 'f11', key: 'drawings', label: 'Label drawings', text: '2 adjuntos', type: 'FILE' }]);
      expect(integrationCustomFieldsOf([files], [fileValue([ids[0] as string])], 'en')[0]?.text).toBe('1 attachment');
      expect(JSON.stringify(integrationCustomFieldsOf([files], [fileValue(ids)], 'es'))).not.toContain('00000000');
    });

    it('shows nothing for a field that is not shared with integrations or holds no files, and leaves the other values as they were', () => {
      expect(integrationCustomFieldsOf([field('f11', 'drawings', 'FILE', { sharedWithIntegrations: false })], [fileValue(ids)], 'es')).toEqual([]);
      expect(integrationCustomFieldsOf([files], [fileValue([])], 'es')).toEqual([]);
      const plain = integrationCustomFieldsOf(catalog, values, 'es');
      expect(integrationCustomFieldsOf([...catalog, files], [...values, fileValue(ids)], 'es').filter((f) => f.type !== 'FILE')).toEqual(plain);
    });
  });

  describe('plainFileNameOf (ADR-0143 §10, ADR-0104 §4)', () => {
    it('turns control, format and line characters into one space and trims, leaving a plain name as it is', () => {
      expect(plainFileNameOf('plano\n\u202Egnp.exe\u0000final.png ')).toBe('plano gnp.exe final.png');
      expect(plainFileNameOf('factura 2026.pdf')).toBe('factura 2026.pdf');
    });
  });
});
