// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import es from '../../../../i18n/locales/es.json';
import CustomerNoticeRulesRedirect from '../CustomerNoticeRulesRedirect.vue';

const NuxtLink = { props: ['to'], template: '<a :href="to"><slot /></a>' };

describe('CustomerNoticeRulesRedirect (ADR-0085 §9)', () => {
  it('points administrators to automations and names the pre-created rules', () => {
    const wrapper = mount(CustomerNoticeRulesRedirect, { global: { stubs: { NuxtLink } } });
    expect(wrapper.get('h2').text()).toBe(es.config.replies.customerNotices.title);
    expect(wrapper.get('a').attributes('href')).toBe('/product/automations');
    expect(wrapper.text()).toContain(es.config.replies.customerNotices.rule.acknowledgement);
    expect(wrapper.text()).toContain(es.config.replies.customerNotices.rule.escalation);
  });
});
