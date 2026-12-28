import { describe, expect, it } from 'vitest';
import { i18n } from '../../test-support/setup';
import { pages, summary } from '../../components/shirase/__tests__/status-page-fixtures';
import { cleanSlug, componentsWords, countsLine, previewPath, shownAddress, statusPageRows, zoneWords } from '../status-pages';

const t = i18n.global.t;

describe('the public status pages, as the panel reads them', () => {
  it('lists the general page first, and then that of each system in their order', () => {
    expect(statusPageRows(pages()).map(({ key, name }) => [key, name])).toEqual([['general', null], ['g1', 'iBuilder'], ['g2', 'IConstruye'], ['g3', 'Agilice']]);
  });

  it('shows an address without its protocol, nor the slash that ends a domain alone, and opens the preview of a page by its name in the API', () => {
    expect(shownAddress('https://desk.example.test/v1/public/status/ibuilder')).toBe('desk.example.test/v1/public/status/ibuilder');
    expect(shownAddress('http://localhost:3000/v1/public/status/http://x')).toBe('localhost:3000/v1/public/status/http://x');
    expect(['https://status.example.test/', 'https://status.example.test/ibuilder', 'https://desk.example.test/v1/public/status/'].map(shownAddress)).toEqual(['status.example.test', 'status.example.test/ibuilder', 'desk.example.test/v1/public/status/']);
    expect([previewPath('general'), previewPath('g1')]).toEqual(['/api/status-pages/general/preview', '/api/status-pages/g1/preview']);
  });

  it.each([
    ['America/Santiago', 'es', 'hora de Chile'],
    ['America/Santiago', 'en', 'Chile Time'],
    ['America/Bogota', 'es', 'hora de Colombia'],
    ['UTC', 'es', 'UTC'],
  ])('says the zone %s in %s as the pages will', (zone, locale, words) => {
    expect(zoneWords(zone, locale)).toBe(words);
  });

  it('leaves as it is a zone that the browser does not know', () => {
    expect(zoneWords('Mars/Olympus_Mons', 'es')).toBe('Mars/Olympus_Mons');
  });

  it('counts what a page has, and its bulletins only when there are some open', () => {
    expect(countsLine(summary({ openCount: 1 }), t)).toBe('3 componentes · 1 comunicado abierto');
    expect(countsLine(summary({ components: ['Ingreso'], openCount: 2 }), t)).toBe('1 componente · 2 comunicados abiertos');
    expect(countsLine(summary({ closedCount: 4 }), t)).toBe('3 componentes');
  });

  it('names the components in one sentence, and counts the rest of a long list', () => {
    expect(componentsWords(['Ingreso', 'Asistencia', 'App Onsite'], 'es', t)).toBe('Ingreso, Asistencia y App Onsite');
    expect(componentsWords(['1', '2', '3', '4', '5', '6', '7'], 'es', t)).toBe('1, 2, 3, 4, 5, 6 y 7');
    expect(componentsWords(['1', '2', '3', '4', '5', '6', '7', '8'], 'es', t)).toBe('1, 2, 3, 4, 5, 6 y 2 más');
  });

  it('takes an address as it is typed, in lower case and without spaces around', () => {
    expect([' iBuilder ', 'obras-2026', 'a'].map(cleanSlug)).toEqual(['ibuilder', 'obras-2026', 'a']);
    expect(['', '  ', '-obras', 'obras-', 'mis obras', 'días', 'a/b', 'x'.repeat(61)].map(cleanSlug)).toEqual(Array.from({ length: 8 }, () => undefined));
  });
});
