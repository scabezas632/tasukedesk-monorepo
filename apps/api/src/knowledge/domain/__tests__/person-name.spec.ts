import { describe, expect, it } from 'vitest';
import { MAX_PERSON_NAME, personNameOf } from '../person-name.js';

/** ADR-0170 §7, §10: how a certificate and the list of a company name somebody. */
describe('personNameOf', () => {
  it.each([
    ['as it was sent, but for the spaces around it', '  Ana Pérez ', 'Ana Pérez'],
    ['with a sign that is not of an address', 'Ana @ Acme', 'Ana @ Acme'],
    ['with a company after the sign', 'Ana Pérez @ Acme S.A.', 'Ana Pérez @ Acme S.A.'],
    ['in the letters it was written with', 'Ａｎａ Pérez', 'Ａｎａ Pérez'],
    ['as long as that of a contact may be', 'a'.repeat(MAX_PERSON_NAME), 'a'.repeat(MAX_PERSON_NAME)],
  ])('is the name %s', (_, raw, name) => {
    expect(personNameOf(raw)).toBe(name);
  });

  it.each([
    ['an address', 'ana.perez@constructora.example'],
    ['a name with an address', 'Ana Pérez <ana.perez@constructora.example>'],
    ['an address with spaces around its sign', 'ana.perez @ constructora.example'],
    ['an address with a space after its sign', 'ana.perez@ constructora.example'],
    ['an address with a wide sign', 'ana.perez\uFF20constructora.example'],
    ['an address with a small sign', 'ana.perez\uFE6Bconstructora.example'],
    ['an address with a wide point', 'ana.perez @ constructora\uFF0Eexample'],
    ['nothing', '  '],
    ['nothing that can be seen', '\u200B'],
    ['signs alone', '- . -'],
    ['two lines', 'Ana\nPérez'],
    ['longer than that of a contact may be', 'a'.repeat(MAX_PERSON_NAME + 1)],
  ])('is not known when what is sent is %s', (_, raw) => {
    expect(personNameOf(raw)).toBeUndefined();
  });
});
