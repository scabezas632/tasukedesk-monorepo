// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import AutomationRuleActionPicker from '../AutomationRuleActionPicker.vue';

const offered = (triggerEvent?: string): string[] =>
  mount(AutomationRuleActionPicker, { props: { triggerEvent } })
    .findAll('[data-part^="pick-"]')
    .map((button) => button.attributes('data-part')!.replace('pick-', ''));

describe('the actions a rule can add', () => {
  it('offers the customer notice with any trigger but «Se deriva a un equipo» (ADR-0149 §3)', () => {
    expect(offered('ESCALATION_CREATED')).toContain('SEND_CUSTOMER_NOTICE');
    expect(offered(undefined)).toContain('SEND_CUSTOMER_NOTICE');
    expect(offered('ESCALATED_TO_TEAM')).not.toContain('SEND_CUSTOMER_NOTICE');
  });

  it('keeps every other action with that trigger, and no empty group', () => {
    expect(offered('ESCALATED_TO_TEAM')).toEqual(offered('ESCALATION_CREATED').filter((type) => type !== 'SEND_CUSTOMER_NOTICE'));
    const wrapper = mount(AutomationRuleActionPicker, { props: { triggerEvent: 'ESCALATED_TO_TEAM' } });
    expect(wrapper.findAll('[role="group"]')).toHaveLength(2);
  });

  it('offers no customer notice with «Termina el ticket de origen» either, and every other action (ADR-0154 §5)', () => {
    expect(offered('ORIGIN_TICKET_ENDED')).not.toContain('SEND_CUSTOMER_NOTICE');
    expect(offered('ORIGIN_TICKET_ENDED')).toEqual(offered('ESCALATION_CREATED').filter((type) => type !== 'SEND_CUSTOMER_NOTICE'));
  });

  it('offers no customer notice with «Se abre una solicitud interna» either (ADR-0151 §3)', () => {
    expect(offered('INTERNAL_REQUEST_OPENED')).not.toContain('SEND_CUSTOMER_NOTICE');
    expect(offered('INTERNAL_REQUEST_OPENED')).toEqual(offered('ESCALATION_CREATED').filter((type) => type !== 'SEND_CUSTOMER_NOTICE'));
  });
});
