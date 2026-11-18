// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import es from '../../../../i18n/locales/es.json';
import ReportEntryFilters from '../ReportEntryFilters.vue';

const ALIASES = [
  { id: 'a1', label: 'Algo no funciona', groupId: 'g1', groupName: 'Portal', available: true },
  { id: 'a3', label: 'Incidencia', groupId: 'g2', groupName: 'Socios', available: true },
];
const filters = (props: Record<string, unknown> = {}) => mount(ReportEntryFilters, { props: { aliases: ALIASES, groupId: '', aliasId: '', idPrefix: 'csat', ...props } });

// ADR-0116 §15: the report filters by group and by alias, named only in the reports.
describe('ReportEntryFilters', () => {
  it('offers the groups and the aliases that point at the product, after «every group» and «every alias»', () => {
    const wrapper = filters();
    expect(wrapper.get('#csat-group').findAll('option').map((option) => option.text())).toEqual([es.analytics.entryFilters.allGroups, 'Portal', 'Socios']);
    expect(wrapper.get('#csat-alias').findAll('option').map((option) => option.attributes('value'))).toEqual(['', 'a1', 'a3']);
  });

  it('is not shown when no alias points at the product', () => {
    expect(filters({ aliases: [] }).find('[data-part="report-entry-filters"]').exists()).toBe(false);
  });

  it('drops the chosen alias when another group is chosen, and keeps it for its own group', async () => {
    const wrapper = filters({ aliasId: 'a1' });
    await wrapper.get('#csat-group').setValue('g2');
    expect(wrapper.emitted('update:groupId')?.at(-1)).toEqual(['g2']);
    expect(wrapper.emitted('update:aliasId')?.at(-1)).toEqual(['']);
    const same = filters({ aliasId: 'a1' });
    await same.get('#csat-group').setValue('g1');
    expect(same.emitted('update:aliasId')).toBeUndefined();
  });
});
