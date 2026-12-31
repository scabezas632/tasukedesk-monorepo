// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import type { CourseListItem, LearningPathListItem } from '@tasuke/sdk';
import es from '../../../../i18n/locales/es.json';
import LearningPathList from '../LearningPathList.vue';
import UiState from '../../ui/UiState.vue';

/** ADR-0177 §3: the paths of a product, each with its courses as steps. */
const course = (id: string, title: string, status: CourseListItem['status'] = 'PUBLISHED'): CourseListItem => ({ id, title, status, languages: ['es'], articleIds: [], certificate: false, image: null, exam: null, finishers: 0, minutes: 3, updatedAt: '', updatedBy: null });
const COURSES = [course('c1', 'Primeros pasos'), course('c2', 'Cobros', 'DRAFT')];
const path = (overrides: Partial<LearningPathListItem> = {}): LearningPathListItem => ({ id: 'l1', status: 'PUBLISHED', title: 'Para administrar', languages: ['es'], courseIds: ['c1', 'c2'], certificate: false, finishers: 3, updatedAt: '', updatedBy: null, ...overrides });

const NuxtLink = { props: ['to'], template: '<a :href="String(to)"><slot /></a>' };
const make = (paths: LearningPathListItem[], courses: CourseListItem[] = COURSES) =>
  mount(LearningPathList, { props: { paths, courses, productName: 'Mesa de ayuda', query: '' }, global: { stubs: { NuxtLink } } });

describe('the list of paths (ADR-0177 §3)', () => {
  it('has each path with its title as the link, its state, who completed it and its courses in order, marking the unseen ones', () => {
    const wrapper = make([path()]);
    const title = wrapper.get('[data-part="path-title"]');
    expect([title.text(), title.attributes('href')]).toEqual(['Para administrar', '/dojo/paths/l1']);
    expect(wrapper.get('[data-part="path"]').text()).toContain(es.dojo.paths.status.PUBLISHED);
    expect(wrapper.get('[data-part="path-finishers"]').text()).toBe('3 personas la completaron');
    const steps = wrapper.findAll('[data-part="path-step"]').map((step) => step.text());
    expect(steps).toHaveLength(2);
    expect(steps[0]).toContain('Primeros pasos');
    expect(steps[0]).not.toContain(es.dojo.courses.unpublished);
    expect(steps[1]).toContain('Cobros');
    expect(steps[1]).toContain(es.dojo.courses.unpublished);
  });

  it('says that nobody completed it, and nothing of people for a draft nobody completed', () => {
    expect(make([path({ finishers: 0 })]).get('[data-part="path-finishers"]').text()).toBe('Nadie la completó todavía');
    expect(make([path({ finishers: 0, status: 'DRAFT' })]).find('[data-part="path-finishers"]').exists()).toBe(false);
  });

  it('says what a path is for and offers to create the first one', async () => {
    const wrapper = make([]);
    expect(wrapper.text()).toContain(es.dojo.paths.empty.text.replace('{product}', 'Mesa de ayuda'));
    await wrapper.get('[data-part="paths-first"]').trigger('click');
    expect(wrapper.emitted('add')).toHaveLength(1);
    expect(wrapper.getComponent(UiState).props('moment'), 'a first use, where Tasu has a line (ADR-0190)').toBe('firstUse');
  });

  it('says that courses come first while there is none, and leads to them', () => {
    const wrapper = make([], []);
    expect(wrapper.text()).toContain(es.dojo.paths.empty.noCourses.replace('{product}', 'Mesa de ayuda'));
    expect(wrapper.get('[data-part="paths-to-courses"]').attributes('href')).toBe('/dojo/courses');
    expect(wrapper.find('[data-part="paths-first"]').exists()).toBe(false);
  });
});
