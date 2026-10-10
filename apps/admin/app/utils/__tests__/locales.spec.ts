import { describe, expect, it } from 'vitest';
import en from '../../../i18n/locales/en.json';
import es from '../../../i18n/locales/es.json';

/** The key paths of a catalog, with the text at each. */
function leaves(value: unknown, path = ''): Array<[string, string]> {
  if (typeof value === 'string') return [[path, value]];
  if (typeof value !== 'object' || value === null) return [];
  return Object.entries(value).flatMap(([key, child]) => leaves(child, path === '' ? key : `${path}.${key}`));
}

describe('the catalogs of words', () => {
  const spanish = leaves(es);
  const english = leaves(en);

  it('have the same keys in both languages, so no screen shows a key in the other', () => {
    expect(english.map(([key]) => key).sort()).toEqual(spanish.map(([key]) => key).sort());
  });

  it('have no empty text', () => {
    expect([...spanish, ...english].filter(([, text]) => text.trim() === '')).toEqual([]);
  });

  it('use the same placeholders in both languages', () => {
    const placeholders = (text: string): string[] => [...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1] ?? '').sort();
    const englishByKey = new Map(english);
    const different = spanish.filter(([key, text]) => JSON.stringify(placeholders(text)) !== JSON.stringify(placeholders(englishByKey.get(key) ?? '')));
    expect(different.map(([key]) => key)).toEqual([]);
  });

  it('call the role the administrator of the organization (ADR-0030), never of the platform', () => {
    expect(spanish.filter(([, text]) => /plataforma/i.test(text)).map(([key]) => key)).toEqual([]);
    expect(english.filter(([, text]) => /platform/i.test(text)).map(([key]) => key)).toEqual([]);
  });
});
