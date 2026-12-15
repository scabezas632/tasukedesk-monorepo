// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import es from '../../../../i18n/locales/es.json';
import FieldRuleControl from '../FieldRuleControl.vue';

const copy = es.config.formFields;
const make = (props: Partial<InstanceType<typeof FieldRuleControl>['$props']> = {}) =>
  mount(FieldRuleControl, { props: { fieldLabel: 'Obra', topicName: 'Acceso', rule: 'OPTIONAL', source: 'DEFAULT', ...props }, attachTo: document.body });

// ADR-0152 §2: the rule of a field as a segmented control of three radios, with where it comes from below.
describe('the rule of a field on a topic (ADR-0152 §2)', () => {
  it('offers Oculto, Opcional and Obligatorio as radios of one group named for the field and topic, the rule in force checked', () => {
    const wrapper = make({ rule: 'REQUIRED' });
    const group = wrapper.get('[data-part="field-rule"]');
    expect(group.element.tagName).toBe('FIELDSET');
    expect(group.get('legend').text()).toBe('Regla de «Obra» en «Acceso»');
    const radios = wrapper.findAll('input[type="radio"]');
    expect(radios.map((radio) => radio.attributes('data-rule'))).toEqual(['HIDDEN', 'OPTIONAL', 'REQUIRED']);
    expect(new Set(radios.map((radio) => radio.attributes('name'))).size).toBe(1);
    expect(radios.map((radio) => (radio.element as HTMLInputElement).checked)).toEqual([false, false, true]);
    expect(wrapper.findAll('label').map((label) => label.text())).toEqual([copy.rules.HIDDEN.name, copy.rules.OPTIONAL.name, copy.rules.REQUIRED.name]);
    wrapper.unmount();
  });

  it('emits the rule picked', async () => {
    const wrapper = make();
    await wrapper.get('input[data-rule="HIDDEN"]').trigger('change');
    expect(wrapper.emitted('set')).toEqual([['HIDDEN']]);
    wrapper.unmount();
  });

  it('keeps the sentence of the rule out of sight, as the description of the group', () => {
    const wrapper = make({ rule: 'REQUIRED' });
    const group = wrapper.get('[data-part="field-rule"]');
    const sentence = wrapper.get('[data-part="rule-sentence"]');
    expect(sentence.text()).toBe(copy.rules.REQUIRED.sentence);
    expect(sentence.classes()).toContain('sr-only');
    expect(group.attributes('aria-describedby')).toBe(sentence.attributes('id'));
    wrapper.unmount();
  });

  it('says an own rule with «Volver a heredar», which emits inherit', async () => {
    const wrapper = make({ source: 'TOPIC' });
    expect(wrapper.get('[data-part="field-rule"]').attributes('data-source')).toBe('TOPIC');
    expect(wrapper.get('[data-part="rule-source"]').text()).toBe(copy.ruleSource.TOPIC);
    expect(wrapper.get('[data-part="rule-marker"]').attributes('data-marker')).toBe('own');
    await wrapper.get('[data-part="inherit"]').trigger('click');
    expect(wrapper.emitted('inherit')).toHaveLength(1);
    wrapper.unmount();
  });

  it('says an inherited rule by the topic it comes from, and a default one as such, with no way to inherit', () => {
    const inherited = make({ source: 'INHERITED', sourceTopicName: 'Incidencia técnica' });
    expect(inherited.get('[data-part="rule-source"]').text()).toBe('Heredada de «Incidencia técnica»');
    expect(inherited.get('[data-part="rule-marker"]').attributes('data-marker')).toBe('inherited');
    expect(inherited.find('[data-part="inherit"]').exists()).toBe(false);
    inherited.unmount();
    const byDefault = make({ source: 'DEFAULT' });
    expect(byDefault.get('[data-part="rule-source"]').text()).toBe(copy.ruleSource.DEFAULT);
    expect(byDefault.get('[data-part="rule-marker"]').attributes('data-marker')).toBe('default');
    expect(byDefault.find('[data-part="inherit"]').exists()).toBe(false);
    byDefault.unmount();
  });

  it.each([['busy'], ['locked']])('is disabled while %s', (prop) => {
    const wrapper = make({ [prop]: true });
    expect(wrapper.get('[data-part="field-rule"]').attributes('disabled')).toBeDefined();
    wrapper.unmount();
  });
});
