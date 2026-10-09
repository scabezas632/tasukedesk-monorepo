import { describe, expect, it } from 'vitest';
import type { Company } from '@tasuke/sdk';
import { cleanCompanyName, cleanDomain, searchCompanies, sortedCompanies } from '../companies';

const company = (name: string, domains: string[] = []): Company => ({ id: name, name, domains });

describe('the name of a company', () => {
  it('is trimmed and has 1 to 200 characters', () => {
    expect(cleanCompanyName('  Acme ')).toEqual({ ok: true, value: 'Acme' });
    expect(cleanCompanyName('x'.repeat(200))).toMatchObject({ ok: true });
    expect(cleanCompanyName('   ')).toEqual({ ok: false, reason: 'EMPTY' });
    expect(cleanCompanyName('x'.repeat(201))).toEqual({ ok: false, reason: 'TOO_LONG' });
  });
});

describe('the domain of a company', () => {
  it('is trimmed and has 1 to 512 characters; whether it is a domain the API can take is the API\'s to say', () => {
    expect(cleanDomain(' acme.test ')).toEqual({ ok: true, value: 'acme.test' });
    expect(cleanDomain('')).toEqual({ ok: false, reason: 'EMPTY' });
    expect(cleanDomain('x'.repeat(513))).toEqual({ ok: false, reason: 'TOO_LONG' });
    expect(cleanDomain('gmail.com')).toMatchObject({ ok: true });
  });
});

describe('listing companies', () => {
  const all = [company('Zeta', ['zeta.test']), company('Árbol', ['arbol.test', 'bosque.test']), company('acme', [])];

  it('sorts by name, ignoring case and accents', () => {
    expect(sortedCompanies(all).map((c) => c.name)).toEqual(['acme', 'Árbol', 'Zeta']);
    expect(all.map((c) => c.name)).toEqual(['Zeta', 'Árbol', 'acme']); // the list it was given is not touched
  });

  it('finds by name or by any domain, ignoring case and accents', () => {
    expect(searchCompanies(all, 'arbol').map((c) => c.name)).toEqual(['Árbol']);
    expect(searchCompanies(all, 'BOSQUE').map((c) => c.name)).toEqual(['Árbol']);
    expect(searchCompanies(all, 'ACM').map((c) => c.name)).toEqual(['acme']);
    expect(searchCompanies(all, '  ').map((c) => c.name)).toEqual(['acme', 'Árbol', 'Zeta']);
    expect(searchCompanies(all, 'nada')).toEqual([]);
  });
});

// Product decision (2026-10-09): a company name is measured in characters (code points of the NFC form), as the API counts them.
describe('the length of a company name, in characters', () => {
  it('takes 200 characters outside the BMP and 200 composed accents, and refuses one more', () => {
    expect(cleanCompanyName('\u{1F600}'.repeat(200))).toMatchObject({ ok: true });
    expect(cleanCompanyName('\u{1F600}'.repeat(201))).toEqual({ ok: false, reason: 'TOO_LONG' });
    expect(cleanCompanyName('e\u0301'.repeat(200))).toEqual({ ok: true, value: '\u00e9'.repeat(200) });
  });
});
