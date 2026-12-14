import { parseMessageMarkdown, toPlainText } from '@tasuke/sdk';
import { describe, expect, it } from 'vitest';
import { askedFields, missingFieldsText } from '../missing-fields-request';
import { ticketFieldsView } from '../ticket-custom-fields';
import { aCatalog, aField } from './custom-field-fixtures';

/** What the customer reads of a markdown text. */
const read = (markdown: string): string => {
  const parsed = parseMessageMarkdown(markdown);
  if (!parsed.ok) throw new Error('the text is not of the subset');
  return toPlainText(parsed.document);
};

describe('asking the customer for the missing fields (ADR-0145 §8)', () => {
  const missingOf = (...fields: ReturnType<typeof aField>[]) => ticketFieldsView([], aCatalog(fields), [], null).missing;

  it('asks only for what the customer fills: never the options of the product, its context, nor a value it suggests', () => {
    const missing = missingOf(
      aField({ id: 'f1', key: 'site', label: 'Obra', defaultRule: 'REQUIRED' }),
      aField({ id: 'f2', key: 'projectId', label: 'Proyecto', type: 'SELECT', source: 'HOST', defaultRule: 'REQUIRED' }),
      aField({ id: 'f3', key: 'browser', label: 'Navegador', fill: 'SUGGESTED', defaultRule: 'REQUIRED' }),
      aField({ id: 'f4', key: 'plans', label: 'Planos', type: 'FILE', defaultRule: 'REQUIRED' }),
      aField({ id: 'f5', key: 'notes', label: 'Notas', defaultRule: 'OPTIONAL' }),
    );
    expect(askedFields(missing)).toEqual(['Obra', 'Planos']);
  });

  it('asks for nothing when the agent is who fills everything that is missing', () => {
    expect(askedFields(missingOf(aField({ id: 'f2', key: 'projectId', label: 'Proyecto', type: 'SELECT', source: 'HOST', defaultRule: 'REQUIRED' })))).toEqual([]);
  });

  it('names the ticket and lists the fields, in the language of the customer', () => {
    expect(read(missingFieldsText(['Obra', 'Planos'], 'IBU-1', 'es'))).toBe('Hola, para avanzar con tu consulta IBU-1 necesitamos estos datos:\n\n- Obra\n- Planos\n\nPuedes enviarlos respondiendo a este correo.');
    expect(read(missingFieldsText(['Site'], 'IBU-1', 'en'))).toBe('Hi, to move forward with your request IBU-1 we need this information:\n\n- Site\n\nYou can send it by replying to this email.');
  });

  it('writes the name of a field as it is, whatever it has', () => {
    expect(read(missingFieldsText(['RUT *empresa* [x](https://example.com)', '  1. Nombre\n# de la obra  '], 'IBU-1', 'es'))).toContain('- RUT *empresa* [x](https://example.com)\n- 1. Nombre # de la obra\n');
  });
});
