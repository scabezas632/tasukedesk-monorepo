// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import type { ResolvedCustomField } from '@tasuke/sdk';
import es from '../../../../i18n/locales/es.json';
import { aField } from '../../../utils/__tests__/custom-field-fixtures';
import FormFieldRow from '../FormFieldRow.vue';

const copy = es.config.formFields;
const resolved = (overrides: Partial<ResolvedCustomField> = {}): ResolvedCustomField => ({ id: 'f1', rule: 'OPTIONAL', ruleSource: 'DEFAULT', ruleTopicId: null, ...overrides }) as ResolvedCustomField;
type Props = InstanceType<typeof FormFieldRow>['$props'];
const make = (props: Partial<Props> = {}) =>
  mount(FormFieldRow, {
    props: { field: aField(), first: false, last: false, expanded: false, resolved: resolved(), topicName: 'Acceso', ruleBusy: false, moving: false, controlsCount: 0, ...props },
    attachTo: document.body,
  });
const chips = (wrapper: ReturnType<typeof make>) => wrapper.findAll('[data-part="field-chips"] > [data-chip]').map((chip) => chip.attributes('data-chip'));

// ADR-0152 §1: a field is one line, and its details open from a disclosure button.
describe('a field of the form on one line (ADR-0152 §1)', () => {
  it('shows the name, the type, the rule and the actions, and none of the details until opened', () => {
    const wrapper = make({ field: aField({ label: 'Obra', key: 'projectId', type: 'SELECT', options: [{ value: 'a', label: 'A' }] }) });
    expect(wrapper.get('[data-part="field-name"]').text()).toBe('Obra');
    expect(wrapper.get('[data-chip="type"]').text()).toBe(copy.types.SELECT.name);
    expect(wrapper.find('[data-part="field-rule"]').exists()).toBe(true);
    expect(wrapper.get('[data-part="edit"]').text()).toBe(copy.edit);
    expect(wrapper.find('[data-part="row-menu"]').exists()).toBe(true);
    expect(wrapper.find('[data-part="field-details"]').exists()).toBe(false);
    expect(wrapper.text()).not.toContain('projectId');
    wrapper.unmount();
  });

  it('opens and closes the details with a button named for the field, which says whether they are open', async () => {
    const closed = make({ field: aField({ label: 'Obra' }) });
    const toggle = closed.get('[data-part="field-toggle"]');
    expect(toggle.attributes('aria-expanded')).toBe('false');
    expect(toggle.attributes('aria-label')).toContain('Obra');
    await toggle.trigger('click');
    expect(closed.emitted('toggle')).toHaveLength(1);
    closed.unmount();
    const open = make({ expanded: true });
    expect(open.get('[data-part="field-toggle"]').attributes('aria-expanded')).toBe('true');
    expect(open.get('[data-part="field-toggle"]').attributes('aria-controls')).toBe(open.get('[data-part="field-details"]').attributes('id'));
    open.unmount();
  });

  it('puts in the details the sentences, the condition, what it controls, the e-mail ask, the unifying sentence, the warning and the key', () => {
    const wrapper = make({
      expanded: true,
      field: aField({ key: 'platform', type: 'SELECT', options: [{ value: 'a', label: 'A' }], unifyingInto: 'o1' }),
      condition: 'Pasa a Obligatorio si «Plan» es Pro.',
      controls: 'Decide sobre «Versión».',
      controlsCount: 1,
      receivesEmail: true,
      warning: 'Conviene convertirlas en subtemas.',
    });
    const details = wrapper.get('[data-part="field-details"]');
    expect(details.get('[data-part="field-sentence"]').text()).toBe(copy.types.SELECT.sentence);
    expect(details.get('[data-part="field-condition"]').text()).toBe('Pasa a Obligatorio si «Plan» es Pro.');
    expect(details.get('[data-part="field-controls"]').text()).toBe('Decide sobre «Versión».');
    expect(details.get('[data-part="field-email"]').text()).toBe(copy.email.fields.ASKED);
    expect(details.get('[data-part="unifying"]').text()).toBe(copy.unifying);
    expect(details.get('[data-part="field-warning"]').text()).toBe('Conviene convertirlas en subtemas.');
    expect(details.get('[data-part="field-key"]').text()).toBe(`${copy.keyForCode}: platform`);
    expect(details.get('[data-part="field-key"] code').text()).toBe('platform');
    wrapper.unmount();
  });

  it('leaves out of the details what the field does not have, and the e-mail ask when the product receives no e-mail', () => {
    const wrapper = make({ expanded: true });
    for (const part of ['field-condition', 'field-controls', 'field-email', 'unifying', 'field-warning']) expect(wrapper.find(`[data-part="${part}"]`).exists()).toBe(false);
    wrapper.unmount();
  });

  it('tells the type apart for a list of the product and a suggested one', () => {
    const host = make({ field: aField({ type: 'SELECT', source: 'HOST' }) });
    expect(host.get('[data-chip="type"]').text()).toBe(copy.chips.hostList);
    host.unmount();
    const suggested = make({ field: aField({ type: 'SELECT', fill: 'SUGGESTED' }) });
    expect(suggested.get('[data-chip="type"]').text()).toBe(copy.chips.suggestedList);
    suggested.unmount();
  });

  it('adds a chip for a field of the organization, for one that controls or depends on a condition and for a warning, and for nothing else', () => {
    expect(chips(make())).toEqual(['type']);
    expect(chips(make({ field: aField({ scope: 'ORGANIZATION' }) }))).toEqual(['type', 'organization']);
    const controls = make({ controlsCount: 2 });
    expect(controls.get('[data-chip="logic"]').text()).toBe('Controla 2 campos');
    controls.unmount();
    const controlsOne = make({ controlsCount: 1 });
    expect(controlsOne.get('[data-chip="logic"]').text()).toBe('Controla 1 campo');
    controlsOne.unmount();
    const dependent = make({ field: aField({ condition: { fieldId: 'f2', values: ['a'], raiseTo: 'REQUIRED' } }) });
    expect(dependent.get('[data-chip="logic"]').text()).toBe(copy.chips.conditional);
    dependent.unmount();
    const warned = make({ warning: 'x' });
    expect(warned.get('[data-chip="warning"]').text()).toBe(copy.chips.warning);
    warned.unmount();
  });

  it('shows the rule control of the topic, and says the default rule, disabled, on the base form', async () => {
    const topic = make({ resolved: resolved({ rule: 'REQUIRED', ruleSource: 'TOPIC' }) });
    expect((topic.get('input[data-rule="REQUIRED"]').element as HTMLInputElement).checked).toBe(true);
    await topic.get('input[data-rule="HIDDEN"]').trigger('change');
    await topic.get('[data-part="inherit"]').trigger('click');
    expect(topic.emitted('set')).toEqual([['HIDDEN']]);
    expect(topic.emitted('inherit')).toHaveLength(1);
    topic.unmount();
    const base = make({ resolved: undefined, field: aField({ defaultRule: 'HIDDEN' }), topicName: 'Formulario base' });
    expect((base.get('input[data-rule="HIDDEN"]').element as HTMLInputElement).checked).toBe(true);
    expect(base.get('[data-part="field-rule"]').attributes('disabled')).toBeDefined();
    expect(base.get('[data-part="rule-source"]').text()).toBe(copy.ruleSource.DEFAULT);
    base.unmount();
  });

  it('disables the rule while a change is saved, and for a field being unified', () => {
    const busy = make({ ruleBusy: true });
    expect(busy.get('[data-part="field-rule"]').attributes('disabled')).toBeDefined();
    busy.unmount();
    const unifying = make({ field: aField({ unifyingInto: 'o1' }) });
    expect(unifying.get('[data-part="field-rule"]').attributes('disabled')).toBeDefined();
    expect(unifying.get('[data-part="edit"]').attributes('disabled')).toBeDefined();
    unifying.unmount();
  });

  it('emits the actions: edit, move, promote and archive or stop using, the way each applies', async () => {
    const wrapper = make({ canPromote: true });
    await wrapper.get('[data-part="edit"]').trigger('click');
    await wrapper.get('[data-part="row-menu"]').trigger('click');
    await wrapper.get('[data-part="move-up"]').trigger('click');
    await wrapper.get('[data-part="row-menu"]').trigger('click');
    await wrapper.get('[data-part="move-down"]').trigger('click');
    await wrapper.get('[data-part="row-menu"]').trigger('click');
    await wrapper.get('[data-part="promote"]').trigger('click');
    await wrapper.get('[data-part="row-menu"]').trigger('click');
    await wrapper.get('[data-part="archive"]').trigger('click');
    expect(wrapper.emitted('edit')).toHaveLength(1);
    expect(wrapper.emitted('move')).toEqual([['up'], ['down']]);
    expect(wrapper.emitted('promote')).toHaveLength(1);
    expect(wrapper.emitted('archive')).toHaveLength(1);
    wrapper.unmount();
  });

  it('offers no «Subir» on the first field, no «Bajar» on the last, and «Dejar de usar» for a field of the organization', async () => {
    const wrapper = make({ first: true, last: true, field: aField({ scope: 'ORGANIZATION' }), canPromote: true });
    await wrapper.get('[data-part="row-menu"]').trigger('click');
    expect(wrapper.find('[data-part="move-up"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="move-down"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="promote"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="archive"]').exists()).toBe(false);
    expect(wrapper.get('[data-part="stop-using"]').text()).toBe(copy.organization.stopUsing);
    wrapper.unmount();
  });
});
