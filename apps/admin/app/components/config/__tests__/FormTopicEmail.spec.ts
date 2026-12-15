// @vitest-environment happy-dom
import { mount, RouterLinkStub } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import type { AutomationRule, Topic } from '@tasuke/sdk';
import es from '../../../../i18n/locales/es.json';
import { aCatalog, aField } from '../../../utils/__tests__/custom-field-fixtures';
import FormTopicEmail from '../FormTopicEmail.vue';

const copy = es.config.formFields.email;
const topic = (id: string, name: string, parentTopicId: string | null = null): Topic => ({ id, name, productId: 'p', parentTopicId, depth: parentTopicId === null ? 1 : 2, archived: false });
const topics = [topic('t1', 'Cobros'), topic('t2', 'Otros')];
const invoice = aField({ id: 'i1', key: 'invoice', label: 'Factura', defaultRule: 'HIDDEN' });
const site = aField({ id: 'i2', key: 'projectId', label: 'Obra', type: 'SELECT', source: 'HOST', defaultRule: 'REQUIRED' });
const catalog = aCatalog([invoice, site], [{ topicId: 't1', fieldId: 'i1', rule: 'REQUIRED' }]);
const asking: AutomationRule = {
  id: 'r1', productId: 'p', name: 'Pedir datos', enabled: true, position: 0, trigger: { type: 'EVENT', event: 'TOPIC_CHANGED' }, conditions: { all: [], any: [] },
  actions: [{ type: 'SEND_CUSTOMER_NOTICE', template: '{{ticket.missingFields}} {{ticket.missingFieldsLink}}' }], stopProcessing: false, version: 1, createdAt: '2026-12-14T12:00:00.000Z', updatedAt: '2026-12-14T12:00:00.000Z',
};
const make = (props: { topicId?: string | null; receivesEmail?: boolean; rules?: readonly AutomationRule[] } = {}) =>
  mount(FormTopicEmail, {
    props: { productId: 'p1', catalog, topics, topicId: 't1', topicName: 'Cobros', receivesEmail: true, rules: [], ...props },
    global: { stubs: { NuxtLink: RouterLinkStub } },
  });

// ADR-0152 §7: what the topic in view says about asking by e-mail, in a neutral line and only where there is something to say.
describe('the e-mail line of the topic in view', () => {
  it('says which rule already asks for the missing fields, with a link to it', () => {
    const wrapper = make({ rules: [asking] });
    const line = wrapper.get('[data-part="email-covered"]');
    expect(line.text()).toContain('Si falta un campo obligatorio, se pide por correo con «Pedir datos».');
    const link = wrapper.getComponent(RouterLinkStub);
    expect(link.text()).toBe(copy.seeRule);
    expect(link.props('to')).toBe('/product/automations?product=p1&rule=r1');
    expect(wrapper.find('[data-part="email-suggestion"]').exists()).toBe(false);
  });

  it('is not a warning: no alert role, no warning tone', () => {
    const wrapper = make({ rules: [asking] });
    expect(wrapper.get('[data-part="email-covered"]').attributes('role')).toBeUndefined();
    expect(wrapper.html()).not.toContain('notice--warning');
  });

  it('suggests creating the rule when none asks, and emits the topic without writing anything', async () => {
    const wrapper = make();
    const line = wrapper.get('[data-part="email-suggestion"]');
    expect(line.text()).toContain(copy.suggest.CREATE.replace('{topic}', 'Cobros'));
    expect(line.get('button').text()).toBe(copy.create);
    await line.get('button').trigger('click');
    expect(wrapper.emitted('suggest')).toEqual([['t1']]);
    expect(wrapper.find('[data-part="email-covered"]').exists()).toBe(false);
  });

  it.each([
    ['OFF', { ...asking, enabled: false }, copy.suggest.OFF],
    ['LINK', { ...asking, actions: [{ type: 'SEND_CUSTOMER_NOTICE' as const, template: '{{ticket.missingFields}}' }] }, copy.suggest.LINK],
  ])('names the rule to edit for the kind %s', (_, rule, text) => {
    const wrapper = make({ rules: [rule] });
    const line = wrapper.get('[data-part="email-suggestion"]');
    expect(line.text()).toContain(text.replace('{rule}', 'Pedir datos'));
    expect(line.get('button').text()).toBe(copy.edit.replace('{rule}', 'Pedir datos'));
  });

  it.each([
    ['the base form', { topicId: null }],
    ['a product that receives no e-mail', { receivesEmail: false }],
    ['a product whose receiving of e-mail is not known', { receivesEmail: undefined }],
    ['rules that could not be read', { rules: undefined }],
    ['a topic with no required field the customer can answer', { topicId: 't2', topicName: 'Otros' }],
  ])('says nothing for %s', (_, props) => {
    const wrapper = make(props);
    expect(wrapper.find('[data-part="email-covered"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="email-suggestion"]').exists()).toBe(false);
  });
});
