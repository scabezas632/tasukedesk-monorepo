import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import en from '../../../i18n/locales/en.json';
import es from '../../../i18n/locales/es.json';

/** The key paths of a catalog, with the text at each. */
function leaves(value: unknown, path = ''): Array<[string, string]> {
  if (typeof value === 'string') return [[path, value]];
  if (typeof value !== 'object' || value === null) return [];
  return Object.entries(value).flatMap(([key, child]) => leaves(child, path === '' ? key : `${path}.${key}`));
}

/** The components and pages of the panel, their specs left out. */
const APP = fileURLToPath(new URL('../../', import.meta.url));
function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === '__tests__' ? [] : sources(path);
    return entry.name.endsWith('.vue') ? [path] : [];
  });
}
/** The `<list>` of every `'<list>.empty.title'` key a component or page renders (inside `t(…)` or a choice between two keys): the empty states the panel shows, read from the code instead of a list kept by hand. */
const renderedEmptyStates = [...new Set(['components', 'pages'].flatMap((dir) => sources(join(APP, dir))).flatMap((file) => [...readFileSync(file, 'utf8').matchAll(/'([\w.]+)\.empty\.title'/g)].map((match) => match[1] ?? '')))].sort();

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

  /** The lists an administrator fills (registries): empty means nothing was created yet, said one way everywhere. A filter or a search with no match keeps its own words. */
  it('say that nothing was created yet in one way, «Aún no hay …» and «No … yet»', () => {
    const registries = ['config.automations', 'config.formFields', 'config.teams', 'config.topics', 'config.tags', 'config.companies', 'config.quickReplies', 'config.sla.companies', 'platform.products', 'platform.productGroups', 'platform.productGroups.members', 'platform.productGroups.aliases', 'platform.agents', 'platform.keys', 'platform.personalAccessTokens', 'platform.providers', 'mailboxes', 'contacts', 'organizationFields', 'dojo.articles', 'dojo.courses', 'dojo.paths', 'shirase.bulletins', 'shirase.monitoring.services'];
    // The empty states that are not a registry: a queue, a history, a report period, a setting that is off or a choice of where to start says what it shows, not that nothing was created.
    const others = ['analytics.timeInStatus', 'companies.contacts', 'companies.history', 'config.identity', 'config.satisfactionReport', 'contacts.history', 'platform.productGroups.identity', 'shirase.monitoring', 'triageQueue'];
    // Every empty state the panel renders is one or the other, so a new registry cannot skip the rule and a renamed one cannot keep a stale key here.
    expect(renderedEmptyStates).toEqual([...registries, ...others].sort());
    const spanishByKey = new Map(spanish);
    const englishByKey = new Map(english);
    expect(registries.filter((key) => !(spanishByKey.get(`${key}.empty.title`) ?? '').startsWith('Aún no hay '))).toEqual([]);
    expect(registries.filter((key) => !/^No .+ yet$/.test(englishByKey.get(`${key}.empty.title`) ?? ''))).toEqual([]);
  });
});
