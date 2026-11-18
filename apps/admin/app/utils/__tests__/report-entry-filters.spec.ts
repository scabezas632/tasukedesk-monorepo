import { describe, expect, it } from 'vitest';
import { aliasChoices, entryFilterParams, groupChoices } from '../report-entry-filters';

const t = (key: string, params?: Record<string, unknown>): string => (params === undefined ? key : `${key}:${String(params['label'])}/${String(params['group'])}`);
const portal = { groupId: 'g1', groupName: 'Portal' };
const ALIASES = [
  { id: 'a1', label: 'Algo no funciona', available: true, ...portal },
  { id: 'a2', label: 'Quiero aprender', available: false, ...portal },
  { id: 'a3', label: 'Incidencia', available: true, groupId: 'g2', groupName: 'Socios' },
];

// ADR-0116 §15: the report filters of a product, by group and by alias, from the aliases that point at it.
describe('the group and alias filters of a report', () => {
  it('offers every group once, in the order of its aliases, after «every group»', () => {
    expect(groupChoices(ALIASES, t)).toEqual([
      { value: '', label: 'analytics.entryFilters.allGroups' },
      { value: 'g1', label: 'Portal' },
      { value: 'g2', label: 'Socios' },
    ]);
  });

  it('offers the aliases of the chosen group, or of every group, named with their group and marked when unavailable', () => {
    expect(aliasChoices(ALIASES, 'g1', t)).toEqual([
      { value: '', label: 'analytics.entryFilters.allAliases' },
      { value: 'a1', label: 'analytics.entryFilters.aliasOption:Algo no funciona/Portal' },
      { value: 'a2', label: 'analytics.entryFilters.aliasUnavailable:Quiero aprender/Portal' },
    ]);
    expect(aliasChoices(ALIASES, '', t).map((choice) => choice.value)).toEqual(['', 'a1', 'a2', 'a3']);
  });

  it('sends only the filters chosen', () => {
    expect(entryFilterParams('', '')).toEqual({});
    expect(entryFilterParams('g1', '')).toEqual({ groupId: 'g1' });
    expect(entryFilterParams('g1', 'a1')).toEqual({ groupId: 'g1', aliasId: 'a1' });
  });
});
