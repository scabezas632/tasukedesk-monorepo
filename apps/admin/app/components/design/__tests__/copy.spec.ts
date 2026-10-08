import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import en from '../../../../i18n/locales/en.json';
import es from '../../../../i18n/locales/es.json';
import { SECTIONS } from '../sections';

const here = new URL('../', import.meta.url);
const sources = [...readdirSync(here).filter((file) => file.endsWith('.vue')).map((file) => new URL(file, here)), new URL('../../../pages/_design.vue', import.meta.url)].map((url) => readFileSync(url, 'utf8'));

const flatten = (node: unknown, prefix = ''): string[] =>
  typeof node === 'object' && node !== null ? Object.entries(node).flatMap(([key, value]) => flatten(value, `${prefix}${prefix ? '.' : ''}${key}`)) : [prefix];
const keys = (catalog: unknown): Set<string> => new Set(flatten(catalog));

describe('the copy of the component catalog', () => {
  it('has the same keys in Spanish and in English under design', () => {
    const only = (a: Record<string, unknown>, b: Record<string, unknown>): string[] => [...keys(a['design'])].filter((key) => !keys(b['design']).has(key));
    expect(only(es, en)).toEqual([]);
    expect(only(en, es)).toEqual([]);
  });

  it('has every key the components name, and a title and a text for every section', () => {
    const have = keys(es);
    const used = sources.flatMap((source) => [...source.matchAll(/\bt\('(design\.[\w.]+)'/g)].map((match) => match[1]!));
    expect(used.length).toBeGreaterThan(40);
    expect(used.filter((key) => !have.has(key))).toEqual([]);
    for (const { id } of SECTIONS) {
      expect(have.has(`design.sections.${id}.title`), id).toBe(true);
      expect(have.has(`design.sections.${id}.text`), id).toBe(true);
    }
  });
});
