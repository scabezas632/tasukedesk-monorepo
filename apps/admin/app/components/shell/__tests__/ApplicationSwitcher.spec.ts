// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import type { ApplicationId } from '../../../utils/applications';
import ApplicationSwitcher from '../ApplicationSwitcher.vue';

const NuxtLink = { props: ['to'], template: '<a :href="to"><slot /></a>' };
const make = (applications: readonly ApplicationId[], current: ApplicationId) => mount(ApplicationSwitcher, { props: { applications, current }, global: { stubs: { NuxtLink } } });

// ADR-0170 §8: «Desk» and «Dojo» in the menu of both applications.
describe('the application switcher', () => {
  it('links each application by its name and says which one is open', () => {
    const wrapper = make(['desk', 'dojo'], 'dojo');
    expect(wrapper.get('nav').attributes('aria-label')).toBe('Aplicaciones');
    expect(wrapper.findAll('a').map((link) => [link.text(), link.attributes('href'), link.attributes('aria-current')])).toEqual([
      ['Desk', '/', undefined],
      ['Dojo', '/dojo', 'true'],
    ]);
  });

  it.each<[readonly ApplicationId[]]>([[['desk']], [['dojo']], [[]]])('is not there with %j: there is nothing to choose', (applications) => {
    expect(make(applications, 'desk').find('nav').exists()).toBe(false);
  });
});
