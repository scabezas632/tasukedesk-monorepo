// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import type { LearningPathListItem } from '@tasuke/sdk';
import es from '../../../../i18n/locales/es.json';
import { EVERY_PATH } from '../../../utils/learning-paths';
import type { LearningPathFilters } from '../../../utils/learning-paths';
import LearningPathList from '../LearningPathList.vue';

const copy = es.dojo.paths;
const NuxtLink = { props: ['to'], template: '<a :href="String(to)"><slot /></a>' };
const path = (id: string, title: string, overrides: Partial<LearningPathListItem> = {}): LearningPathListItem => ({ id, title, status: 'PUBLISHED', articleIds: ['x1', 'x2'], finishers: 4, updatedAt: '2026-12-24T12:00:00.000Z', updatedBy: { agentId: 'a1', displayName: 'Ana' }, ...overrides });

function make(paths: LearningPathListItem[], filters: Partial<LearningPathFilters> = {}) {
  const wrapper = mount(LearningPathList, {
    props: { paths, productName: 'Mesa de ayuda', filters: { ...EVERY_PATH, ...filters }, 'onUpdate:filters': (next: LearningPathFilters) => void wrapper.setProps({ filters: next }) },
    global: { stubs: { NuxtLink } },
  });
  return wrapper;
}
const titles = (wrapper: ReturnType<typeof make>): string[] => wrapper.findAll('[data-part="path-title"]').map((link) => link.text());

describe('the list of learning paths (ADR-0170 §5, §9)', () => {
  it('says of each its state in words, how many articles it has, how many people completed it, and who edited it last', () => {
    const wrapper = make([path('r1', 'Primeros pasos'), path('r2', 'Cobros', { status: 'DRAFT', articleIds: [], finishers: 0, updatedBy: null })]);
    const cells = wrapper.findAll('[data-part="path"]').map((row) => row.findAll('td').map((cell) => cell.text()));
    expect(cells[0]!.slice(0, 4)).toEqual(['Primeros pasos', copy.status.PUBLISHED, '2', '4']);
    expect(cells[0]![4]).toMatch(/24 dic 2026, \d\d:\d\d, Ana/);
    expect(cells[1]!.slice(0, 4)).toEqual(['Cobros', copy.status.DRAFT, '0', '0']);
    expect(wrapper.get('[data-part="path-title"]').attributes('href')).toBe('/dojo/paths/r1');
    // On a phone each value is read beside the name of its column.
    expect(wrapper.findAll('[data-part="path"]')[0]!.findAll('td').map((cell) => cell.attributes('data-label'))).toEqual(Object.values(copy.columns));
  });

  it('finds by title and by state, leaves the archived ones for who asks for them, and says when nothing matches', async () => {
    const all = [path('r1', 'Primeros pasos'), path('r2', 'Facturación', { status: 'DRAFT' }), path('r3', 'Vieja', { status: 'ARCHIVED' })];
    const wrapper = make(all);
    expect(titles(wrapper)).toEqual(['Primeros pasos', 'Facturación']);
    await wrapper.get('[data-part="paths-search"] input').setValue('facturacion');
    expect(titles(wrapper)).toEqual(['Facturación']);
    await wrapper.get('[data-part="paths-search"] input').setValue('nada');
    expect(wrapper.text()).toContain(copy.noMatch);
    await wrapper.get('[data-part="paths-search"] input').setValue('');
    await wrapper.get('[data-part="paths-state"] select').setValue('ARCHIVED');
    expect(titles(wrapper)).toEqual(['Vieja']);
  });

  it('says what a path is for where there is none yet', () => {
    expect(make([]).text()).toContain('Arma la primera de Mesa de ayuda');
    expect(make([]).find('[data-part="paths-search"]').exists()).toBe(false);
  });
});
