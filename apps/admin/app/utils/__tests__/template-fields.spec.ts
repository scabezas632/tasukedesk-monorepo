import { describe, expect, it } from 'vitest';
import { fillTemplate, insertField, templateTooLong, unknownTemplateFields } from '../template-fields';

describe('the templates of the automatic notices to the customer (ADR-0050 §2, ADR-0053 §2)', () => {
  it('fills the allowed fields in one pass, however each is written, and leaves any other as written', () => {
    expect(fillTemplate('{{ a }} {{b}} {{c}}', { a: 'A', b: '{{a}}' })).toBe('A {{a}} {{c}}');
    expect(fillTemplate('{{toString}}', { a: 'A' })).toBe('{{toString}}');
  });

  it('names the fields outside the allowed ones, in the order they appear', () => {
    expect(unknownTemplateFields('{{x}} {{ a }} {{y}}', ['a'])).toEqual(['x', 'y']);
  });

  it('counts a limit in characters of the trimmed NFC text', () => {
    expect(templateTooLong('\u{1F600}'.repeat(10), 10)).toBe(false);
    expect(templateTooLong(`  ${'x'.repeat(10)}  `, 10)).toBe(false);
    expect(templateTooLong('é'.repeat(11), 10)).toBe(true);
  });

  it('inserts a field where the cursor is, so nobody has to type the braces', () => {
    expect(insertField('Hola  gracias', 'ticket.number', 5)).toEqual({ text: 'Hola {{ticket.number}} gracias', caret: 22 });
    expect(insertField('Hola ', 'product.name', undefined)).toEqual({ text: 'Hola {{product.name}}', caret: 21 });
    expect(insertField('Hola ', 'product.name', 99)).toEqual({ text: 'Hola {{product.name}}', caret: 21 });
  });

  it('keeps an inserted field apart from the word before it, and only from a word', () => {
    expect(insertField('Hola, gracias', 'contact.firstName', 4)).toEqual({ text: 'Hola {{contact.firstName}}, gracias', caret: 26 });
    expect(insertField('Hola,', 'contact.firstName', undefined).text).toBe('Hola, {{contact.firstName}}');
    for (const before of ['', 'Hola\n', '(', '¿', '#', '«', 'https://desk.example/']) expect(insertField(before, 'ticket.number', undefined).text).toBe(`${before}{{ticket.number}}`);
  });
});
